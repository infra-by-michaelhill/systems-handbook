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

# eBPF and perf

## Key Questions
Questions this page equips you to answer:

1. How do you isolate a production CPU spike to a specific function path without restarting a service?
2. When should you use a tracepoint instead of a kprobe, and what breaks if a kernel symbol changes?
3. Why can two systems with identical CPU utilization have very different IPC and tail latency?
4. How does the eBPF verifier enforce safety, and which verifier failures usually indicate design problems in the probe logic?
5. How do eBPF maps and ring buffers differ in data movement and overhead under high event rates?
6. What is the fastest workflow to move from "high latency alert" to a confirmed kernel/user-space bottleneck?
7. How does `io_uring` or network stack behavior show up in `perf` samples versus off-CPU traces?
8. How do you decide between `perf`, `bpftrace`, and `ftrace` for the same incident?
9. What is the operational difference between XDP `DROP`, `REDIRECT`, and `PASS` in a packet-drop event?
10. Which capability and kernel settings gate eBPF in production (`CAP_BPF`, `CAP_SYS_ADMIN`, unprivileged BPF disable)?

## Mental Model
eBPF and `perf` are complementary layers of Linux observability:

1. `perf` tells you where CPU and hardware events are consumed at sample scale.
2. eBPF lets you attach logic to specific kernel/user events and collect custom, structured telemetry.
3. `ftrace` provides low-level kernel execution tracing when you need function-level timing and sequencing.

For incident response:

- Start broad with `perf stat` and high-level counters.
- Narrow hot paths with `perf record/report` and flamegraphs.
- Use eBPF (`bpftrace`/libbpf) to validate a specific hypothesis (latency distribution, lock wait, queue depth, drop reason).

## Control Flow / Architecture
Typical production workflow:

1. Detect symptom (CPU saturation, p99 spike, packet drop, I/O wait increase).
2. Characterize resource behavior with `perf stat` (instructions, cycles, IPC, cache misses, branch misses).
3. Localize hot code with `perf record` + `perf report` (or flamegraph).
4. Attach eBPF probes at relevant hooks (syscalls, scheduler, block I/O, TCP, app uprobes).
5. Correlate kernel findings with application metrics (request class, queue depth, shard, GPU job stage).
6. Apply fix and verify with the same probe set to avoid confirmation bias.

Execution path of an eBPF program:

1. Userspace loader (bpftrace/libbpf/bpftool/app) loads bytecode via `bpf(2)`.
2. Kernel verifier proves safety and checks helper/map access.
3. Optional JIT compiles bytecode to native instructions.
4. Program is attached to hook (tracepoint, kprobe, XDP, tc, cgroup, etc.).
5. On event, program runs in-kernel, reads context, updates map/ring buffer, returns action.
6. Userspace reads maps/events and aggregates into metrics, logs, or traces.

## Internal Mechanics
### 1) eBPF architecture
- eBPF is an in-kernel VM with a fixed register ISA: 11 x 64-bit registers (`r0-r10`), where `r10` is frame pointer.
- Stack is bounded (commonly 512 bytes per program instance), which forces compact data handling.
- Verifier safety model:
  - Pre-Linux 5.3: loops were rejected.
  - Linux 5.3+: bounded loops are accepted if verifier can prove finite execution.
  - Verifier rejects illegal memory access, unchecked pointer arithmetic, and unsafe helper usage.
- Modern kernels allow programs up to roughly `1M` verified instructions, far above the old `4096`-instruction limit. If you still hit verifier complexity limits, the usual problem is control-flow or pointer-proof shape, not lack of expressiveness.
- JIT compiler translates eBPF bytecode to native machine code per architecture for lower runtime overhead.
- Maps provide shared state between kernel and userspace and across program invocations.

Common map types and where they fit:

| Map type | Typical use |
|---|---|
| `hash` / `LRU_hash` | Keyed counters, per-flow state, bounded cardinality with eviction |
| `array` | Fixed-index counters/lookup tables |
| `ringbuf` | Low-overhead event streaming to userspace |
| `perf_event_array` | Per-CPU event output (legacy/common) |
| `stack_trace` | Capturing stack IDs for profile aggregation |
| `cgroup_array` | Policy lookup by cgroup |
| `sockmap` | Socket redirection and policy in networking paths |

Map sizing intuition:

- many production-safe telemetry maps stay well below `256 MB`
- very large maps are possible, but cardinality explosions make the probe become the incident

Common helpers to know:

- `bpf_map_lookup_elem`
- `bpf_get_current_pid_tgid`
- `bpf_ktime_get_ns`
- `bpf_perf_event_output`
- `bpf_probe_read_kernel`
- `bpf_trace_printk` (debug only; not production telemetry path)

BTF and CO-RE:

- BTF (BPF Type Format) exposes kernel type metadata.
- CO-RE (Compile Once, Run Everywhere) uses BTF relocations so one probe binary can run across kernel versions without hard-coded structure offsets.

### 2) eBPF program types
- Tracing: `kprobe`, `kretprobe`, `uprobe`, `uretprobe`, `tracepoint`, raw tracepoint, perf-event programs.
- Networking: XDP, TC classifier/action, socket filter, `sockops`, `sk_msg`.
- Security: `bpf_lsm` (LSM hooks), seccomp-BPF filters in syscall path.
- Cgroup: `cgroup_skb`, `cgroup_sock`, related attach families for policy/accounting.

### 3) Tracing attachment points
- `kprobe`: dynamic instrumentation at kernel symbol entry/exit; flexible but less ABI-stable.
- `tracepoint`: static instrumentation with stable event schema; preferred when available.
- USDT: user-space static tracepoints compiled into apps/runtimes.
- `uprobe`/`uretprobe`: dynamic instrumentation of user-space functions/binaries.
- `perf_event`: PMU counters, software events, and tracepoints via perf subsystem.

Overhead intuition:

- simple kprobe/tracepoint counters are often in the low hundreds of nanoseconds per hit
- uprobes are usually costlier because they trap from userspace, often low microseconds per hit

Rule of thumb:

- Prefer tracepoints over kprobes for long-lived production tooling.
- Use kprobes when no tracepoint exists and symbol stability risk is acceptable.
- Use `perf` first for broad low-overhead sampling, `bpftrace` for targeted event-driven hypotheses, and BCC/libbpf when the question is recurring enough to deserve a maintained tool.

### 4) bpftrace
Syntax model:

```bash
bpftrace -e 'probe /filter/ { action }'
```

Useful built-ins: `pid`, `tid`, `uid`, `comm`, `cpu`, `nsecs`, `arg0..argN`, `retval`, and map forms `@m`, `@m[key]`.

Essential one-liners:

```bash
# Count syscall entries by process/tracepoint
bpftrace -e 'tracepoint:syscalls:sys_enter_* { @[comm, probe] = count(); }'

# Block I/O latency histogram (usec)
bpftrace -e '
tracepoint:block:block_rq_issue { @start[args->rq] = nsecs; }
tracepoint:block:block_rq_complete /@start[args->rq]/ {
  @lat_us = hist((nsecs - @start[args->rq]) / 1000);
  delete(@start[args->rq]);
}'

# Wakeup latency by next task (usec)
bpftrace -e '
tracepoint:sched:sched_wakeup { @ts[args->pid] = nsecs; }
tracepoint:sched:sched_switch /@ts[args->next_pid]/ {
  @wakeup_us[args->next_comm] = hist((nsecs - @ts[args->next_pid]) / 1000);
  delete(@ts[args->next_pid]);
}'

# File opens by process
bpftrace -e 'tracepoint:syscalls:sys_enter_openat { printf("%s %s\n", comm, str(args->filename)); }'

# TCP state transitions (new state = ESTABLISHED)
bpftrace -e 'tracepoint:tcp:tcp_set_state /args->newstate == 1/ { printf("%s %d->%d\n", comm, args->sport, args->dport); }'

# OOM kill events
bpftrace -e 'kprobe:oom_kill_process { printf("OOM kill trigger by %s (pid=%d)\n", comm, pid); }'
```

For repeatable operations, use `.bt` scripts with `BEGIN`, `END`, and `interval:s:N` blocks, and export histograms for dashboards.

### 5) perf tool
`perf stat` (resource characterization):

```bash
perf stat -e cycles,instructions,cache-misses,cache-references,branch-misses ./program
```

Key interpretation:

- IPC (`instructions/cycles`) low + high cache misses often indicates memory stall.
- High branch misses often correlates with branch-heavy or poorly predictable code paths.

Sampling-rate anchor:

- a few-kHz-class sample rate is a common starting point for `perf record`; `4000 Hz` is a useful baseline to remember when trading overhead for fidelity

`perf record` and `perf report` (hot-path localization):

```bash
perf record -F 99 -g -p <pid> -- sleep 30
perf report
```

Other subcommands for incidents:

- `perf top`: live per-function CPU consumers.
- `perf trace`: syscall tracing with lower perturbation than `strace`.
- `perf sched`: wakeup/scheduling latency and migration analysis.
- `perf mem`: memory-access profiling (PEBS support dependent).
- `perf lock`: lock contention and hold analysis.

Call graph modes:

- `--call-graph fp` (fast, needs frame pointers)
- `--call-graph dwarf` (better unwind coverage, more overhead)
- `--call-graph lbr` (Intel LBR-based branch history)

### 6) Flamegraphs
What flamegraphs show:

- Width = aggregated time proportion.
- X-axis is not time; it is aggregated stack space.
- Wide plateau = dominant cost center.
- Tall stack = deep call chain.

CPU flamegraph workflow:

```bash
perf record -F 99 -g -p <pid> -- sleep 30
perf script > out.perf
stackcollapse-perf.pl out.perf > out.folded
flamegraph.pl out.folded > cpu.svg
```

Off-CPU flamegraphs are often more useful for latency incidents because they expose blocking sites (I/O wait, futex wait, sleeps) instead of only on-CPU hotspots.

Shortcut:

```bash
perf script | perf-flamegraph.py > cpu.svg
```

### 7) ftrace
ftrace is kernel-native tracing under `/sys/kernel/debug/tracing/`.

Capabilities:

- `function` tracer: every kernel function call (very heavy).
- `function_graph` tracer: call graph plus timing.
- Event tracing: selected tracepoints with lower overhead.

Common workflow:

```bash
trace-cmd record -e sched_switch -e sched_wakeup -e irq_handler_entry -e irq_handler_exit
trace-cmd report
```

Use ftrace when you need strict kernel sequencing/timing and eBPF probe tooling is unavailable or verifier limits block your approach.

### 8) XDP (eXpress Data Path)
- XDP runs eBPF in NIC driver receive path before SKB allocation.
- Actions:
  - `XDP_PASS`: continue normal stack processing.
  - `XDP_DROP`: drop immediately.
  - `XDP_TX`: transmit back out same interface.
  - `XDP_REDIRECT`: redirect to another interface/CPU/socket map.
  - `XDP_ABORTED`: error path.
- Modes:
  - Native (driver) mode: highest performance.
  - Generic mode: works broadly, slower.
  - Offload mode: SmartNIC offload where supported.

Operationally, XDP is used for line-rate filtering, DDoS mitigation, and in-kernel load balancing. Tens of millions of packets per second are realistic on tuned commodity systems with compatible NICs.

### 9) Production workflow pattern
1. Symptom: high CPU / high p99 / packet loss / queue growth.
2. `perf stat`: classify compute vs memory vs branch behavior.
3. `perf record` + flamegraph: isolate hot path.
4. `bpftrace` targeted script: measure latency distribution or drop reason.
5. Correlate with app-level dimensions (endpoint, tenant, model, shard, cgroup).
6. Validate after fix with same probes and SLO windows.

### 10) Security and access control
- Loading/attaching eBPF typically requires privilege.
- Linux 5.8 introduced `CAP_BPF` and `CAP_PERFMON` to reduce dependence on broad `CAP_SYS_ADMIN` on modern kernels.
- On older kernels and some attach paths, `CAP_SYS_ADMIN` is still required.
- `kernel.unprivileged_bpf_disabled` controls unprivileged BPF access (`/proc/sys/kernel/unprivileged_bpf_disabled`).
- Verifier is the primary safety boundary, but capability boundaries and cgroup/container isolation still determine blast radius.

## Operational Relevance
Why this matters in AI/HPC/quant/distributed platforms:

- AI/GPU clusters: isolate whether stalls are in storage/network ingress, scheduler wakeups, or user-space runtime dispatch.
- HPC/quant latency workloads: quantify tail latency from kernel scheduling, IRQ noise, and lock contention before changing CPU pinning strategy.
- Large distributed systems: debug noisy-neighbor effects by cgroup, identify syscall or TCP bottlenecks per service class, and validate mitigation quickly.

Without this toolchain, teams often guess based on top-level metrics and ship tuning changes that move load rather than fix root cause.

## Debugging / Failure Scenarios
### 1) CPU spike on one service shard
Goal: prove hot code path and determine if issue is compute, cache, or syscall overhead.

```bash
# 1) Characterize
perf stat -p <pid> -e cycles,instructions,cache-misses,branch-misses -- sleep 15

# 2) Capture hot stacks
perf record -F 99 -g -p <pid> -- sleep 30
perf report

# 3) Optional flamegraph
perf script > out.perf
stackcollapse-perf.pl out.perf > out.folded
flamegraph.pl out.folded > cpu.svg
```

If userspace stacks are shallow but kernel paths dominate, move to targeted eBPF probes around scheduler, futex, TCP, or block paths.

### 2) Tail latency regression with low average CPU
Goal: determine if time is spent off-CPU (locks, I/O wait, scheduler delay).

```bash
# Wakeup latency distribution
bpftrace -e '
tracepoint:sched:sched_wakeup { @ts[args->pid] = nsecs; }
tracepoint:sched:sched_switch /@ts[args->next_pid]/ {
  @wakeup_us = hist((nsecs - @ts[args->next_pid]) / 1000);
  delete(@ts[args->next_pid]);
}'

# Syscall latency summary
perf trace -p <pid> --duration 20
```

If wakeup latency is high, investigate runqueue pressure, CPU affinity, IRQ placement, and cgroup CPU limits.

### 3) Verifier rejects or symbols do not resolve
Goal: decide whether the problem is probe design, symbol stability, or host metadata.

```bash
bpftrace -l 'kprobe:*tcp*'
perf stat -e cycles,instructions,cache-misses -p <pid> -- sleep 10
perf record -g -F 99 -p <pid> -- sleep 20
```

Likely causes:

- verifier cannot prove loop or pointer safety
- probe target changed across kernels
- missing BTF or debuginfo on the host

### 4) Packet drops under high ingress
Goal: locate drop point and confirm if mitigation can move to XDP.

```bash
# Check TCP state transitions and churn
bpftrace -e 'tracepoint:tcp:tcp_set_state { @[args->newstate] = count(); }'

# Quick network path counters
perf stat -a -e cycles,instructions,cache-misses -- sleep 10
```

Then evaluate XDP `DROP` or `REDIRECT` policy for early-path filtering/load distribution if the bottleneck is in later stack stages.

### 5) OOM kills in mixed workloads
Goal: identify kill trigger context and correlate with memory pressure timelines.

```bash
# OOM events
bpftrace -e 'kprobe:oom_kill_process { printf("oom by %s pid=%d\n", comm, pid); }'

# Combine with system metrics and cgroup memory telemetry
```

Use this with cgroup memory pressure metrics to distinguish true exhaustion from bursty allocator behavior.

## Observability
Production signals to keep continuously available:

1. `perf stat`-like counters from node exporters or agent sampling: cycles, instructions, IPC, cache misses, branch misses.
2. Scheduler and runqueue telemetry: context switches, wakeup latency percentiles, migration rates.
3. eBPF-derived distributions (histograms, not only averages): syscall latency, block I/O latency, TCP RTT/retransmits, lock hold/wait times.
4. Packet path telemetry when using XDP/TC: drop/pass/redirect counts by reason and tenant.
5. Probe health metrics: dropped events, ring buffer fill ratio, verifier/load failures, attach errors.

Operational guardrails:

- Keep always-on probes minimal and cardinality-controlled.
- Use per-incident short-lived deep probes.
- Version-control probe scripts and treat them as runbooks.

## References
- Linux kernel BPF docs: https://docs.kernel.org/bpf/index.html
- Linux kernel BPF verifier docs: https://docs.kernel.org/bpf/verifier.html
- Linux kernel BTF/CO-RE docs: https://docs.kernel.org/bpf/btf.html
- `bpf(2)` man page: https://man7.org/linux/man-pages/man2/bpf.2.html
- bpftrace docs: https://bpftrace.org/docs
- bpftrace reference guide: https://github.com/bpftrace/bpftrace/blob/master/docs/reference_guide.md
- Cilium BPF and XDP reference guide: https://docs.cilium.io/en/stable/reference-guides/bpf/#bpf-and-xdp-reference-guide
- Brendan Gregg, BPF Performance Tools book: https://www.brendangregg.com/bpf-performance-tools-book.html
- Brendan Gregg blog: https://www.brendangregg.com/blog/
- Brendan Gregg talks (YouTube search): https://www.youtube.com/results?search_query=Brendan+Gregg+BPF
- perf wiki: https://perf.wiki.kernel.org/index.php/Main_Page
- `perf` man page index: https://man7.org/linux/man-pages/man1/perf.1.html
- LWN, BPF for tracing: https://lwn.net/Articles/740157/
- LWN, a BPF map overview: https://lwn.net/Articles/742082/
- Netflix Tech Blog eBPF posts: https://netflixtechblog.com/tagged/ebpf

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from eBPF and perf on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where eBPF and perf is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where eBPF and perf is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
