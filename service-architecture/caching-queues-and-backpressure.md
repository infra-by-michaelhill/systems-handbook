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
  - data-systems/foundations.md
---

# Caching, Queues, and Backpressure

## Key Questions
1. When should work be served from cache, queued, or rejected immediately?
2. Why do queues improve burst handling but often hide overload until recovery becomes impossible?
3. How do cache stampedes and queue drain storms share the same basic failure shape?
4. What does good backpressure look like in synchronous and asynchronous systems?
5. When is stale data preferable to more freshness?
6. How do you keep cache invalidation and queue retries from becoming uncontrolled write amplification?
7. Which signals prove backlog is healthy buffering versus accumulating failure debt?
8. How should AI or HPC control paths use queues without disconnecting operators from real latency?

## Mental Model
Caches and queues both trade immediacy for efficiency, but in different ways. A cache avoids repeated work by reusing prior results. A queue delays work so the system can smooth bursts or move work to another execution context. Backpressure is the discipline that prevents either mechanism from becoming an unbounded liability. If cache misses or queued work can grow without a control boundary, the architecture has no real overload behavior.

## Control Flow / Architecture
Common shapes:

- **Read path with cache**:
  1. request checks cache
  2. hit returns immediately
  3. miss fetches authority and optionally populates cache

- **Async work queue**:
  1. request validates and enqueues work
  2. worker consumes at bounded concurrency
  3. result is persisted or published later

- **Backpressure loop**:
  1. system measures queue depth, wait time, or consumer saturation
  2. admission is reduced, delayed, or rejected
  3. recovery opens capacity gradually instead of all at once

Architecture questions:
- what is authoritative state?
- what maximum queue age is still useful?
- when do stale reads become unacceptable?
- who is allowed to enqueue unlimited work?

## Internal Mechanics
### Cache patterns
- read-through
- write-through
- write-behind
- cache-aside
- stale-while-revalidate

Operational differences:
- cache-aside is simple but can stampede on miss
- write-behind can lose data or ordering if not fenced
- stale-while-revalidate trades freshness for latency stability

### Queue semantics
- at-most-once
- at-least-once
- effectively-once via idempotent consumers

Queues do not remove work. They move where work waits. That means you still need:
- bounded backlog
- retry budget
- poison-message handling
- consumer concurrency control

### Backpressure forms
- bounded queue length
- bounded queue age
- semaphore or concurrency limit
- producer-side pacing
- credit-based flow control
- per-tenant quotas

Useful rule: if a queue can grow faster than it can ever drain, it is not buffering; it is preserving an outage for later.

### Stampede and drain storms
Two similar failure loops:
- cache entry expires for many clients at once, all hit authority
- worker fleet recovers and drains backlog too aggressively, all hit authority

Mitigations:
- jittered TTL
- single-flight or request coalescing
- staggered consumer recovery
- token-bucket drain rate

### AI and HPC examples
- model metadata or checkpoint lookup caches can protect object stores, but stale manifests must have explicit bounds
- batch controllers often enqueue more recovery work during failures; without backpressure they can turn partial node loss into scheduler collapse

## Operational Relevance
- Caches change latency shape and dependency sensitivity; they do not remove the need for authority-path correctness.
- Queue age is often a better operational signal than queue depth because it tracks usefulness, not only volume.
- Backpressure is required at service, worker, and dependency boundaries.
- Many "random" production slowdowns are actually cache or queue control loops oscillating after a miss burst or recovery event.

## Debugging / Failure Scenarios
### Scenario: cache hit rate high, users still complain about staleness
- Cache policy may optimize hit rate while violating freshness budget.
- Check:
  - stale-serve rate
  - age distribution of returned data
  - invalidation lag

### Scenario: queue depth stable but latency worsening
- Backlog may be old and workers may be processing useless work.
- Inspect:
  - oldest message age
  - retry count per message
  - consumer success rate

### Scenario: downstream falls over right after workers recover
- Queue drain storm.
- Validate:
  - worker concurrency ramp
  - backlog size at recovery
  - per-dependency rate limiting during catch-up

## Observability
- cache hit/miss rate
- stale-serve rate and object age
- queue depth and oldest-message age
- enqueue rate, dequeue rate, completion rate
- retry count and dead-letter count
- consumer concurrency
- admission rejects due to queue or concurrency limits
- authority-path latency during cache miss bursts

High-signal views:
- queue age vs consumer throughput
- cache misses vs origin saturation
- backlog recovery slope after incident mitigation

## References
- [service-architecture/foundations.md](foundations.md)
- [data-systems/redis.md](../data-systems/redis.md)
- [data-systems/kafka.md](../data-systems/kafka.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- [observability/metrics.md](../observability/metrics.md)

## Labs
- Hands-on extension: modify [deadline-budget-lab.md](labs/deadline-budget-lab.md) so the client stops sending new work once local concurrency is exhausted instead of queueing indefinitely.
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Design prompt: write down one queue in your environment, its maximum useful age, and the exact point where you would prefer rejection over more backlog.
