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

# cgroup v2 context

## Scenario
OOM kill events observed (`dmesg`, Kubernetes events, service restarts) or process memory (RSS) grows unexpectedly and threatens availability.

## Fast Triage
- First 5 minutes:
  - Identify killed process and OOM type (global vs cgroup/container).
  - Stop blind restarts; preserve evidence.
- First 15 minutes:
  - Establish memory accounting (RSS/PSS/USS, cgroup stats).
  - Determine leak vs plateau vs cache growth.
- First hour:
  - Confirm root cause class (app leak, fragmentation, cache/slab, limit misconfig).
  - Apply mitigation (limit change, rollout, cache cap, node drain).

## Decision Tree
1. cgroup/container memory limit too low for current workload.
2. Application leak or allocation runaway.
3. Intentional cache growth or mmap footprint mistaken for leak.
4. Fragmentation inflating RSS above live data.
5. Kernel memory/slab growth causing pressure.

## High-Signal Commands
1. Identify OOM event and victim.

```bash
dmesg -T | grep -i -E 'oom|killed process'
journalctl -k --since '-2h' | grep -i oom
```

If no kernel OOM entry, suspect orchestrator restart or app crash not OOM.

2. Determine OOM type.

```bash
# cgroup v2 context
cat /sys/fs/cgroup/<group>/memory.events
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.max
```

Interpretation:
- `oom_kill` increment in cgroup -> cgroup limit OOM.
- Global OOM lines in dmesg with many victims -> node-wide memory exhaustion.

3. For Kubernetes workloads, confirm pod/container reason.

```bash
kubectl describe pod <pod> -n <ns>
kubectl get events -n <ns> --sort-by=.lastTimestamp | tail -n 50
```

Exit code hints:
- 137 often indicates SIGKILL/OOM kill context.

Victim-selection note:
- `oom_score_adj` ranges from `-1000` (protect strongly) to `+1000` (kill first). If the "wrong" process keeps dying, check scoring before assuming the largest process is the root cause.

4. Capture accurate process memory accounting.

```bash
cat /proc/<pid>/smaps_rollup
pmap -x <pid> | tail -n 1
```

Use PSS/USS where possible.
- RSS counts all resident shared pages in full and often overstates unique ownership.
- PSS apportions shared pages across processes and is usually the best "fair share" view.
- USS is the private resident set that would actually disappear if the process exited.

5. Determine leak vs plateau.

```bash
# sample over time
while true; do date; cat /proc/<pid>/status | egrep 'VmRSS|VmSize'; sleep 30; done
```

If monotonic unbounded growth -> leak candidate.
If step then stable plateau -> cache/load/profile change likely.

6. Inspect heap/profile by runtime.

```bash
# Go
go tool pprof http://<host>:<port>/debug/pprof/heap

# JVM
jmap -heap <pid>
jcmd <pid> GC.heap_info

# glibc allocator snapshot
# call malloc_info() from debug endpoint or gdb if available
```

If specific allocation site dominates and grows monotonically, leak confirmed.

7. Check mmap and anonymous mappings.

```bash
cat /proc/<pid>/maps | awk '{print $1, $6}' | head -n 50
cat /proc/<pid>/smaps | grep -E 'AnonHugePages|FilePmdMapped|Private_Dirty' | head
```

Large anonymous mappings may indicate allocator arenas, JIT heaps, or cache regions.

8. Check cgroup memory composition.

```bash
cat /sys/fs/cgroup/<group>/memory.stat
```

Look at `anon`, `file`, `slab`, `kernel_stack`, `sock`.
If page cache (`file`) dominates, workload/cache policy may be issue, not leak.

9. Check kernel slab growth.

```bash
slabtop -o
cat /proc/slabinfo | head -n 30
```

If slab objects grow abnormally (dcache/inode/skbuff), investigate kernel/user behavior causing pressure.

10. Mitigation decision.
- Limit too low: temporary raise + right-size requests/limits.
- Leak: rollback or restart with traffic reduction and fix allocation path.
- Cache pressure: cap cache and adjust eviction policy.
- Slab/kernel issue: reduce offending workload pattern, kernel/driver remediation.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| App memory leak | Monotonic heap growth from specific allocation paths | Roll back/fix code, restart safely | Heap profiling in CI/load tests |
| Cgroup limit too low | `memory.events` shows OOM at steady live set | Increase limit/request, tune workload | Capacity sizing by p95/p99 memory |
| Fragmentation | High RSS, lower live heap, allocator stats show retained free chunks | Switch allocator/pool patterns, periodic recycle | Allocation pattern redesign and allocator tuning |
| Page cache pressure | `memory.stat file` dominates, workload heavy buffered I/O | Tune cache/writeback, use O_DIRECT where appropriate | I/O pattern review and cache budgets |
| Kernel slab growth | slabtop shows runaway slab classes | Fix trigger workload, kernel/driver update | Slab monitoring and regression alerts |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Repeated OOM kills continue after one mitigation cycle.
- Kernel slab or kernel bug suspected.
- Data corruption or persistent node instability observed.

Escalate to:
- Service owner for leak fixes.
- Platform/SRE for cgroup policy and node pressure.
- Kernel/hardware specialists for slab/kernel anomaly.

Bring:
- OOM logs with timestamps.
- `smaps_rollup`, `memory.stat`, slab snapshots.
- Heap profile evidence.
- What branch is confirmed/rejected.

## Debrief
- Was OOM type correctly identified early?
- Were requests/limits aligned with real usage?
- Did instrumentation expose heap growth source quickly?
- Were restarts masking evidence?
- Which memory alerts should fire earlier (growth slope, headroom)?
- What permanent guardrail prevents recurrence?

## References
- [linux/memory-management.md](../linux/memory-management.md)
- [linux/namespaces-cgroups.md](../linux/namespaces-cgroups.md)
- [hardware/memory-architecture.md](../hardware/memory-architecture.md)
- [orchestration/kubernetes-reliability.md](../orchestration/kubernetes-reliability.md)
