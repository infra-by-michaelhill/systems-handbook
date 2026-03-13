---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - linux/foundations.md
---

# Linux Boot Process

## Key Questions
Questions this page equips you to answer:

1. Why can two nodes with the same disk image diverge at boot because one is in UEFI mode and the other in legacy BIOS mode?
2. Which artifacts actually control boot behavior at each stage (firmware variables, GRUB config, kernel command line, initramfs contents, systemd unit graph)?
3. How does hardware discovery flow from ACPI and PCI enumeration to kernel driver binding and finally device nodes in `/dev`?
4. What is the practical difference between initramfs and the real root filesystem, and why does root handoff fail in clustered environments?
5. How do `Requires=`, `Wants=`, `After=`, and `BindsTo=` create or remove boot-critical paths in systemd?
6. When should you use `kexec` in production, and what classes of firmware or hardware issues will it not reset?
7. How do you quickly classify a boot failure as firmware, bootloader, kernel, initramfs, or PID 1?
8. What metrics and traces should be collected to turn boot into an observable, debuggable production pipeline?

## Mental Model
Boot is a staged control-transfer pipeline:

1. Firmware establishes hardware baseline and chooses what to execute.
2. Bootloader chooses kernel + initramfs + command line.
3. Kernel establishes CPU/memory runtime and discovers hardware.
4. Early userspace in initramfs assembles and mounts real root.
5. PID 1 builds the service graph and reaches steady state.

Each stage passes state to the next. Most failures are contract mismatches between stages, not random one-off bugs.

## Control Flow / Architecture
1. Firmware power-on path:
   - POST and board initialization.
   - ACPI table publication and basic PCI enumeration.
   - Boot target selection.
2. Boot target execution:
   - BIOS path: boot sector and embedded bootloader path.
   - UEFI path: EFI executable from ESP via NVRAM `Boot####` entries.
3. Bootloader path (usually GRUB2):
   - Parse config, select kernel entry, load kernel and initramfs into memory.
   - Pass kernel command line (`root=`, `console=`, `init=`, etc.).
4. Kernel early boot:
   - Decompress self-extracting image, initialize paging/interrupt fundamentals, enter `start_kernel()` flow.
   - Initialize memory allocator, scheduler foundations, core subsystems.
5. Device model bring-up:
   - Enumerate buses/devices, match driver IDs, bind drivers.
   - Populate `/sys` device tree and emit uevents.
6. Initramfs phase:
   - `/init` runs, handles storage assembly (LVM/RAID/dm-crypt/network root), waits for needed devices.
   - Create/refresh `/dev` via udev and mount real root.
   - `switch_root` to real filesystem and exec real PID 1.
7. PID 1 (`systemd`) phase:
   - Resolve dependency graph, parallelize independent units, activate boot targets.
8. Steady state:
   - Node joins cluster control plane, schedulers begin placing work.

## Internal Mechanics
### Firmware: BIOS vs UEFI
- BIOS uses MBR-era boot flow and small boot sectors.
- UEFI executes signed EFI binaries from the EFI System Partition, usually on GPT.
- UEFI boot order is driven by EFI variables (`BootOrder`, `BootNext`, `Boot####`).

Secure Boot chain (typical Linux distro):
- Firmware verifies shim/bootloader signature.
- Bootloader verifies kernel image (directly or via shim policy).
- Kernel may enforce lockdown policies when Secure Boot is active.

Why this matters:
- A cloned disk can still fail if EFI NVRAM entries are wrong or Secure Boot policy differs across hosts.

### GRUB2 mechanics

**BIOS path**: GRUB installs `core.img` into the MBR gap (sectors 1-2047) or a dedicated BIOS boot partition. `core.img` is a minimal loader that understands the filesystem enough to read `/boot/grub/grub.cfg` and load the full `normal` module chain from there.

**UEFI path**: GRUB is installed as `grubx64.efi` (or `shimx64.efi` when Secure Boot is active) on the EFI System Partition. The firmware reads the EFI executable directly — no stage loading, no MBR gap tricks. GRUB modules live in `/boot/grub/x86_64-efi/`.

Both paths end at the same place: GRUB parses `grub.cfg`, presents a menu if configured, then loads the selected kernel image and initramfs into memory and passes control.

Key kernel command-line parameters:

| Parameter | Effect |
|---|---|
| `root=UUID=...` | Root device to mount as `/`; UUID avoids device rename issues |
| `init=/bin/bash` | Bypass PID 1, boot to single shell (recovery) |
| `rd.break` | Drop to dracut emergency shell before switch_root |
| `rd.break=cmdline` | Break even earlier, before device detection |
| `console=ttyS0,115200` | Serial console for headless nodes |
| `quiet` | Suppress most early boot messages |
| `nokaslr` | Disable KASLR — deterministic kernel addresses for debugging/crash analysis |
| `mem=4G` | Cap usable RAM (testing, containment) |
| `iommu=off` | Disable IOMMU (dangerous; sometimes needed for GPU pass-through debugging) |

### Kernel early initialization

**bzImage format**: The kernel is distributed as a compressed, self-extracting image. The outer wrapper (`arch/x86/boot/header.S`) contains real-mode setup code and a decompressor stub. When the bootloader jumps to the image:

1. Real-mode setup code runs (sets video mode, memory map, etc.)
2. Control transfers to the 32-bit or 64-bit protected-mode entry (`startup_32` or `startup_64` in `arch/x86/boot/compressed/head_64.S`)
3. `extract_kernel()` decompresses the real kernel into a fixed or randomized physical address (KASLR)
4. Control jumps to the decompressed kernel's `startup_64` entry point in `arch/x86/kernel/head_64.S`

**Before `start_kernel()`**: The early entry code in `head_64.S` must establish a safe execution environment before any C code can run:
- Set up the GDT (Global Descriptor Table) and IDT (Interrupt Descriptor Table)
- Switch to long mode (64-bit)
- Enable 4-level (or 5-level) paging with early identity-mapped page tables
- Set up the initial kernel stack
- Zero the BSS segment
- Call `start_kernel()`

**`start_kernel()` call sequence** (`init/main.c`): The major initialization stages in order:

1. `setup_arch()` — architecture-specific init: parse memory map from BIOS/UEFI, set up NUMA topology, configure ACPI
2. `mm_init()` — activate the memory allocator (buddy allocator comes online here)
3. `sched_init()` — initialize per-CPU runqueues and the idle task
4. `rcu_init()` — start Read-Copy-Update subsystem
5. `workqueue_init_early()` — set up kernel workqueue infrastructure
6. `init_IRQ()` — configure interrupt controllers
7. `time_init()` — calibrate timer hardware, set up clocksources
8. `console_init()` — bring up early printk console
9. `do_initcalls()` — call all subsystem init functions registered via `module_init()` / `__initcall()`
10. `kernel_init()` (as PID 1 kernel thread) — mount initramfs, execute `/init`

Errors before `mm_init()` surface as early panics with no output unless a serial console was configured. Errors in `do_initcalls()` are usually driver failures logged to dmesg.

### Hardware discovery, driver binding, `/sys`, and `/dev`
- ACPI and PCI describe discoverable devices and topology.
- Kernel enumerates buses and creates device objects under `/sys`.
- Drivers register supported IDs; kernel binds matching devices to drivers.
- Uevents trigger udev rules; resulting character/block device nodes appear in `/dev`.

Practical implication:
- If a device appears in `lspci` but not in `/dev`, failure is often in driver bind, module load, firmware blob, or udev path.

### initrd vs initramfs

**initrd** (initial RAM disk) is the legacy mechanism: a real block device image (ext2 or similar) loaded into a ramdisk. The kernel mounted it as a root filesystem, ran `/linuxrc`, then mounted the real root and unmounted the ramdisk. It required a block device driver and a filesystem driver to be built in.

**initramfs** replaced it. It is a **cpio archive** (optionally compressed with gzip, xz, zstd) that the kernel unpacks directly into a tmpfs at `/`. There is no block device involved — the kernel just extracts the cpio into memory. `/init` is the first process. Modern systems use initramfs exclusively.

**dracut** is the standard tool for building initramfs images on RHEL/Fedora/SUSE. It bundles:
- Storage drivers (NVMe, SCSI, RAID, LVM, dm-crypt)
- udev and device detection logic
- Network drivers and configuration tools (for iSCSI/NFS root)
- Hooks for each stage of early userspace

```bash
dracut --force /boot/initramfs-$(uname -r).img $(uname -r)   # rebuild
lsinitrd /boot/initramfs-$(uname -r).img | head -n 50        # inspect contents
```

### pivot_root vs switch_root

Both operations hand off from initramfs to the real root filesystem. They differ significantly:

**`pivot_root(new_root, put_old)`**:
- Moves the current root filesystem to `put_old`, makes `new_root` the new root.
- The old root (initramfs) remains mounted inside the new filesystem tree.
- Requires two separate mount points.
- Used when you want the old root still accessible after the switch (rare in modern setups).

**`switch_root(new_root, init)`** (dracut's approach):
- Recursively deletes all files in the current initramfs to free memory (tmpfs pages are released).
- Bind-mounts the new root over `/`.
- Exec's the real PID 1 (`/sbin/init` or systemd) from the new root.
- One-step and memory-efficient: the initramfs tmpfs disappears from RAM entirely.

Modern dracut uses `switch_root`. `pivot_root` is used by container runtimes (rootfs handoff) and older initrd-style systems.

Common initramfs dependency failures:
- Missing storage driver module (NVMe/HBA not in initramfs) → `dracut --add-drivers nvme`
- LVM/RAID assembly timing: `udevadm settle` completes before `vgchange -ay`
- dm-crypt passphrase prompt on headless node with no console configured
- iSCSI/NFS root: network must be up before mount attempt

### PID 1 and boot graph execution
- `systemd` computes a directed dependency graph, then starts non-dependent units in parallel.
- Unit semantics matter:
  - `Requires=` hard dependency
  - `Wants=` soft dependency
  - `After=`/`Before=` ordering only
  - `BindsTo=` lifecycle coupling
- `systemd-analyze critical-chain` identifies true path blockers better than `blame` alone.

### kexec

`kexec` allows the running kernel to directly boot a new kernel — bypassing the firmware (BIOS/UEFI), POST, and bootloader entirely.

**Mechanism**:
1. `kexec -l /boot/vmlinuz --initrd=/boot/initramfs.img --command-line="..."` loads the new kernel into memory from userspace.
2. The kernel records the new kernel's entry point, memory segments, and command line.
3. `kexec -e` (or `systemctl kexec`) triggers the switch: the current kernel jumps directly to the new kernel's entry point, passing control as if from a bootloader.
4. The new kernel boots from `startup_64` onward — firmware is never invoked.

**Use cases**:
- **Fast reboots**: eliminates the 30-120 second firmware initialization window. Critical for rapid node recycling in AI/HPC clusters.
- **kdump**: the kernel crash dump mechanism. At boot, a small "capture kernel" is pre-loaded into a reserved memory region via `crashkernel=` kernel parameter. When the production kernel panics, it executes `kexec` into the capture kernel, which saves the crashed kernel's memory to disk (`/var/crash/`), then reboots normally. This is the standard way to capture full kernel coredumps in production.

**What kexec does NOT reset**:
- PCIe device state (firmware-initialized device registers)
- GPU firmware and microcode (VBIOS state, NIC firmware state)
- Hardware error logs and ECC counters
- TPM PCR values
- IOMMU state (may be partially reset)

If a node is failing due to hardware fault (stuck GPU, firmware-level NIC hang), kexec will not fix it — a cold reboot through the BMC is required. For software updates and planned maintenance, kexec is appropriate.

```bash
# Load new kernel for next kexec
kexec -l /boot/vmlinuz-$(uname -r) \
  --initrd=/boot/initramfs-$(uname -r).img \
  --reuse-cmdline

# Execute the loaded kernel
kexec -e

# Or via systemd
systemctl kexec
```

## Operational Relevance
- Fleet boot consistency: Mixed BIOS/UEFI modes or Secure Boot policy drift causes node-class-specific outages.
- Cluster readiness: Nodes that boot but fail GPU/NIC driver binding never become schedulable for AI/HPC jobs.
- Recovery MTTR: Knowing whether failure is pre-kernel, early-kernel, initramfs, or PID 1 avoids blind reimaging.
- Latency-sensitive systems: `kexec` can reduce reboot windows during maintenance, but cannot replace cold reboot for all hardware faults.
- Throughput and cost: Slow boot critical-path units delay autoscaling and increase recovery time after node churn.

## Debugging / Failure Scenarios
### 1) Kernel panic before real root mount
Symptoms:
- Panic text includes `VFS: Unable to mount root fs` or immediate early-boot faults.

Workflow:
```bash
cat /proc/cmdline
journalctl -k -b -0
lsblk -f
blkid
```

Actions:
- Validate `root=` target and storage UUID/PARTUUID.
- Remove `quiet` and ensure `console=` points to visible serial/virtual console.
- Boot prior known-good kernel entry for diff.

### 2) Drop to initramfs emergency shell
Symptoms:
- Dracut/emergency shell appears; real root not found.

Workflow:
```bash
cat /proc/cmdline
ls /dev
udevadm settle --timeout=10
lvm vgscan && lvm vgchange -ay
mdadm --assemble --scan
```

Actions:
- Verify required storage modules and hooks exist in initramfs.
- Rebuild initramfs from rescue environment.

### 3) Device discovered but unusable (GPU/NIC/HBA)
Symptoms:
- Device visible on bus but missing expected node or interface behavior.

Workflow:
```bash
lspci -nnk
lsmod
dmesg -T | rg -i 'pci|firmware|nvidia|mlx|ixgbe|iommu|vfio'
ls /sys/bus/pci/devices
udevadm info --query=all --path=/sys/bus/pci/devices/0000:xx:yy.z
```

Actions:
- Confirm driver is bound to device ID.
- Check missing firmware blobs or module blacklist.
- Validate IOMMU/VFIO settings for virtualization and GPU pass-through cases.

### 4) Boot reaches systemd but services never stabilize
Symptoms:
- Node boots slowly or misses target due to unit dependency issues.

Workflow:
```bash
systemd-analyze time
systemd-analyze critical-chain
systemd-analyze blame
systemctl list-units --failed
journalctl -b -p warning
```

Actions:
- Fix hard dependency cycles and bad ordering edges.
- Move non-critical services off critical path via socket/dbus activation where appropriate.

### 5) GRUB rescue shell
Workflow:
```bash
set
ls
set root=(hd0,gptX)
set prefix=(hd0,gptX)/boot/grub
insmod normal
normal
```

If menu recovery fails, manually boot kernel + initramfs and regenerate GRUB config from userspace.

## Observability
Boot should be treated as a production pipeline with explicit signals.

Core observability surfaces:
```bash
# Firmware and boot mode
[ -d /sys/firmware/efi ] && echo UEFI || echo BIOS
efibootmgr -v

# Kernel + early userspace timeline
journalctl -b -k
cat /proc/cmdline

# Device discovery and driver state
lspci -nnk
ls /sys/bus/pci/drivers
udevadm monitor --kernel --udev

# Systemd critical path and timing
systemd-analyze time
systemd-analyze critical-chain
systemd-analyze plot > /tmp/boot.svg
```

Recommended fleet-level signals:
- Boot success rate by node class and firmware mode.
- Time from power-on to scheduler-ready.
- Rate of initramfs drops and failed systemd units per image version.
- Driver bind failures by device model and kernel version.

## References
- Linux kernel docs: x86 boot protocol: https://docs.kernel.org/arch/x86/boot.html
- Linux kernel docs: kernel parameters: https://docs.kernel.org/admin-guide/kernel-parameters.html
- Linux kernel docs: initrd and initramfs: https://docs.kernel.org/admin-guide/initrd.html
- Linux kernel docs: driver model: https://docs.kernel.org/driver-api/driver-model/
- Linux kernel docs: PCI subsystem: https://docs.kernel.org/PCI/index.html
- GRUB2 manual: https://www.gnu.org/software/grub/manual/grub/grub.html
- systemd boot process: https://www.freedesktop.org/software/systemd/man/latest/bootup.html
- systemd unit dependencies: https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html
- systemd boot timing: https://www.freedesktop.org/software/systemd/man/latest/systemd-analyze.html
- Dracut documentation: https://dracut-ng.github.io/dracut-ng/
- Brendan Gregg Linux performance resources: https://www.brendangregg.com/linuxperf.html
- LWN: Add accurate boot timing to a Linux system: https://lwn.net/Articles/460432/
- LWN: Reworking kexec for signatures: https://lwn.net/Articles/603116/
- LWN: systemd two years on: https://lwn.net/Articles/523113/
- YouTube: x86 kernel startup debugging and disassembly: https://www.youtube.com/watch?v=vD7U5cihQPM

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux Boot Process on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux Boot Process is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux Boot Process is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
