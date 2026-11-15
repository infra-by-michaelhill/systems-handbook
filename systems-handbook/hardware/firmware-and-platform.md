---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/foundations.md
---

# Firmware and Platform

## Key Questions
Questions this page equips you to answer:

1. A server is unreachable after a BIOS update. What can you still do through BMC/IPMI/Redfish, and in what order?
2. Linux reports an unexpected NUMA layout. How do you validate SRAT/SLIT correctness against physical topology?
3. Why can a firmware setting change (C-states, NUMA mode, PCIe generation, SR-IOV, IOMMU) alter throughput by double-digit percentages?
4. What exactly is the Secure Boot chain of trust from firmware to kernel modules, and where can it break?
5. How do you distinguish host OS failure from BMC failure when a node appears "dead"?
6. When should you automate platform management with Redfish instead of IPMI, and what implementation gaps should you expect?
7. How do EFI variables control boot order and boot targets, and how do you recover a broken boot entry remotely?
8. What does measured boot add beyond verified boot, and how do PCR values support remote attestation?
9. How do ACPI table bugs manifest in production (boot hangs, missing CPUs, bad power behavior), and how do you prove root cause?
10. What rollout strategy minimizes blast radius for firmware updates across large AI/HPC fleets?

## Mental Model
Platform firmware is the control plane below the OS.

1. UEFI/ACPI describe hardware and boot policy.
2. BMC provides out-of-band control and telemetry even when host OS is down.
3. Secure Boot and measured boot establish trust in what is running.
4. Firmware lifecycle operations (updates, rollback, key management) directly impact availability and performance.

If this layer is misconfigured or stale, higher layers can appear broken even when application code is correct.

## Control Flow / Architecture
High-level platform lifecycle:

1. Power applied -> BMC starts independently.
2. Host firmware (UEFI) performs POST and hardware init.
3. UEFI Boot Manager reads EFI variables from NVRAM.
4. Firmware loads EFI application from ESP (`FAT32`) and transfers control.
5. Bootloader loads kernel/initramfs and OS comes up.
6. OS reads ACPI tables (MADT/SRAT/SLIT/DSDT/SSDT/MCFG) to build topology, interrupt, and power model.
7. Ongoing operations use BMC/IPMI/Redfish for power, telemetry, console, and updates.

Security/trust overlay:

1. Secure Boot verifies signed components before execution.
2. Measured boot extends TPM PCRs with component hashes.
3. Remote attestation compares measured state to approved baselines.

## Internal Mechanics
### 1) UEFI and BIOS
Legacy BIOS:

- 16-bit real-mode legacy interface.
- traditionally tied to MBR boot assumptions and 2 TiB-class disk layout limits.
- simpler, largely single-stage POST/boot path.

UEFI:

- modern 64-bit firmware model.
- supports GPT and large disks, EFI System Partition (ESP, usually FAT32), PXE/network boot, Secure Boot, and persistent EFI variables.

UEFI boot sequence:

1. Firmware POST and device init.
2. Boot Manager reads boot entries/order from EFI variables in NVRAM.
3. Selected EFI executable is loaded from ESP (bootloader/OS loader).
4. Control is handed off to loader/kernel path.

EFI variables:

- persistent key-value store in NVRAM.
- used for boot entries/order, Secure Boot key databases, and firmware policy.

Tools:

```bash
efibootmgr -v
efivar -l
ls /sys/firmware/efi/efivars
```

Performance relevance of firmware setup:

- NUMA/NPS mode
- memory frequency/timings/training policy
- PCIe generation/ACS settings
- CPU C-state/Turbo policy
- SR-IOV and IOMMU enablement

These settings can materially change OS-observed topology and runtime performance ceilings.

### 2) ACPI (Advanced Configuration and Power Interface)
ACPI provides firmware-authored tables consumed by the OS.

Key tables:

- MADT: APIC/interrupt controller and CPU topology enumeration.
- SRAT: NUMA node membership for CPUs/memory ranges.
- SLIT: NUMA distance matrix.
- DSDT/SSDT: device objects and power methods (AML interpreted by OS).
- MCFG: PCIe MMCONFIG base/segment mapping for config space access.

Operational impact:

- bad ACPI can cause boot failures, missing CPUs, wrong NUMA layout, PCIe enumeration issues, or broken power management.
- fixing often requires firmware update, not OS package changes.

Inspection:

```bash
acpidump > acpi.dat
numactl --hardware
lscpu
dmesg | grep -i acpi
```

### 3) BMC (Baseboard Management Controller)
BMC is an independent management microcontroller on server platforms.

Properties:

- separate power domain from host CPU
- independent network/control channel
- independent firmware storage/flash
- remains accessible when host OS is off, crashed, or unbootable

Functions:

- remote power control (on/off/reset/cycle)
- Serial-over-LAN/remote console
- sensor telemetry (temp/fans/voltage/power)
- system event log (SEL)
- inventory and firmware management

Common vendor ecosystems:

- Dell iDRAC
- HPE iLO
- Lenovo iMM/XClarity controller
- Supermicro and other generic BMC implementations

### 4) IPMI and out-of-band management
IPMI is the legacy-but-common command protocol for BMC control.

Access modes:

- out-of-band: dedicated BMC NIC (preferred for recovery and automation isolation)
- in-band: via host OS IPMI drivers/tooling

Core workflow with `ipmitool`:

```bash
ipmitool power status
ipmitool power on
ipmitool power off
ipmitool power reset
ipmitool power cycle
ipmitool sol activate
ipmitool sdr list
ipmitool sdr type Temperature
ipmitool sdr type Power Supply
ipmitool sel list
ipmitool sel elist
ipmitool sel clear
ipmitool chassis status
ipmitool fru print
ipmitool mc info
```

Operational note:

- treat `sel clear` as destructive log cleanup; export logs before clearing.

### 5) Redfish API
Redfish is the HTTPS/JSON management standard from DMTF and the modern successor to many IPMI automation patterns.

Capabilities:

- structured resource model
- role-based auth and stronger security model than plaintext/legacy flows
- inventory, power, health, event subscriptions
- firmware update workflows (`UpdateService`)

Core resources:

- `/redfish/v1/Systems`
- `/redfish/v1/Chassis`
- `/redfish/v1/Managers` (BMC)

Reality in production:

- base schema is standardized, but OEM extensions vary.
- robust automation needs vendor-profile testing.
- for new automation, prefer Redfish over raw IPMI where platform support is mature.

Example read:

```bash
curl -k -u user:pass https://<bmc>/redfish/v1/Systems
```

### 6) Secure Boot
Secure Boot is UEFI signature enforcement for pre-OS/early-OS chain elements.

Key stores:

- `PK` (Platform Key): root authority for platform Secure Boot configuration.
- `KEK` (Key Exchange Key): can update allowed/revoked databases.
- `db`: allowed signatures/hashes.
- `dbx`: revoked signatures/hashes.

Typical Linux chain:

1. firmware verifies signed shim/bootloader
2. shim verifies GRUB (or direct kernel path)
3. GRUB verifies kernel
4. kernel may enforce module signatures depending on policy

Tooling:

```bash
mokutil --sb-state
efibootmgr -v
ls /sys/firmware/efi/efivars
```

Additional note:

- many distributions ship `secureboot-db` packages/databases for `db`/`dbx` update workflows.

Cloud/container relevance:

- Secure Boot + measured boot + TPM attestation gives verifiable host state for confidential/regulated deployments.
- some platforms also bind early firmware trust decisions to TPM/HSM-backed roots of trust.

### 7) Hardware attestation and root of trust
Root of trust:

- hardware anchor (TPM/HSM/secure enclave) assumed to start from trustworthy state.

TPM-backed measured boot:

- firmware measures boot components into PCRs before executing them.
- creates tamper-evident measurement chain.

Remote attestation:

- verifier requests TPM quote (signed PCR state + nonce).
- host is accepted only if PCRs match approved policy/baseline.

Usage:

- fleet integrity checks
- confidential computing posture (for example AMD SEV / Intel TDX host trust workflows)

BMC attestation:

- modern platforms may include BMC-specific roots of trust (for example Cerberus/OpenTitan-family designs).
- goal is to ensure BMC firmware integrity before granting management-plane trust.

For TPM/LUKS details, see [disk-encryption.md](../linux/disk-encryption.md).

### 8) Firmware update operations
Risk profile:

- firmware updates are high-risk maintenance actions; failure can render host unbootable or unreachable without physical intervention.

Update channels:

- vendor tools (iDRAC/iLO UI/CLI like `racadm`, `hponcfg`, vendor APIs)
- Redfish `UpdateService`
- Linux `fwupd`/LVFS where supported
- PXE/iPXE or provisioning-pipeline driven rollout

Rollout discipline:

1. separate BMC and BIOS updates (do not batch blindly).
2. canary a small node set first.
3. verify post-update defaults did not reset critical settings.
4. confirm rollback path exists and is tested.
5. verify vendor-documented BIOS rollback support before production rollout.

Post-update checklist:

- boot mode/order and EFI entries
- Secure Boot state and key enrollment
- NUMA/NPS, memory speed, PCIe generation settings
- SR-IOV/IOMMU toggles
- power management policy (C-states, Turbo, power limits)

## Operational Relevance
- Firmware defaults can silently undo cluster performance tuning after upgrades.
- Incorrect ACPI tables can invalidate scheduler/NUMA assumptions and degrade distributed workload efficiency.
- BMC/Redfish automation quality determines incident recovery speed when hosts fail to boot.
- Secure/Measured boot and attestation are now part of production trust and compliance posture, not optional security extras.
- Firmware lifecycle strategy (staging, rollback, canaries) is a reliability primitive for large fleets.

## Debugging / Failure Scenarios
### 1) Node unreachable after BIOS update
1. Verify BMC reachability (`ipmitool mc info` or Redfish manager endpoint).
2. Check power/chassis state and SEL events.
3. Use SOL/virtual console for POST code or boot failure output.
4. Attempt known-good boot entry or rollback image through BMC/Redfish tools.
5. Validate BIOS settings reset (boot mode, storage mode, Secure Boot, NUMA, PCIe, SR-IOV).

### 2) OS NUMA topology suddenly wrong
1. Compare `numactl --hardware`, `lscpu`, and `/sys/devices/system/node`.
2. Inspect ACPI parsing warnings/errors in `dmesg`.
3. Dump and compare SRAT/SLIT/MADT against known-good firmware version.
4. If mismatch is firmware-induced, pin workload placement conservatively until patched firmware is deployed.

### 3) Secure Boot-enabled hosts fail module load
1. Confirm Secure Boot state and key enrollment (`mokutil --sb-state`).
2. Inspect kernel logs for signature rejection.
3. Verify module signing policy and keys (MOK/db path).
4. Re-sign/re-enroll keys or adjust trusted key chain via approved process.

### 4) Redfish automation works on one vendor, fails on another
1. Compare baseline schema and OEM extension usage.
2. Validate auth/session semantics and action targets per vendor docs.
3. Add compatibility abstraction and contract tests per platform generation.

### 5) Random performance regression after firmware rollout
1. Diff BIOS settings against pre-rollout baseline.
2. Check memory speed training result, NUMA mode, PCIe downtraining, C-state/Turbo policy.
3. Validate SR-IOV/IOMMU and ACPI-exposed topology did not change unexpectedly.

## Observability
High-signal platform checks:

```bash
# UEFI / boot configuration
efibootmgr -v
ls /sys/firmware/efi/efivars

# ACPI / topology sanity
acpidump > acpi.dat
lscpu
numactl --hardware
dmesg | grep -i -E 'acpi|efi'

# IPMI / BMC health
ipmitool mc info
ipmitool chassis status
ipmitool sdr list
ipmitool sel elist

# Firmware inventory/update state
fwupdmgr get-devices
fwupdmgr get-updates
```

Redfish probes:

```bash
curl -k -u user:pass https://<bmc>/redfish/v1/Managers
curl -k -u user:pass https://<bmc>/redfish/v1/Systems
curl -k -u user:pass https://<bmc>/redfish/v1/UpdateService
```

Interpretation notes:

- always correlate host logs with BMC SEL for full failure timeline.
- a "healthy" host OS view can hide underlying BMC or firmware degradation.

## References
- UEFI and ACPI specifications (UEFI Forum): https://uefi.org/specifications
- DMTF Redfish standards portal: https://www.dmtf.org/standards/redfish
- IPMI v2.0 specification (Intel-hosted copy): https://www.intel.com/content/www/us/en/products/docs/servers/ipmi/ipmi-second-gen-interface-spec-v2-rev1-1.html
- `ipmitool` project/documentation: https://github.com/ipmitool/ipmitool
- Linux UEFI EFI-stub documentation: https://docs.kernel.org/admin-guide/efi-stub.html
- `fwupd` / LVFS project: https://fwupd.org/
- Trusted Computing Group specifications portal: https://trustedcomputinggroup.org/
- `efibootmgr` project and usage reference: https://github.com/rhboot/efibootmgr and https://www.mankier.com/8/efibootmgr

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Firmware and Platform on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Firmware and Platform is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Firmware and Platform is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
