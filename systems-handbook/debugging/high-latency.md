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

# Compare p99 with raw histogram buckets and request volume

## Scenario
p99 latency is above SLO for a sustained window (not a single transient spike), and users report slowness.

Useful calibration:
- A p99/p50 ratio under ~2x usually means a fairly uniform slow path.
- A p99/p50 ratio around `2-5x` usually means an occasional slow branch, queue, or dependency hiccup.
- A p99/p50 ratio above ~10x usually means bimodality or real queueing, not "slightly slow code."
- Local lock/scheduler delays usually live in the microsecond-to-low-millisecond range; dependency, storage, and network regressions more often show up in the multi-millisecond-to-second range.

## Fast Triage
- First 5 minutes:
  - Confirm metric is trustworthy (no scrape gaps, no query bug).
  - Scope blast radius (endpoint, region, instance class).
- First 15 minutes:
  - Decompose latency (service-internal vs downstream vs network wait).
  - Check saturation (CPU, memory, I/O, network) and queue depth.
- First hour:
  - Confirm root cause class and apply mitigation (rollback, dependency failover, pool tuning, load shed).
  - Capture before/after evidence for postmortem.

## Decision Tree
1. Metric artifact (false positive).
2. Single endpoint or tenant path regression.
3. Local saturation (CPU, GC, lock contention, I/O wait, network buffer pressure).
4. Queueing bottleneck (thread pool, connection pool, accept backlog).
5. Downstream dependency slowdown.
6. Runtime/platform issue (node degradation, noisy neighbor).

Pattern clues:
- Tail spikes on a fixed cadence (`~30-60s`, `5m`, cron-like windows) usually point to GC, compaction, checkpoints, or periodic maintenance rather than random user traffic.
- Latency that rises mainly with connection rate or handshake rate, even before business QPS rises much, usually points to accept backlog, TLS/session setup, or connection-pool churn.

## High-Signal Commands
1. Verify latency signal correctness.

```promql
# Compare p99 with raw histogram buckets and request volume
sum(rate(http_request_duration_seconds_count{service="<svc>"}[5m]))
histogram_quantile(0.99, sum by (le, route) (rate(http_request_duration_seconds_bucket{service="<svc>"}[5m])))
```

If request count is near zero or bucket data missing, latency quantile is unreliable. Fix telemetry first.

2. Scope by route/instance/region.

```promql
histogram_quantile(0.99, sum by (le, route) (rate(http_request_duration_seconds_bucket{service="<svc>"}[5m])))
histogram_quantile(0.99, sum by (le, instance) (rate(http_request_duration_seconds_bucket{service="<svc>"}[5m])))
histogram_quantile(0.99, sum by (le, region) (rate(http_request_duration_seconds_bucket{service="<svc>"}[5m])))
```

If isolated to one route/instance/region, narrow investigation there.

3. Decompose latency with traces.

- Query top slow traces by route and inspect span waterfall.
- If parent span mostly waiting on one child span, bottleneck is downstream.
- If parent span has long self-time, bottleneck is local compute/lock/GC.

4. Check local CPU and run queue on affected instance.

```bash
vmstat 1 5
pidstat -u -p <pid> 1 5
perf top -p <pid>
```

If run queue high and hot function visible, CPU-bound path. If CPU low with high latency, look at waits/queues.

5. Check memory pressure and swap/GC correlation.

```bash
free -h
vmstat 1 5
# JVM example
jstat -gcutil <pid> 1s 10
```

If swap activity or GC pause spikes align with latency, memory/runtime path is likely.

6. Check I/O and network wait.

```bash
iostat -xz 1 5
ss -tin '( sport = :<port> )' | head -n 40
ip -s link
```

Interpretation:
- High disk `await` and iowait => storage path.
- High retransmits/send-q growth/RX drops => network path.

7. Check queueing bottlenecks.

```bash
ss -lnt sport = :<port>
# app metrics: thread pool queue depth, active threads, connection pool wait
```

If accept queue full or app worker queue rising, queueing is causing tail latency.

8. Check lock contention.

```bash
perf lock record -p <pid> -- sleep 10
perf lock report
perf sched record -p <pid> -- sleep 10
perf sched latency
```

If lock hold/wait dominates, investigate contended critical sections.

9. Validate downstream dependency latency.

- Compare this service outbound dependency span latency to dependency's own ingress metrics.
- If dependency metrics normal but client spans slow, suspect network path or connection pool behavior.

10. Decide mitigation based on branch.
- Local saturation: scale out or shed load.
- Queue exhaustion: increase pool/backlog cautiously and fix root contention.
- Downstream issue: failover, timeout/circuit breaker, partial feature disable.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Downstream degradation | Trace child span dominates; dependency latency elevated | Failover/rollback dependency, tighten timeout | Dependency SLOs and circuit breakers |
| Thread/connection pool exhaustion | Queue depth rising, wait time high, low CPU headroom | Increase capacity, tune pool, reduce concurrency hotspots | Capacity testing and queue alerts |
| GC/runtime pauses | GC pause timeline aligned with p99 spikes | Tune heap/allocation patterns, GC settings | Allocation profiling and GC SLOs |
| Lock contention | `perf lock` shows hot lock wait | Refactor lock scope/shard state | Contention profiling in perf tests |
| Network retransmits | `ss -tin` retransmits, interface drops | Fix path/MTU/buffer tuning | Network error SLO and host tuning baselines |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- p99 exceeds SLO with user impact for >15 minutes and root branch unresolved.
- Multiple dependencies implicated with conflicting evidence.
- Need cross-team actions (DB/network/platform) to mitigate.

Escalate to:
- Dependency owner if trace points downstream.
- Platform team if node/network saturation likely.
- Runtime specialist for GC/lock path issues.

Bring:
- Route/instance/region scope data.
- Trace decomposition screenshots.
- USE metrics and queue metrics.
- What branches are already ruled out.

## Debrief
- Was p99 metric calculation correct and robust?
- Did traces include enough span detail to localize quickly?
- Which queue or resource saturation alert should have fired earlier?
- Were timeout/retry settings amplifying latency?
- Did mitigation reduce user impact before root cause fix?
- Which playbook step was missing or out of order?

## References
- [linux/debugging.md](../linux/debugging.md)
- [linux/scheduler.md](../linux/scheduler.md)
- [linux/synchronization.md](../linux/synchronization.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- [observability/distributed-tracing.md](../observability/distributed-tracing.md)
