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

# Namespaces and Cgroups

## Key Questions
Questions this page equips you to answer:

1. How does a container prevent visibility of host PIDs while still allowing host tools to inspect container tasks?
2. Why can a workload be CPU-starved even when host CPU usage looks low, and how do `cpu.max` and scheduler throttling explain it?
3. What is the practical boundary between isolation (`namespaces`) and resource governance (`cgroups`), and where do production failures happen between them?
4. How do user namespaces and capability sets enable rootless containers while still limiting kernel attack surface?
5. Why does cgroup v2 usually provide more predictable behavior than v1 for modern orchestration stacks?
6. How does `docker run` map to `clone()` flags, namespace setup, cgroup placement, `pivot_root`, and `execve()`?
7. In Kubernetes, why are Burstable/BestEffort pods killed earlier under memory pressure than Guaranteed pods?
8. Which commands let you prove, not guess, a process's namespace membership, cgroup limits, and applied seccomp/capability policy?

## Mental Model
A containerized workload is still a normal Linux process tree. Its behavior is defined by four kernel layers:

- Namespaces: what the process can see.
- Cgroups: what the process can consume.
- Capabilities: what privileged operations it may perform.
- Seccomp-BPF: which syscalls are allowed.

Most production incidents in this area are not "container bugs". They are mismatches between those four layers and workload assumptions.

## Control Flow / Architecture
High-level path from `docker run` (or Kubernetes) to kernel primitives:

1. API layer:
   - `docker`/kubelet asks container runtime (`containerd`/CRI-O) to create a container.
2. OCI runtime stage (`runc`):
   - Creates process with `clone()`/`clone3()` and namespace flags.
   - Configures UID/GID mappings if user namespaces are used.
   - Applies cgroup placement and limits under `/sys/fs/cgroup`.
3. Filesystem and mount setup:
   - Builds mount namespace, bind mounts, and propagation settings.
   - Uses `pivot_root`/`chroot`-style handoff into container root filesystem.
4. Security policy:
   - Drops/adds capabilities.
   - Installs seccomp filter (`SECCOMP_MODE_FILTER`).
5. Start workload:
   - `execve()` container init process (PID 1 in container PID namespace).
6. Steady state:
   - Scheduler and memory reclaim operate with cgroup constraints.
   - Observability and lifecycle control happen through namespace/cgroup views.

## Internal Mechanics
### Namespace mechanics: `unshare`, `setns`, `nsenter`, `/proc/<pid>/ns`
Namespace objects are kernel objects referenced via file descriptors. Key tools:

```bash
# Create a process in new namespaces
unshare --fork --pid --mount --uts --ipc --net --user --map-root-user /bin/bash

# Join namespaces of an existing process
nsenter --target <pid> --mount --uts --ipc --net --pid --cgroup /bin/bash

# Inspect namespace identities (inode-like IDs)
ls -l /proc/<pid>/ns
```

Core mechanics:

- `unshare(2)`: detach current task from selected shared context and create new namespace membership.
- `setns(2)`: move a task into an existing namespace (with constraints).
- `/proc/<pid>/ns/*`: symlinks exposing namespace handles for inspection and joins.

### All 8 Linux namespace types
| Namespace | Isolates | Kernel mechanism | Common use | Gotcha |
|---|---|---|---|---|
| PID | PID number space and process tree visibility | per-namespace PID mapping; namespace-local PID 1 | containers, nested process trees | PID 1 semantics differ: signal handling/reaping behavior is critical |
| Mount (`mnt`) | Mount table and mount events | per-namespace mount tree + propagation flags | container rootfs and bind-mount isolation | propagation mode errors leak mounts across host/container |
| Network (`net`) | Interfaces, routes, conntrack, firewall rules | per-netns network stack instance | pod/container networking | iptables/nft rules are per-netns, host rules may not apply inside container |
| UTS | hostname + NIS domain name | per-namespace utsname struct | per-container hostname | hostname isolation does not imply network isolation |
| IPC | SysV IPC and POSIX mqueue namespaces | per-namespace IPC objects | isolate shared memory/queues between tenants | shared host IPC (`--ipc=host`) collapses boundary |
| User | UID/GID mappings and capability scope | uid_map/gid_map mapping + namespace-scoped capabilities | rootless containers | mapping mistakes can create privilege surprises on shared filesystems |
| Time | monotonic/boottime offsets | per-namespace clock offsets | checkpoint/restore, simulation | offsets are not full independent clocks; NTP still host-governed |
| Cgroup | cgroup path view | virtualized cgroup path exposure | hide host cgroup topology | view isolation does not remove resource enforcement |

#### PID namespace specifics
- Container PID 1 must reap zombies; if not, process tables leak.
- Nested PID namespaces exist; host sees full ancestry, inner namespace sees local IDs.
- `/proc` must be mounted in namespace context to reflect namespace-local PIDs.

#### Mount namespace specifics
- Mount propagation modes: `shared`, `slave`, `private`, `unbindable` determine event flow.
- `pivot_root` is common for runtime rootfs handoff; wrong propagation policy causes cross-namespace surprises.

#### Network namespace specifics
- Each netns has independent devices, routes, and firewall tables.
- Typical container wiring: veth pair (one end in host netns, one end in container netns).

#### User namespace specifics
- UID/GID mappings configured via `newuidmap`/`newgidmap` for rootless flows.
- Capabilities inside user namespace are scoped; "root in container" != unrestricted host root.

#### Time namespace specifics
- Linux 5.6+ supports per-namespace offsets for selected clocks.
- Useful for checkpoint/restore and deterministic test environments.

### cgroups v1 vs v2
v1:

- Separate hierarchies per controller.
- Inconsistent semantics across controllers.
- Harder delegation and cross-resource reasoning.

v2:

- Unified hierarchy mounted at `/sys/fs/cgroup`.
- Consistent model and better composition.
- Threaded mode support for thread-granular control in delegated trees.
- Delegation model designed for orchestrators and nested managers.

Migration reality:

- New production systems should prefer v2 where runtime/orchestrator support is available.
- Mixed/legacy environments often expose compatibility modes; verify what is actually mounted.

Quick checks:

```bash
mount | rg cgroup
stat -fc %T /sys/fs/cgroup   # cgroup2fs means v2
cat /proc/cgroups
```

### cgroup v2 controllers that matter most
#### CPU controller
- `cpu.max`: quota/period (`max` means no hard cap).
- `cpu.weight`: proportional sharing under contention.
- `cpu.pressure`: stall visibility (PSI).

Example:

- `cpu.max = 50000 100000` means up to `50%` of one CPU over each `100 ms` period
- `cpu.max = 200000 100000` means roughly 2 CPUs of runtime

```bash
cat /sys/fs/cgroup/<group>/cpu.max
cat /sys/fs/cgroup/<group>/cpu.weight
cat /sys/fs/cgroup/<group>/cpu.stat
cat /sys/fs/cgroup/<group>/cpu.pressure
```

#### Memory controller
- `memory.max`: hard cap.
- `memory.high`: throttling/reclaim pressure threshold.
- `memory.low`: protection hint under reclaim.
- `memory.current`: live usage.
- `memory.pressure`: memory PSI.
- v1 had `memory.oom_control`; in v2, OOM signaling is mainly via `memory.events` + `memory.oom.group`.

```bash
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.max
cat /sys/fs/cgroup/<group>/memory.high
cat /sys/fs/cgroup/<group>/memory.low
cat /sys/fs/cgroup/<group>/memory.events
cat /sys/fs/cgroup/<group>/memory.pressure
```

#### I/O controller (`io`)
- `io.max`: throttling limits by device.
- `io.weight`: relative distribution.
- `io.pressure`: IO stall visibility.

```bash
cat /sys/fs/cgroup/<group>/io.max
cat /sys/fs/cgroup/<group>/io.weight
cat /sys/fs/cgroup/<group>/io.stat
cat /sys/fs/cgroup/<group>/io.pressure
```

#### PIDs controller
- `pids.max`: hard cap on tasks.
- `pids.current`: current usage.

Operational rule of thumb:

- a starting `pids.max` in the low thousands, such as `4096`, is common for service containers
- too low and normal thread bursts fail with `EAGAIN`
- too high and leak paths or fork bombs have too much blast radius

```bash
cat /sys/fs/cgroup/<group>/pids.current
cat /sys/fs/cgroup/<group>/pids.max
```

#### Cpuset controller
- `cpuset.cpus`: allowed CPUs.
- `cpuset.mems`: allowed NUMA nodes.

```bash
cat /sys/fs/cgroup/<group>/cpuset.cpus
cat /sys/fs/cgroup/<group>/cpuset.mems
```

#### Freezer
- v2 uses `cgroup.freeze` (`0`/`1`), with frozen state reflected in `cgroup.events`.
- Used by checkpoint/restore pipelines (CRIU) and controlled quiesce operations.

```bash
cat /sys/fs/cgroup/<group>/cgroup.freeze
cat /sys/fs/cgroup/<group>/cgroup.events
```

### OOM killer in cgroup context
Key mechanics:

- Kernel OOM victim selection factors include memory footprint and `oom_score_adj` (`-1000` to `1000`).
- `memory.oom.group=1` kills the whole cgroup as a unit instead of one process.

Kubernetes relevance:

- Guaranteed pods (requests == limits for all containers) get stronger protection.
- Burstable and BestEffort are usually more likely OOM victims under node pressure.

```bash
cat /proc/<pid>/oom_score
cat /proc/<pid>/oom_score_adj
cat /sys/fs/cgroup/<group>/memory.oom.group
cat /sys/fs/cgroup/<group>/memory.events
```

### Linux capabilities
Capabilities split "root" into fine-grained privilege bits.

High-impact capabilities in infra systems:

- `CAP_NET_ADMIN`, `CAP_NET_RAW`
- `CAP_SYS_ADMIN` (very broad)
- `CAP_SYS_PTRACE`
- `CAP_SYS_NICE`
- `CAP_SYS_RESOURCE`
- `CAP_CHOWN`, `CAP_DAC_OVERRIDE`

Capability sets:

- Permitted
- Effective
- Inheritable
- Bounding
- Ambient

Inspecting capabilities:

```bash
cat /proc/<pid>/status | rg '^Cap(Prm|Eff|Bnd|Amb|Inh):'
capsh --decode=<hex-mask>
```

### seccomp-BPF
seccomp filter mode (`SECCOMP_MODE_FILTER`) allows syscall allow/deny decisions using BPF filters.

Operational usage:

- Docker and Kubernetes commonly apply a default profile (`RuntimeDefault`) that blocks dangerous/rare syscalls.
- Custom profiles are usually generated with libseccomp tooling or runtime JSON profiles.

Why it matters:

- seccomp reduces kernel attack surface even after namespace/capability isolation.
- Too-strict profiles break workloads in non-obvious ways (for example `clone3`, `perf_event_open`, `bpf`).

### Practical runtime anatomy (`docker run` -> kernel)
1. `docker run` reaches containerd via dockerd.
2. containerd invokes `runc create` with OCI bundle config.
3. `runc` creates task with namespace flags and user mappings.
4. Runtime sets cgroup path and controller limits.
5. Root filesystem mounted; `pivot_root`/mount setup executed in mount namespace.
6. Capabilities reduced, seccomp installed, `no_new_privs` applied.
7. `execve()` starts container PID 1.

## Operational Relevance
- Multi-tenant AI/HPC clusters depend on strict namespace boundaries to prevent cross-job data and control-plane leakage.
- Cgroup misconfiguration directly changes performance isolation: CPU throttling, memory reclaim pressure, I/O starvation, and PID exhaustion.
- User namespace and capability policy decide whether rootless workflows are safe or privilege-escalation-prone.
- Seccomp policy can be the difference between exploitable kernel surface and constrained blast radius.
- Correct cpuset/memory node placement is critical for NUMA-sensitive training and low-latency quant workloads.

## Debugging / Failure Scenarios
### 1) "Container cannot see expected processes"
```bash
cat /proc/<pid>/status | rg 'NSpid|Pid|PPid'
ls -l /proc/<pid>/ns/pid /proc/1/ns/pid
nsenter --target <pid> --pid --mount --uts --ipc --net ps -ef
```
Likely causes:
- Joined wrong PID namespace.
- `/proc` mounted from wrong namespace context.

### 2) "Pod is slow but host CPU looks idle"
```bash
cat /sys/fs/cgroup/<group>/cpu.max
cat /sys/fs/cgroup/<group>/cpu.stat
cat /sys/fs/cgroup/<group>/cpu.pressure
systemd-cgtop
```
Likely causes:
- CFS quota throttling (`nr_throttled` rising).
- Tight `cpu.max` or low `cpu.weight` under contention.

### 3) "Unexpected OOM kills inside one workload"
```bash
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.max
cat /sys/fs/cgroup/<group>/memory.events
cat /proc/<pid>/oom_score_adj
dmesg -T | rg -i 'oom|killed process'
```
Likely causes:
- Hard memory cap too low for burst.
- QoS class/`oom_score_adj` makes workload a preferred victim.
- `memory.oom.group` policy mismatch with app process model.
- Host free memory does not invalidate the incident. If `memory.max` or sustained `memory.high` reclaim is the boundary, the container can die while the host still appears comfortable.

### 4) "Capability denied / operation not permitted"
```bash
cat /proc/<pid>/status | rg '^Cap(Prm|Eff|Bnd|Amb|Inh):'
capsh --decode=<CapEff_hex>
```
Likely causes:
- Required capability dropped from effective/bounding set.
- User namespace remap changes perceived privilege.

### 5) "Syscall blocked only in containers"
```bash
cat /proc/<pid>/status | rg '^Seccomp:'
journalctl -k -b | rg -i 'seccomp'
```
Likely causes:
- Runtime default seccomp profile blocks syscall.
- Kernel/runtime mismatch with profile assumptions.

### 6) "Network namespace exists but traffic blackholes"
```bash
nsenter --target <pid> --net ip addr
nsenter --target <pid> --net ip route
ip link show
```
Likely causes:
- veth pair created but host-side attachment to bridge/CNI datapath is missing
- routes or iptables/nft rules installed in the wrong namespace
- netns is correct, but the wiring around it is incomplete

### 7) Legacy cgroup-tools commands (v1-heavy environments)
```bash
cgcreate -g memory,cpu:/batchA
cgset -r memory.limit_in_bytes=4G batchA
cgset -r cpu.cfs_quota_us=200000 batchA
```
Use only when operating v1/compat stacks; prefer native v2 interfaces for new deployments.

## Observability
Core inspection commands:

```bash
# Namespace membership and IDs
ls -l /proc/<pid>/ns
readlink /proc/<pid>/ns/*

# Cgroup placement
cat /proc/<pid>/cgroup
systemd-cgls
systemd-cgtop

# cgroup v2 pressure and events
cat /sys/fs/cgroup/<group>/cpu.pressure
cat /sys/fs/cgroup/<group>/memory.pressure
cat /sys/fs/cgroup/<group>/io.pressure
cat /sys/fs/cgroup/<group>/memory.events

# Host-wide pressure
cat /proc/pressure/cpu
cat /proc/pressure/memory
cat /proc/pressure/io
```

Signals worth alerting on:

- `cpu.stat` throttling counters rising quickly.
- `memory.events` (`oom`, `oom_kill`, `high`) growth.
- Sustained non-zero PSI for CPU/memory/IO.
- `pids.current / pids.max` approaching limit.

## References
- Linux kernel docs: namespaces overview: https://docs.kernel.org/admin-guide/namespaces/index.html
- Linux kernel docs: cgroup v2: https://docs.kernel.org/admin-guide/cgroup-v2.html
- Linux kernel docs: seccomp filter API: https://docs.kernel.org/userspace-api/seccomp_filter.html
- man page: `namespaces(7)`: https://man7.org/linux/man-pages/man7/namespaces.7.html
- man page: `pid_namespaces(7)`: https://man7.org/linux/man-pages/man7/pid_namespaces.7.html
- man page: `user_namespaces(7)`: https://man7.org/linux/man-pages/man7/user_namespaces.7.html
- man page: `cgroups(7)`: https://man7.org/linux/man-pages/man7/cgroups.7.html
- man page: `unshare(2)`: https://man7.org/linux/man-pages/man2/unshare.2.html
- man page: `setns(2)`: https://man7.org/linux/man-pages/man2/setns.2.html
- man page: `nsenter(1)`: https://man7.org/linux/man-pages/man1/nsenter.1.html
- man page: `capabilities(7)`: https://man7.org/linux/man-pages/man7/capabilities.7.html
- man page: `seccomp(2)`: https://man7.org/linux/man-pages/man2/seccomp.2.html
- OCI Runtime Spec: https://github.com/opencontainers/runtime-spec
- `runc` project: https://github.com/opencontainers/runc
- Kubernetes Pod QoS classes: https://kubernetes.io/docs/concepts/workloads/pods/pod-qos/
- Docker seccomp profile docs: https://docs.docker.com/engine/security/seccomp/
- LWN: Namespaces in operation, part 1: https://lwn.net/Articles/531890/
- LWN: Namespaces in operation, part 5 (user namespaces): https://lwn.net/Articles/532593/
- LWN: Towards cgroup v2: https://lwn.net/Articles/671722/
- LWN: cgroup v2 updates and adoption path: https://lwn.net/Articles/722746/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Namespaces and Cgroups on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Namespaces and Cgroups is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Namespaces and Cgroups is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
