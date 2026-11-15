---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - service-architecture/foundations.md
  - sre/foundations.md
---

# Rate Limiting and Overload

## Key Questions
1. What is the difference between healthy load shaping and emergency load shedding?
2. Which limits should be per-user, per-tenant, per-priority, or global?
3. When does concurrency limiting beat request-rate limiting?
4. How do you protect a critical dependency without causing a fleet-wide retry storm?
5. Why do some services fail gracefully under overload while others pinwheel at 100% CPU and time out everything?
6. How should overload policy differ for interactive APIs, batch controllers, and long-running training orchestration?
7. What metrics distinguish useful work from overloaded work?
8. How do you reopen capacity safely after an overload event?

## Mental Model
Overload control is admission control under finite resources. Rate limiting shapes how much work may arrive over time. Concurrency limits shape how much work may be in flight at once. Load shedding decides which work to drop when the system can no longer honor latency or correctness expectations. The goal is not "accept everything." The goal is to preserve useful work and bounded recovery.

## Control Flow / Architecture
Healthy overload loop:

1. Measure saturation at the bottleneck resource.
2. Admit work according to policy:
   - token bucket or leaky bucket for rate
   - semaphore or queue cap for concurrency
   - priority or tenant fairness
3. Reject or defer excess work quickly.
4. Propagate clear retry-after or overload semantics. If clients are expected to back off, `429` or `503` should usually include a `Retry-After` value in seconds.
5. Reopen gradually once latency and queues recover.

Limit selection by workload:
- **Interactive RPC**: concurrency limit plus small bounded queue.
- **Batch submission API**: rate limit on submissions and per-tenant quotas.
- **Long-running job controller**: strict control-plane concurrency and work reconciliation caps.
- **Shared inference gateway**: per-model and per-tenant fairness, not only global QPS.

## Internal Mechanics
### Rate algorithms
- token bucket:
  - allows bursts up to bucket size
  - common for API limits
  - example: `rate=100 requests/second, burst=20` allows 20 immediate requests and then sustains about 100 per second
- leaky bucket:
  - smooths output rate
  - simpler when fixed drain rate matters
- sliding window:
  - easier to explain externally
  - coarser control at boundaries

### Concurrency limiting
Concurrency limits track active work rather than arrival rate. They are often better when service time is variable because p99 blowups are caused by too much in-flight work, not just high arrivals.

Decision boundary: use request-rate limits when work cost is relatively uniform and cheap. Use concurrency limits when request cost varies widely or when long-tail service time is what collapses the system.

Signals to tie limits to:
- queue wait
- request deadline miss rate
- thread pool saturation
- downstream connection pool wait

### Fairness
Without fairness, overload controls often protect the largest tenant or noisiest caller because they consume tokens first. Useful fairness boundaries:
- tenant
- priority
- model or shard
- human-facing versus background work

### Brownout and shed policy
Graceful overload patterns:
- drop optional work
- serve cached or stale results
- reduce precision or feature richness
- reject low-priority work before core traffic

A common starting priority order is: health checks, authentication, core reads, writes, then background work. The exact order is workload-specific, but the rule is that liveness and control traffic should not be shed after bulk jobs.

Bad overload patterns:
- unlimited queue growth
- retries on 429 or overload without jitter
- reopening all traffic immediately after recovery

### Recovery
Recovery is a separate phase from mitigation. Once a service has shed load or limited concurrency, operators should:
- confirm latency and queue recovery
- ramp limits slowly, often with AIMD-style recovery rather than full reopen
- watch downstream attempt rate, not only ingress rate

If reopening causes repeated overload, treat it as a control-loop problem. Oscillation on roughly 30-60 second intervals usually means reopen thresholds are too aggressive relative to warmup time, cache refill time, or queue drain time.

## Operational Relevance
- Overload control defines whether a high-traffic event becomes a controlled degradation or a full outage.
- Concurrency limits are especially important for services with variable service time or expensive downstream fan-out.
- AI and HPC control planes often require hard protection because the control path is low volume but highly amplified; one bad reconciliation loop can enqueue cluster-wide work quickly.
- Fairness policy is often more important than raw capacity once multiple teams share a platform.

## Debugging / Failure Scenarios
### Scenario: CPU near 100%, throughput flat, latency rising
- Classic overload without admission control.
- Check:
  - in-flight request count
  - queue wait
  - rejected versus accepted requests
  - per-tenant skew

### Scenario: service returns 429 but downstream still melts
- Clients are retrying immediately or another layer has no overload awareness.
- Inspect:
  - rate-limit hit rate by client and endpoint
  - retry-after propagation
  - mesh or SDK retry defaults
  - downstream attempt rate

### Scenario: after mitigation, service flaps between healthy and overloaded
- Recovery ramp too aggressive.
- Validate:
  - bucket refill or concurrency increase policy
  - backlog still present
  - cold caches or connection warmup after reopen

## Observability
- admitted, rejected, and shed request counts
- in-flight requests
- queue wait time
- rate-limit hit rate by client and endpoint
- per-tenant or per-priority usage
- downstream attempt rate after 429/overload responses
- latency during overload and recovery
- retry-after compliance if measurable

High-signal dashboards:
- useful throughput vs attempted throughput
- in-flight concurrency vs p99
- rejection rate by tenant and priority
- recovery ramp over time

## References
- [service-architecture/foundations.md](foundations.md)
- [service-architecture/timeouts-retries-idempotency.md](timeouts-retries-idempotency.md)
- [sre/capacity-planning.md](../sre/capacity-planning.md)
- [observability/alerting.md](../observability/alerting.md)
- [debugging/high-latency.md](../debugging/high-latency.md)

## Labs
- Hands-on extension: apply a local semaphore to [deadline-budget-lab.md](labs/deadline-budget-lab.md) and compare bounded concurrency against an unbounded thread pool.
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Design prompt: define one overload policy for your most important service that states exactly what is rejected first, what degrades second, and what must always stay admitted.
