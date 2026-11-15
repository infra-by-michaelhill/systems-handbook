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

# Linux Debugging

## Key Questions
Questions this page equips you to answer:

1. A service is slow for 1 percent of requests. How do you decide whether the bottleneck is CPU, I/O, network, lock contention, or scheduler delay?
2. A process is stuck in `D` state. Which `/proc` files and kernel logs do you inspect first, and what confirms root cause?
3. How do you tell `EPERM` from a true I/O stall when a process appears hung?
4. When should you use `strace`, `perf trace`, or `bpftrace` for syscall-level investigation in production?
5. How do you move from symptom to evidence without changing the system state or biasing the incident?
6. A process has high RSS growth but low CPU. How do you isolate leaks versus fragmentation versus mapped-file growth?
7. How do you debug zombie buildup without restarting the parent service?
8. How do you capture a crash path with core dumps and map raw addresses back to source quickly?
9. Which commands distinguish NIC-level drops from TCP retransmits and qdisc pressure?
10. How do you explain every incident step as hypothesis -> command -> evidence -> decision?

## Mental Model
Debugging production Linux systems is a layer-isolation exercise.

1. Start with symptom and blast radius.
2. Identify failing layer first: process, syscall boundary, filesystem/storage, network, scheduler/resource.
3. Apply USE at each layer: Utilization, Saturation, Errors.
4. Keep one active hypothesis at a time and test it with minimally invasive commands.

Most failed investigations gather too much low-signal data before narrowing the domain.

## Control Flow / Architecture
Incident workflow (production-safe order):

1. Scope: Which services, hosts, and percentiles are affected?
2. Baseline: Capture read-only host and process state (`top`, `vmstat`, `/proc`, `ss`, `iostat`).
3. Layer assignment: classify symptom into CPU, memory, I/O, network, lock/scheduler, or crash/restart domain.
4. Targeted tracing:
   - syscall path: `strace` or `perf trace`
   - CPU hot path: `perf record/report`
   - latency distributions and kernel internals: `bpftrace`
5. Confirm/reject hypothesis with explicit evidence.
6. Only then apply change; measure before/after using same metric and window.

Rules:

- Read-only first.
- Avoid changing multiple variables during active incident.
- Preserve timeline and command output for post-incident analysis.

## Internal Mechanics
### 1) Debugging philosophy (USE + hypothesis discipline)
Principles:

- Identify failing layer before picking tools.
- One hypothesis at a time.
- Prefer read-only commands first.
- Apply USE to every resource:
  - Utilization: how busy is it?
  - Saturation: queueing/backlog/wait?
  - Errors: retries, faults, drops, denials?

Narration format for incident notes:

1. Symptom.
2. Resource domain.
3. First commands.
4. Evidence that confirms/rejects hypothesis.

### 2) `/proc` deep inspection
`/proc` gives kernel-truth snapshots with low overhead.

High-value files for one PID:

```bash
cat /proc/<pid>/status
cat /proc/<pid>/stat
cat /proc/<pid>/maps
cat /proc/<pid>/smaps
cat /proc/<pid>/smaps_rollup
ls -l /proc/<pid>/fd/
cat /proc/<pid>/fdinfo/<fd>
cat /proc/<pid>/syscall
cat /proc/<pid>/wchan
sudo cat /proc/<pid>/stack
ls /proc/<pid>/net/
cat /proc/<pid>/cgroup
```

Important fields:

- `/proc/<pid>/status`: `State`, `VmRSS`, `VmSize`, `Threads`, `SigBlk`, `SigPnd`, `voluntary_ctxt_switches`.
- `/proc/<pid>/stat`: `utime`, `stime`, `cutime`, `cstime`, `starttime`, `minflt`, `majflt`, `rss`, `processor`.
- `/proc/<pid>/maps`: mapping ranges, permissions (including writable segments), and backing file/library paths for version checks.
- `/proc/<pid>/smaps`: per-VMA `Pss`, `Private_*`, `Shared_*`, `Swap`.
- `/proc/<pid>/fdinfo/<fd>`: open flags, file position, and mount/inode context.
- `/proc/<pid>/syscall`: current syscall number and args for running thread.
- `/proc/<pid>/wchan`: kernel wait channel (where sleeping thread blocks).
- `/proc/<pid>/stack`: full kernel stack for blocked thread (root + stacktrace support required).
- `/proc/<pid>/net/*`: network state in that process namespace (sockets, protocol views, counters).
- `/proc/<pid>/cgroup`: cgroup membership, useful for CPU/memory quota context.

### 3) `strace`
`strace` answers "what syscalls is this process making or blocking on?"

Core patterns:

```bash
strace -p <pid>
strace -e trace=read,write,sendto,recvfrom -p <pid>
strace -T -tt -p <pid>
strace -c -p <pid>
strace -o trace.out -p <pid>
strace -f -o trace.out -p <pid>
```

Use case:

- Stuck process investigation: attach and identify blocking syscall (`futex`, `read`, `connect`, `ioctl`, etc.).

Caveat:

- ptrace-based overhead can be very high (often around 50x to 100x slowdown in busy paths). For lower-overhead syscall profiling at scale, use `perf trace` or targeted eBPF tracepoints.

### 4) `perf` for debugging
`perf` gives low-level CPU and scheduler evidence.

Quick characterization:

```bash
perf stat -p <pid> -e cycles,instructions,cache-misses,branch-misses -- sleep 10
```

Hot path capture:

```bash
perf record -F 99 -g -p <pid> -- sleep 30
perf report
```

Optional flamegraph pipeline:

```bash
perf script > out.perf
stackcollapse-perf.pl out.perf > out.folded
flamegraph.pl out.folded > cpu.svg
```

Other high-signal subcommands:

```bash
perf trace -p <pid>
perf top -p <pid>
perf lock record -p <pid> -- sleep 15 && perf lock report
perf sched record -p <pid> -- sleep 15 && perf sched latency
```

### 5) `bpftrace` for production debugging
`bpftrace` is useful for targeted distributions and argument-level visibility with low perturbation. In normal tracing use, it does not modify traced process state.

Examples:

```bash
# Slow read syscalls for one PID (microseconds histogram)
bpftrace -e 'tracepoint:syscalls:sys_enter_read /pid == <pid>/ { @ts[tid] = nsecs; }
tracepoint:syscalls:sys_exit_read /@ts[tid]/ { @lat = hist((nsecs-@ts[tid])/1000); delete(@ts[tid]); }'

# Print openat filenames
bpftrace -e 'tracepoint:syscalls:sys_enter_openat { printf("%d %s %s\n", pid, comm, str(args->filename)); }'

# Kprobe argument tracing (kernel function args)
bpftrace -e 'kprobe:tcp_connect { printf("pid=%d comm=%s sk=%p\\n", pid, comm, arg0); }'

# Uprobe argument tracing (userspace function args, example symbol)
bpftrace -e 'uprobe:/usr/bin/myservice:parse_request { printf("pid=%d arg0=%lx\\n", pid, arg0); }'

# Block I/O latency distribution
bpftrace -e 'tracepoint:block:block_rq_issue { @s[args->rq] = nsecs; }
tracepoint:block:block_rq_complete /@s[args->rq]/ { @io_us = hist((nsecs-@s[args->rq])/1000); delete(@s[args->rq]); }'

# Function duration histogram (entry/return pair)
bpftrace -e 'kprobe:vfs_read { @start[tid] = nsecs; }
kretprobe:vfs_read /@start[tid]/ { @vfs_read_us = hist((nsecs-@start[tid])/1000); delete(@start[tid]); }'

# TCP RTT style histogram (BTF-enabled kernels, per-socket smoothed RTT in usec)
bpftrace -e 'kprobe:tcp_rcv_established { $tp = (struct tcp_sock *)arg0; @tcp_rtt_us = hist(($tp->srtt_us >> 3)); }'

# Off-CPU (wakeup) latency
bpftrace -e 'tracepoint:sched:sched_wakeup { @ts[args->pid] = nsecs; }
tracepoint:sched:sched_switch /@ts[args->next_pid]/ { @offcpu_us = hist((nsecs-@ts[args->next_pid])/1000); delete(@ts[args->next_pid]); }'
```

Use this when averages hide tails and you need distributions.

### 6) Core dumps and `gdb`
Enable core dumps:

```bash
ulimit -c unlimited
cat /proc/sys/kernel/core_pattern
```

With systemd hosts:

```bash
coredumpctl list
coredumpctl info <pid>
coredumpctl gdb <pid>
```

Manual gdb attach:

```bash
gdb /usr/bin/program core
gdb /usr/bin/program <pid>
```

Essential gdb commands:

- `bt`
- `frame N`
- `info locals`
- `info registers`
- `p expr`
- `x/Nx addr`
- `thread apply all bt`
- `disas $pc-32, $pc+32`

Address translation:

```bash
addr2line -e /usr/bin/program 0x<addr>
```

Usability:

- Load libstdc++ pretty-printers and optional gdb-dashboard for C++ heavy services.

### 7) Profiling memory issues
Tool choices by phase:

- `valgrind --tool=memcheck`: high-fidelity memory bug/leak detection, high slowdown (often 10x to 50x).
- ASan (`-fsanitize=address`): compile-time instrumentation with lower overhead (often around 2x) and production-grade enough for canaries/staging at scale.
- LSan (`-fsanitize=leak` or integrated with ASan): leak detection in CI/staging.
- Heap profilers:
  - `heaptrack`
  - jemalloc profiler (`MALLOC_CONF=prof:true,...`)
  - gperftools tcmalloc heap profiler

Quick process memory summary:

```bash
cat /proc/<pid>/smaps_rollup
```

Interpretation:

- Rising RSS + stable request rate can be leak, cache growth, allocator fragmentation, or mapped-file expansion; verify with heap profile before tuning.

### 8) Debugging stuck processes (`D` state)
`D` means uninterruptible sleep, usually waiting on kernel resource or I/O.

Workflow:

```bash
ps -o pid,ppid,stat,wchan,comm -p <pid>
cat /proc/<pid>/wchan
sudo cat /proc/<pid>/stack
dmesg | grep -iE 'error|warn|fail|io|blk|ata|nfs|timeout'
```

Common causes:

- NFS/server path hang
- block device timeout or hardware fault
- futex wait path blocked by owner starvation or deadlock-like behavior
- blocked `ioctl`
- sometimes futex-like waits visible as syscall-side stalls (verify with syscall traces)

`D` tasks cannot be killed immediately with normal signals while blocked in uninterruptible kernel wait. Full kernel stack inspection requires root and kernel stacktrace support (commonly `CONFIG_STACKTRACE`).

### 9) Debugging zombie processes
Zombie process = exited child not yet reaped by parent (`wait*` not called).

Find zombies and parent:

```bash
ps -o pid,ppid,stat,comm | grep Z
```

Remediation:

- Fix parent logic to call `waitpid`/`wait4`.
- Send `SIGCHLD` to nudge parent if appropriate.
- If parent dies, PID 1/subreaper adopts and reaps zombies.

### 10) Network debugging
Command set:

```bash
ss -tulpen                      # all sockets with process info
ss -tnp state established       # established TCP
ss -tnp state time-wait         # TIME_WAIT count
netstat -s                      # TCP/UDP/IP error counters
ip -s link                      # NIC errors, drops
ethtool -S eth0                 # driver-level stats
tcpdump -i eth0 -w /tmp/cap.pcap
tcpdump -nn -i eth0 'tcp and port 443'
```

Interpretation shortcuts:

- NIC drops/errors rising -> driver/NIC/ring pressure.
- Retransmits/timeouts rising -> congestion/path loss/remote slowness.
- TIME_WAIT explosion -> connection churn behavior and socket lifecycle tuning issues.

### 11) Disk and filesystem debugging
Command set:

```bash
iostat -xz 1
iotop -o
lsof +D /path
fuser -v /path
dmesg | grep -iE 'error|warn|fail|io|blk|ata'
smartctl -a /dev/sda
```

Interpretation shortcuts:

- High `await` + high `%util` -> device saturation.
- High `await` + low `%util` -> queueing/path issues above device, or intermittent stalls.
- Repeated kernel storage warnings -> treat as reliability incident, not pure performance tuning.

### 12) High-signal habits for incident response
- Always narrate with evidence chain: symptom -> domain -> command -> result -> decision.
- Quantify percentiles and distributions, not only averages.
- Reproduce minimally (single request/thread/node) before global conclusions.
- Check obvious conditions first: disk full, OOM, crash loop, network partition, cgroup throttling.
- Save raw command output and timestamps for postmortem reconstruction.

## Operational Relevance
- AI infrastructure: intermittent tail latency often comes from scheduler stalls, storage bursts, or network retries that only appear in low-level tools.
- HPC and quant systems: tiny lock or cache effects can dominate SLA violations; low-overhead evidence collection is mandatory.
- GPU compute platforms: process, driver, and kernel interactions require fast layer isolation to avoid unnecessary restarts.
- Distributed systems: one host-level bottleneck can cascade through retries and backpressure, so rapid root-cause attribution reduces blast radius.

## Debugging / Failure Scenarios
### 1) p99 latency spike, average looks normal
1. `perf stat` to classify CPU vs memory stall.
2. `perf record/report` for hot path.
3. `bpftrace` histogram for syscall or I/O latency distribution.
4. Correlate with service-level percentiles and request class.

### 2) Stuck worker threads with no obvious CPU usage
1. Check `/proc/<pid>/status`, `wchan`, and `stack`.
2. Attach `strace -p` to identify blocking syscall.
3. Use `dmesg` for kernel I/O/driver warnings.
4. Confirm if issue is external dependency (disk/NFS/network).

### 3) Rapid restart/crash loop
1. Ensure core dumps are enabled.
2. Use `coredumpctl` and `gdb bt` to identify crash frame.
3. Map PCs to source via `addr2line`.
4. Verify binary and symbol versions match deployed artifact.

### 4) FD leak and eventual service failure
1. Count `/proc/<pid>/fd` over time.
2. Use `lsof -p <pid>` and `/proc/<pid>/fdinfo` to identify descriptor type and growth pattern.
3. Confirm leak origin with targeted request replay.

### 5) Connection failures under load
1. `ss -s`, `netstat -s`, `ip -s link`, `ethtool -S`.
2. Check SYN backlog/TIME_WAIT behavior.
3. Capture packet trace for reset/retransmit patterns.

## Observability
Keep these signals continuously available:

1. CPU: utilization, runqueue depth, context-switch rate, IPC, cache misses.
2. Memory: RSS/PSS trends, major faults, OOM events.
3. I/O: await, queue depth, utilization, error counts.
4. Network: drops/errors/retransmits, socket states, NIC driver counters.
5. Synchronization: lock wait time, off-CPU latency, futex wait rate.

Minimal command kit during incidents:

```bash
vmstat 1
pidstat -durh -p <pid> 1
perf stat -p <pid> -- sleep 10
ss -s
iostat -xz 1
cat /proc/<pid>/status
cat /proc/<pid>/syscall
```

## References
- Brendan Gregg Linux Performance: https://www.brendangregg.com/linuxperf.html
- `strace(1)` man page: https://man7.org/linux/man-pages/man1/strace.1.html
- `perf(1)` man page: https://man7.org/linux/man-pages/man1/perf.1.html
- `gdb(1)` man page: https://man7.org/linux/man-pages/man1/gdb.1.html
- `proc(5)` man page: https://man7.org/linux/man-pages/man5/proc.5.html
- `core(5)` man page: https://man7.org/linux/man-pages/man5/core.5.html
- bpftrace reference guide: https://github.com/bpftrace/bpftrace/blob/master/docs/reference_guide.md
- Julia Evans strace zine: https://jvns.ca/blog/2015/04/14/strace-zine/
- Julia Evans Linux tracing overview: https://jvns.ca/blog/2017/07/05/linux-tracing-systems/
- Sysdig blog (debugging/performance posts): https://sysdig.com/blog/?s=debugging
- Netflix Tech Blog performance posts: https://netflixtechblog.com/tagged/performance

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux Debugging on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux Debugging is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux Debugging is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
