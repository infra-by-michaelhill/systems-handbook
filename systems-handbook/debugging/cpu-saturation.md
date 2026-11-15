---
type: playbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - linux/foundations.md
  - observability/foundations.md
---

# syscall-heavy workload check

## Scenario
CPU usage remains >90% with throughput plateau, rising latency jitter, or low IPC despite high utilization.

Useful calibration:
- Sustained CPU above ~85% on a latency-sensitive tier usually means little burst headroom remains.
- Runnable tasks persistently above core count means real queueing; above roughly `2x` core count usually means users will feel it.
- One core pinned near 100% with near-zero useful throughput often points to spin or busy-wait behavior, not healthy saturation.

## Fast Triage
- First 5 minutes:
  - Verify this is saturation, not harmless high utilization.
  - Identify hottest process(es) and impacted cores.
- First 15 minutes:
  - Profile hot functions and measure IPC/cache behavior.
  - Check scheduler queueing and cgroup throttling.
- First hour:
  - Confirm root cause class (algorithm, lock, memory bound, IRQ, throttle).
  - Apply mitigation (traffic shed, scale, config rollback, affinity/limit fix).

## Decision Tree
1. True CPU saturation from workload growth.
2. Lock contention causing busy wait and low useful work.
3. Memory-bound execution (low IPC, high LLC miss).
4. cgroup CPU throttling capping effective CPU.
5. Kernel/interrupt overhead (sys%/IRQ storm).
6. Scheduler imbalance/NUMA migration overhead.

## High-Signal Commands
1. Distinguish utilization from saturation.

```bash
vmstat 1 5
sar -q 1 5
```

If run queue (`r`) persistently exceeds available cores, saturation likely. High utilization with low run queue may be healthy. If load average is far above CPU count while actual CPU usage stays modest, suspect blocked tasks or scheduler pathologies rather than "not enough CPU."

2. Identify top CPU consumers.

```bash
top -H -p <pid>
pidstat -u -p ALL 1 5
```

If one process/thread dominates, scope to that path.

3. Capture CPU hotspot profile.

```bash
perf record -g -p <pid> -- sleep 30
perf report
```

If single function dominates, investigate algorithm/data path first.
If profiles show spin, atomic, futex-adjacent, or scheduler functions dominating while useful throughput is flat, suspect contention or busy-wait.

4. Check IPC and cache misses.

```bash
perf stat -p <pid> -e cycles,instructions,cache-misses,LLC-load-misses,context-switches -- sleep 20
```

Interpretation:
- IPC < 1 with high miss rate -> memory-bound.
- IPC high but CPU maxed -> compute-bound.

5. Check scheduler pressure and context switches.

```bash
cat /proc/<pid>/status | egrep 'voluntary_ctxt_switches|nonvoluntary_ctxt_switches'
perf sched record -p <pid> -- sleep 15
perf sched latency
```

High involuntary switches and long scheduling latency indicate contention/preemption pressure.

6. Check cgroup CPU throttling.

```bash
cat /sys/fs/cgroup/<group>/cpu.stat
```

If `throttled_usec` or `nr_throttled` rising quickly, CPU limit policy is bottleneck.

7. Split user vs system CPU.

```bash
mpstat -P ALL 1 5
pidstat -w -p <pid> 1 5
```

High sys% suggests syscall-heavy path, lock/futex contention, or network/storage kernel overhead.

8. Check lock contention.

```bash
perf lock record -p <pid> -- sleep 10
perf lock report
```

If lock wait dominates, optimize critical section or sharding before scaling blindly.

9. Check interrupt load and affinity.

```bash
cat /proc/interrupts
mpstat -P ALL 1 5
```

If one core handles disproportionate NIC/storage IRQs, rebalance IRQ affinity/coalescing.

10. Consider mitigation overhead effects.

```bash
# syscall-heavy workload check
perf stat -p <pid> -e syscalls:sys_enter_read,syscalls:sys_enter_write -- sleep 10
```

High syscall density may be sensitive to kernel mitigations and context-switch overhead.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Algorithmic hotspot | `perf report` dominated by one user-space function | Optimize algorithm/data structure | Continuous profile regression checks |
| Lock contention | `perf lock` wait hotspots, futex-heavy profiles | Reduce lock scope, shard state, lock-free where justified | Contention tests under peak load |
| Memory-bound execution | Low IPC + high LLC miss | Improve locality, prefetch/layout tuning | Cache-aware design reviews |
| CPU throttling | `cpu.stat` throttled counters increasing | Raise limits / tune requests | CPU limit policy aligned to workload |
| IRQ storm | High softirq/irq on limited cores | Rebalance IRQ affinity, tune NIC settings | Host tuning baselines and IRQ alerts |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Throughput/latency SLO breach persists >15 minutes without narrowing.
- Kernel/driver/IRQ anomalies suspected.
- Multi-service cascade likely from shared CPU starvation.

Escalate to:
- Service owner for hotspot/lock fixes.
- Platform team for cgroup and host scheduling policy.
- Kernel/network specialist for IRQ/syscall-heavy regressions.

Bring:
- `perf` artifacts (record/report summary).
- IPC/cache and run-queue metrics.
- cgroup throttle counters.
- Confirmed/rejected hypothesis branches.

## Debrief
- Was saturation distinguished from high utilization early?
- Which metric predicted incident earliest (run queue, IPC, throttle)?
- Was lock contention visible in standard dashboards?
- Did autoscaling trigger appropriately or hide root cause?
- What benchmark/regression test should be added?

## References
- [linux/ebpf-and-perf.md](../linux/ebpf-and-perf.md)
- [linux/scheduler.md](../linux/scheduler.md)
- [hardware/hardware-observability.md](../hardware/hardware-observability.md)
- [systems-programming/performance-engineering.md](../systems-programming/performance-engineering.md)
