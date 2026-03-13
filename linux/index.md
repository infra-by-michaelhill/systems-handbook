---
type: reference
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

# Linux Section Index

## Purpose
Scenario-based navigation for the Linux section when you need the right page quickly during study or incident response.

## When To Use This
Use this when the symptom is known but the subsystem is not yet narrowed.

## Reference

A scenario-based navigation guide. Start here when you know the symptom but not which page to read.

---

## Scenario Index

### CPU

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| High CPU utilization, unclear which code | [debugging.md](debugging.md) → perf section | [scheduler.md](scheduler.md), [ebpf-and-perf.md](ebpf-and-perf.md) |
| Latency jitter on a latency-critical thread | [scheduler.md](scheduler.md) → isolation section | [synchronization.md](synchronization.md), [syscalls.md](syscalls.md) |
| Adding threads stops improving throughput | [scheduler.md](scheduler.md) → NUMA placement | [processes-and-threads.md](processes-and-threads.md) |
| Perf stat shows high IPC but slow wallclock | [ebpf-and-perf.md](ebpf-and-perf.md) | [syscalls.md](syscalls.md) → overhead section |
| SCHED_FIFO process starving other work | [scheduler.md](scheduler.md) → RT classes | [foundations.md](foundations.md) |
| High voluntary_ctxt_switches, low CPU | [scheduler.md](scheduler.md) → context switch cost | [synchronization.md](synchronization.md) |

### Memory

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| OOM kill — unexpected or premature | [memory-management.md](memory-management.md) → OOM section | [namespaces-cgroups.md](namespaces-cgroups.md) |
| Memory leak (heap grows, never freed) | [debugging.md](debugging.md) → heap profiling | [memory-management.md](memory-management.md) → mmap section |
| High swap usage, performance degraded | [memory-management.md](memory-management.md) → swapping | [monitoring.md](monitoring.md) |
| Process showing high VSZ but low RSS | [memory-management.md](memory-management.md) → address space layout | [processes-and-threads.md](processes-and-threads.md) |
| THP causing periodic latency spikes | [memory-management.md](memory-management.md) → THP | [scheduler.md](scheduler.md) |
| mlock() failure under memory pressure | [memory-management.md](memory-management.md) → huge pages | [permissions.md](permissions.md) → capabilities |

### I/O and Filesystem

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| High iowait, unclear disk or memory | [io-subsystem.md](io-subsystem.md) → block layer | [monitoring.md](monitoring.md) → saturation |
| "No space left on device" with df -h showing free space | [filesystem-internals.md](filesystem-internals.md) → inode exhaustion | [debugging.md](debugging.md) |
| Deleted file not freeing disk space | [filesystem-internals.md](filesystem-internals.md) → deletion semantics | [file-descriptors.md](file-descriptors.md) |
| fsync latency too high for durability SLO | [io-subsystem.md](io-subsystem.md) → durability | [filesystem-internals.md](filesystem-internals.md) → ext4 journal modes |
| Slow workload with many small files | [filesystem-internals.md](filesystem-internals.md) → dcache | [ebpf-and-perf.md](ebpf-and-perf.md) |
| O_DIRECT vs buffered I/O decision | [io-subsystem.md](io-subsystem.md) → I/O mode comparison | [filesystem-internals.md](filesystem-internals.md) |

### Processes and Threads

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Zombie processes accumulating | [processes-and-threads.md](processes-and-threads.md) → zombie | [signals-and-ipc.md](signals-and-ipc.md) |
| Process stuck in D state (uninterruptible) | [debugging.md](debugging.md) → D state | [io-subsystem.md](io-subsystem.md) |
| Signal not delivered as expected | [signals-and-ipc.md](signals-and-ipc.md) → delivery | [processes-and-threads.md](processes-and-threads.md) |
| Fork in a multithreaded process fails or deadlocks | [processes-and-threads.md](processes-and-threads.md) → multithreaded fork | [signals-and-ipc.md](signals-and-ipc.md) |
| IPC latency between processes | [signals-and-ipc.md](signals-and-ipc.md) → IPC comparison | [file-descriptors.md](file-descriptors.md) |

### Syscalls and Kernel Interface

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Syscall-heavy workload slower after OS upgrade | [syscalls.md](syscalls.md) → Spectre/Meltdown overhead | [ebpf-and-perf.md](ebpf-and-perf.md) |
| gettimeofday() faster than expected | [syscalls.md](syscalls.md) → vDSO | [foundations.md](foundations.md) |
| seccomp filter blocking unexpected calls | [syscalls.md](syscalls.md) → seccomp | [permissions.md](permissions.md) |
| Tracing which syscalls a process makes | [syscalls.md](syscalls.md) → tracing | [ebpf-and-perf.md](ebpf-and-perf.md) |
| Syscall returns EINTR unexpectedly | [syscalls.md](syscalls.md) → ERESTARTSYS | [signals-and-ipc.md](signals-and-ipc.md) |

### Concurrency and Synchronization

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Mutex deadlock or live lock | [synchronization.md](synchronization.md) → deadlock | [debugging.md](debugging.md) |
| High lock contention on kernel resource | [synchronization.md](synchronization.md) → futex | [ebpf-and-perf.md](ebpf-and-perf.md) |
| False sharing causing cache line bouncing | [synchronization.md](synchronization.md) → false sharing | [processes-and-threads.md](processes-and-threads.md) |
| Reader-writer lock unfairness | [synchronization.md](synchronization.md) → rwlock | [scheduler.md](scheduler.md) |

### Networking

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| TCP connection latency higher than expected | [network-stack-internals.md](network-stack-internals.md) → TCP state | [syscalls.md](syscalls.md) |
| NIC receive drops under high packet rate | [network-stack-internals.md](network-stack-internals.md) → RX path | [monitoring.md](monitoring.md) |
| epoll not scaling under connection load | [file-descriptors.md](file-descriptors.md) → epoll | [network-stack-internals.md](network-stack-internals.md) |
| Kernel-bypass vs standard socket decision | [network-stack-internals.md](network-stack-internals.md) → DPDK/XDP | [io-subsystem.md](io-subsystem.md) |

### Containers and Namespaces

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Container OOM killed unexpectedly | [namespaces-cgroups.md](namespaces-cgroups.md) → memory cgroup | [memory-management.md](memory-management.md) → OOM |
| Container CPU throttling under cgroup quota | [namespaces-cgroups.md](namespaces-cgroups.md) → CPU controller | [scheduler.md](scheduler.md) |
| Container can't see expected network | [namespaces-cgroups.md](namespaces-cgroups.md) → net namespace | [network-stack-internals.md](network-stack-internals.md) |
| Resource accounting mismatch (host vs container) | [namespaces-cgroups.md](namespaces-cgroups.md) → cgroup v2 | [monitoring.md](monitoring.md) |

### Security and Permissions

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Permission denied despite seemingly correct permissions | [permissions.md](permissions.md) → ACL mask | [foundations.md](foundations.md) → basic permissions |
| Capability not inherited across exec | [permissions.md](permissions.md) → capability inheritance | [processes-and-threads.md](processes-and-threads.md) |
| SELinux/AppArmor denying access | [permissions.md](permissions.md) → MAC section | [debugging.md](debugging.md) |
| SUID binary security review | [permissions.md](permissions.md) → SUID | [syscalls.md](syscalls.md) |

### Observability and Debugging

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Unknown production incident — where to start | [debugging.md](debugging.md) → USE/hypothesis | [monitoring.md](monitoring.md) |
| Need custom kernel metric | [ebpf-and-perf.md](ebpf-and-perf.md) → bpftrace | [monitoring.md](monitoring.md) |
| Service is slow — latency profile unclear | [debugging.md](debugging.md) → perf workflow | [ebpf-and-perf.md](ebpf-and-perf.md) |
| Alert fired — validating with USE method | [monitoring.md](monitoring.md) → USE method | [debugging.md](debugging.md) |
| Core dump analysis | [debugging.md](debugging.md) → gdb section | [processes-and-threads.md](processes-and-threads.md) |

### Boot and Platform

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| System won't boot — diagnosing stage | [boot-process.md](boot-process.md) → stage failure | [foundations.md](foundations.md) → systemd |
| initramfs failing to mount root | [boot-process.md](boot-process.md) → initramfs | [filesystem-internals.md](filesystem-internals.md) |
| systemd unit failing at startup | [foundations.md](foundations.md) → systemd unit | [debugging.md](debugging.md) |
| kexec / kdump setup | [boot-process.md](boot-process.md) → kexec | [debugging.md](debugging.md) |

### Encryption

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| dm-crypt performance impact assessment | [disk-encryption.md](disk-encryption.md) → overhead | [io-subsystem.md](io-subsystem.md) |
| LUKS key slot / key rotation | [disk-encryption.md](disk-encryption.md) → key management | [permissions.md](permissions.md) |
| TPM-backed boot attestation | [disk-encryption.md](disk-encryption.md) → TPM | [boot-process.md](boot-process.md) |

---

## File Map

| File | What It Covers |
|------|---------------|
| [foundations.md](foundations.md) | Filesystem hierarchy, process model, systemd basics, permissions, shell — start here if any fundamentals are unfamiliar |
| [boot-process.md](boot-process.md) | UEFI, GRUB2, kernel initialization, initramfs, systemd, kexec |
| [processes-and-threads.md](processes-and-threads.md) | task_struct, fork/clone/exec, CoW, threading model, zombie lifecycle |
| [scheduler.md](scheduler.md) | CFS, RT classes, DEADLINE, NUMA placement, isolation, context switch cost |
| [syscalls.md](syscalls.md) | SYSCALL instruction, vDSO, Spectre overhead, ERESTARTSYS, tracing, seccomp |
| [signals-and-ipc.md](signals-and-ipc.md) | Signal delivery, handler safety, pipes, Unix sockets, shared memory, futex, semaphores |
| [memory-management.md](memory-management.md) | Virtual memory, page faults, mmap, huge pages, THP, OOM, NUMA policies |
| [file-descriptors.md](file-descriptors.md) | FD table, epoll, io_uring, sendfile/splice, fd limit management |
| [io-subsystem.md](io-subsystem.md) | Page cache, buffered vs O_DIRECT vs mmap, fsync, block layer, io_uring |
| [filesystem-internals.md](filesystem-internals.md) | VFS, inodes, dentries, ext4, XFS, CoW filesystems, tmpfs, file locking |
| [network-stack-internals.md](network-stack-internals.md) | Kernel network path, TCP/UDP, socket buffers, NIC offloads, XDP/DPDK |
| [namespaces-cgroups.md](namespaces-cgroups.md) | All 8 namespace types, cgroup v2 controllers, container resource accounting |
| [synchronization.md](synchronization.md) | Futex, mutex, spinlock, RCU, memory ordering, false sharing, lock-free patterns |
| [permissions.md](permissions.md) | DAC, capabilities, seccomp, SELinux, AppArmor, ACLs, privilege escalation |
| [ebpf-and-perf.md](ebpf-and-perf.md) | perf, bpftrace, eBPF programs, tracepoints, kprobes, PMU events |
| [monitoring.md](monitoring.md) | USE method, RED method, /proc metrics, PSI, cgroup telemetry, baseline discipline |
| [debugging.md](debugging.md) | Incident workflow, strace/perf/bpftrace toolchain, D state, core dumps, memory profiling |
| [disk-encryption.md](disk-encryption.md) | dm-crypt, LUKS, TPM, measured boot, key management, performance overhead |

## Where To Go Next
Jump to the mapped page for the closest symptom and use this index again if the failure signature changes.
