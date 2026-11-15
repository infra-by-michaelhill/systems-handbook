---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - distributed-systems/foundations.md
  - networking/foundations.md
---

# Service Architecture Foundations

## Key Questions
1. Where does a service boundary reduce blast radius, and where does it only add latency and operational complexity?
2. How do you model the critical path of a request before chasing p99 regressions?
3. Which dependencies are hard requirements, and which can degrade gracefully?
4. How do sync RPC, async queueing, caching, and batch work change failure behavior?
5. Why do apparently healthy services still cause outages through retries, queue growth, or stale config?
6. What makes one service easy to operate at 3 a.m. while another is impossible to reason about?
7. How should state ownership be assigned so failures are isolated instead of smeared across teams?
8. Which signals prove a service is overloaded versus blocked on a downstream dependency?

## Mental Model
A service is not just a binary behind a port. It is a control loop that accepts work, spends a finite resource budget, depends on other control loops, and must fail in a way operators can reason about. Good service architecture is mostly about making those budgets and boundaries explicit: who owns state, where time is spent, what happens when a dependency slows down, and how the system chooses to degrade before it collapses.

## Control Flow / Architecture
Typical request path:

1. Client sends work with an implicit or explicit deadline.
2. Front door admits, authenticates, and classifies the request.
3. Service performs local work and may call downstream services or caches.
4. State is read or written through a primary store, queue, or shard owner.
5. Response returns, metrics are emitted, and asynchronous side effects continue if needed.

Architecture questions that matter operationally:

- **Admission**: what gets in, what gets queued, and what is rejected?
- **Coordination**: which call path is synchronous and which is deferred?
- **Ownership**: which service is authoritative for each piece of state?
- **Fallback**: what happens when a dependency is slow, stale, or unavailable?
- **Isolation**: can one tenant, shard, or dependency consume all shared capacity?

Useful decomposition:

- **Control plane**: service discovery, config, rollout, auth policy, shard maps.
- **Data plane**: request handling, queue consumption, cache lookups, state reads/writes.
- **Background plane**: compaction, refresh, repair, reconciliation, precompute jobs.

Confusing these planes is a common root cause of incidents. A data-plane request path that blocks on control-plane churn will look like random latency until you inspect the dependency graph carefully.

## Internal Mechanics
### Service boundary selection
- Good boundary:
  - clear state ownership
  - independent scaling profile
  - distinct failure domain
  - coherent API contract
- Bad boundary:
  - extra hop with no isolation gain
  - tightly coupled release cadence
  - shared datastore semantics hidden behind multiple thin wrappers

### Request critical path
Every request has:
- local compute time
- network transit time
- queueing time
- downstream wait time
- persistence or replication delay

If you cannot draw that path, you will misdiagnose latency. A service with low CPU can still be overloaded because all latency is in thread pools, connection pools, or downstream waits.

### Dependency classes
- **Hard dependency**: request cannot succeed without it.
- **Soft dependency**: request quality degrades but core function survives.
- **Deferred dependency**: request can finish and reconcile later.

The more hard dependencies you add to the critical path, the more your achievable availability and latency are bounded by the weakest one.

### State ownership
Operationally stable systems usually have one of these patterns:
- single writer with replicated readers
- shard owner per key range or hash bucket
- log as source of truth with materialized views
- durable queue with idempotent workers

Unstable systems often hide ownership:
- multiple services writing the same rows
- cache and database treated as peer sources of truth
- background jobs mutating state without fencing or version checks

### Degradation modes
Healthy service behavior under stress is rarely binary:
- serve stale data
- shed optional features
- reduce concurrency
- reject low-priority work
- queue bounded amounts of backlog

If the only failure mode is "keep accepting work until everything times out," the architecture is not production-ready.

## Operational Relevance
- Architecture choices determine whether incidents stay local or become cross-stack outages.
- Explicit state ownership reduces duplicate writes, bad failovers, and reconciliation pain.
- Queueing, caching, and overload controls are not performance polish; they are survival mechanisms.
- Service boundaries influence on-call quality more than code elegance does.
- A simple diagram of critical path, fallback path, and state ownership is often the fastest incident accelerator a team can produce.

## Debugging / Failure Scenarios
### Scenario: low CPU, high latency, rising errors
- Likely branch: blocked on downstream or queueing, not local compute saturation.
- Check:
  - thread pool queue depth
  - connection pool wait
  - downstream timeout distribution
  - request deadline exceeded counts

### Scenario: a "stateless" service causes data corruption
- Usually means hidden state:
  - local caches acting as authorities
  - duplicate background workers
  - retries without idempotency
  - multiple writers to the same records

### Scenario: one bad tenant hurts everyone
- Indicates missing isolation:
  - shared connection pools
  - no concurrency partitioning
  - global rate limits instead of per-tenant or per-priority limits

### Scenario: rollout causes widespread p99 increase with no code hot path change
- Common causes:
  - config churn in service discovery
  - connection warmup behavior
  - cache cold start
  - request fan-out increase

## Observability
Track service architecture at the boundary level, not only at the process level:

- request rate, errors, duration by route and dependency
- queue depth and queue wait time
- thread pool and connection pool saturation
- cache hit rate and stale-serve rate
- retry count, timeout count, deadline-exceeded count
- per-tenant or per-priority admission and rejection metrics
- dependency graph traces with span self-time versus child-time

Questions metrics should answer quickly:
- Is work waiting before execution, during execution, or after execution?
- Is failure local, downstream, or control-plane induced?
- Are we serving less work, slower work, or redundant work?

## References
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- [sre/production-readiness.md](../sre/production-readiness.md)
- [observability/distributed-tracing.md](../observability/distributed-tracing.md)
- [networking/load-balancing.md](../networking/load-balancing.md)
- [data-systems/operational-patterns.md](../data-systems/operational-patterns.md)

## Labs
- Hands-on lab: [deadline-budget-lab.md](labs/deadline-budget-lab.md)
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Design prompt: draw one production service you own with hard dependencies, soft dependencies, and explicit degradation behavior for each.
