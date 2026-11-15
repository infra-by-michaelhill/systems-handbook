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
  - networking/foundations.md
---

# Timeouts, Retries, and Idempotency

## Key Questions
1. How should an end-to-end deadline be split across a call chain?
2. When does a retry help, and when does it turn a brownout into an outage?
3. Which operations must be idempotent before you can safely automate failover and replay?
4. Why do services with low error rates still melt down under timeout pressure?
5. When should hedged requests be used, and what do they cost downstream?
6. How do you stop duplicate writes when clients time out but the server eventually succeeds?
7. Which retry policies belong in clients, meshes, and libraries, and which should not exist at all?
8. How do you measure retry amplification instead of only the original user request rate?

## Mental Model
Timeouts, retries, and idempotency form one control system. A timeout defines when work is no longer useful. A retry decides whether to spend more budget. Idempotency decides whether repeating the attempt is safe. If any of the three is implicit, the system will eventually duplicate work, waste capacity, or trap requests in long failure loops.

## Control Flow / Architecture
Healthy request path with bounded retries:

1. Caller receives an end-to-end deadline.
2. Caller assigns a smaller per-hop timeout and records remaining budget.
3. Callee either completes, fails fast, or returns a retryable/transient error.
4. Caller retries only if:
   - budget remains
   - operation is safe to repeat
   - retry policy has not exceeded its cap
5. Side-effecting writes use an idempotency key or version/fencing token so completion and replay converge to one result.

Bad path:

1. No explicit deadline.
2. Default client timeout is large or absent.
3. Library retries automatically.
4. Service retries downstream again.
5. Duplicate side effects occur because write identity is not stable.

## Internal Mechanics
### Deadline hierarchy
- End-to-end deadline should be owned by the caller or ingress layer.
- Per-hop budgets should be strictly smaller than the remaining end-to-end budget.
- Retries must consume from the same overall budget, not start a fresh clock.
- A simple starting rule is: downstream timeout <= remaining caller budget - local processing cost. If the user-facing budget is 5 seconds and the current service already spends about 1 second locally, the next hop does not get another 5 seconds; it gets at most about 4 seconds, usually less after network and queue margin.

If a five-hop path gives every hop a 5-second timeout, the user does not have a 5-second service. They have an unpredictable 25-second failure path.

### Retry policy
Retries are useful when:
- failures are transient
- the downstream has spare capacity
- the request is idempotent or otherwise safe to repeat

Retries are dangerous when:
- the downstream is overloaded
- timeouts are caused by queueing saturation
- every layer retries independently

Good defaults:
- small retry count, usually 1-3 total attempts
- exponential backoff
- full jitter, often randomizing over `[0, base_delay * 2^attempt]`
- retry budget per caller or service

Decision boundary: one layer should own automatic retries for a dependency path. If the client retries, the mesh and the downstream service should usually not retry the same failure class again.

### Idempotency
Safe replay requires stable identity:
- request ID or idempotency key
- compare-and-swap version
- monotonic fencing token
- job/run identifier for long-running workflows

Patterns:
- **Read**: naturally idempotent, but still costly under retries.
- **Create**: use idempotency key tied to semantic operation.
- **Update**: use expected version or conditional write.
- **Async job submission**: deduplicate by job identity, not HTTP connection.

For externally initiated writes, keep deduplication state long enough to cover realistic replay windows. A common starting range is 24-72 hours for idempotency-key retention, then shorten or extend based on client behavior and business risk.

### Hedging
Hedged requests can reduce tail latency when a small fraction of requests become stragglers. They are appropriate only when:
- downstream has headroom
- the operation is safe to duplicate
- metrics show tail benefit exceeds extra load

Without tight control, hedging becomes preemptive overload.

### Retry amplification math
If one user request crosses three layers and each layer makes up to three total attempts, one original failure path can inflate into 27 downstream attempts. Operators should measure:
- original request rate
- downstream attempt rate
- retry rate
- retry success rate
- duplicate suppression rate

## Operational Relevance
- Timeout budgets are one of the clearest predictors of whether a service degrades cleanly.
- Retry storms are often self-inflicted architecture failures, not "network weirdness."
- Idempotency is required for safe automation in queues, schedulers, and control planes.
- AI training and HPC job control paths frequently rely on replay after leader failover, controller restart, or batch scheduler interruption; weak idempotency there causes expensive duplicate work.
- Retry amplification should be part of incident review and capacity planning, not only application logic review.

## Debugging / Failure Scenarios
### Scenario: latency spikes, error rate modest, downstream CPU pinned
- Likely retries inflating load.
- A strong signature is p99 latency flattening at the configured timeout value, such as 2 seconds or 5 seconds exactly, while attempt rate climbs faster than user request rate.
- Check:
  - per-hop latency in distributed traces
  - downstream attempt rate versus ingress request rate
  - timeout counts and retry counts
  - whether multiple layers retry the same failure

### Scenario: client times out, then duplicate record appears
- Server probably completed after the client gave up, and replay was not deduplicated.
- Inspect:
  - idempotency key presence
  - write path uniqueness constraints
  - request/response logs around timeout boundary

### Scenario: mesh retries helped one service but hurt the fleet
- Retry policy is detached from application semantics.
- Validate:
  - which status codes are retried
  - whether non-idempotent methods are retried
  - whether caller-specific budgets exist

## Observability
- end-to-end deadline exceeded counts
- per-hop timeout counts
- retries attempted, retries succeeded, retries exhausted
- attempt rate versus original request rate
- idempotency hit or dedupe count
- duplicate write prevention count
- circuit breaker trip rate
- queue wait before timeout
- downstream saturation during retry bursts

High-signal dashboards:
- original QPS vs downstream attempt QPS
- p99 latency vs timeout count
- duplicate suppression rate during incidents
- retries by status code and method

## References
- [service-architecture/foundations.md](foundations.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- [sre/incident-management.md](../sre/incident-management.md)
- [observability/alerting.md](../observability/alerting.md)
- [networking/tcp-internals.md](../networking/tcp-internals.md)

## Labs
- Hands-on lab: [deadline-budget-lab.md](labs/deadline-budget-lab.md)
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Incident drill: [cascading-timeout-synthesis-drill.md](labs/cascading-timeout-synthesis-drill.md)
- Design prompt: choose one write path you depend on and specify the exact idempotency key, retry budget, and timeout hierarchy that make it safe.
