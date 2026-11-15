---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - distributed-systems/foundations.md
---

# Distributed Failures

## Key Questions
1. A primary fails over, then duplicate records appear 30 seconds later. Was this split-brain, replay, or idempotency failure, and what do you inspect first?
2. How do you tell a crash-stop failure from a gray performance failure before triggering failover?
3. During asymmetric partition (A cannot reach B, B can reach A), why do health checks disagree and how should quorum logic behave?
4. Why can retry storms prevent a degraded service from recovering, even after the original fault is fixed?
5. Which metrics distinguish cache stampede from downstream database saturation?
6. How do fencing tokens prevent an old primary from writing after leader replacement?
7. Why do p50 and error-rate dashboards miss gray failures that are obvious in p99/p999?
8. How should timeout budgets be allocated across call chains to prevent systemic deadline collapse?
9. What mitigations actually reduce thundering herd effects in lock/cached-read heavy systems?
10. In an incident timeline with clock skew, how do you reconstruct causal order confidently?

## Mental Model
Distributed failures are usually partial and ambiguous: one node may be slow to some peers, unreachable to others, and healthy to itself. The system must make irreversible decisions (failover, reject writes, retry) under uncertainty. Most severe outages come from control-loop mistakes after the initial fault: retries, elections, failovers, and load shifts amplify damage faster than the original component failure.

## Control Flow / Architecture
Failure-handling control path in production systems:
1. Detect anomaly (timeout, heartbeat miss, latency SLO breach, error burst).
2. Classify failure mode (crash, partition, omission, performance degradation).
3. Execute policy:
   - Quorum decision / leader election.
   - Circuit-breaking or fail-fast.
   - Traffic shift and load shedding.
4. Apply safety guards:
   - Fencing token checks.
   - Lease expiry checks.
   - STONITH/fencing for ambiguous ownership.
5. Recover and reconcile:
   - State catch-up, replay, anti-entropy.
   - Duplicate suppression/idempotency checks.
6. Validate convergence before reopening traffic.

If any stage is implicit or inconsistent across components, cascading failure risk rises.

## Internal Mechanics
### Failure Taxonomy
1. **Crash-stop**:
   - Node halts permanently.
   - Easy to reason about; hardest part is availability impact.
2. **Crash-recovery**:
   - Node halts and returns with potentially stale/incomplete state.
   - Most realistic in operational systems.
3. **Omission failure**:
   - Messages dropped, delayed beyond usefulness, or not responded to.
   - Partitions are structured omission failures.
4. **Byzantine**:
   - Arbitrary/malicious behavior, including incorrect state claims.
   - Relevant in adversarial or multi-trust domains.
5. **Performance (gray) failure**:
   - Node responds inconsistently slowly/incorrectly.
   - Most dangerous operationally because binary health checks often pass.

### Network Partition Semantics
Partition definition:
- Cluster graph splits such that some node sets cannot communicate.
- Each side may still operate internally.

Symmetry:
- Symmetric: A↔B both broken.
- Asymmetric: A→B broken, B→A works (common with ACL/routing/middlebox behavior).

Duration classes:
- Short partitions: ms-scale (routing reconvergence, transient control-plane changes).
- Extended partitions: minutes/hours (link failures, misconfig, provider outage).

Consistency behavior under partition:
- CP systems (etcd/ZooKeeper): minority stalls writes (and strict reads) without quorum.
- AP systems (Cassandra/DynamoDB eventual paths): continue serving with possible divergence/staleness.

### Split-Brain
Definition:
- Multiple nodes simultaneously believe they are authoritative leader/primary and accept writes.

Root cause:
- Ambiguous reachability: each side interprets isolation as "other side failed."

Consequences:
- Divergent histories.
- Duplicate side effects.
- Broken uniqueness/invariant constraints.
- Painful manual reconciliation.

Prevention mechanisms:
1. **Quorum leadership**:
   - Only majority-backed leader may write.
2. **Fencing tokens**:
   - Monotonic epoch attached to writes.
   - Downstream rejects stale epochs from old leader.
3. **STONITH**:
   - Fence (power off/isolate) uncertain peer before continuing.
4. **Lease-based leadership**:
   - Leadership expires unless renewed.
   - Partitioned leader must stop after lease timeout.

### Cascading Failures
Definition:
- Fault in one component increases load/latency elsewhere, triggering chain failure.

Common patterns:
1. **Retry storm**:
   - Timeouts cause retries, increasing load on already slow dependency.
2. **Thread-pool exhaustion**:
   - Slow downstream blocks worker threads; admission collapses.
3. **Cache stampede**:
   - Cache miss burst shifts traffic to origin DB/backends.

Control patterns:
1. **Circuit breaker**:
   - Open after threshold failures; fail fast.
   - Half-open probes after cooldown.
2. **Bulkhead isolation**:
   - Separate resource pools per dependency.
3. **Timeout hierarchy**:
   - End-to-end deadline, with shorter downstream budgets.
   - Propagate context deadlines (e.g., gRPC).

### Gray Failures
Definition:
- Partial degradation (latency spikes, intermittent corruption/loss) without hard failure.

Why hard:
- Health checks may pass.
- Error rate can remain low while tail latency destroys SLOs.

Examples:
- Disk with sporadic slow reads.
- NIC intermittent packet loss.
- JVM long GC pauses.
- CPU thermal throttling.

Detection strategy:
- Track p99/p999 latency by dependency and path.
- Use percentile SLOs, not just averages.
- Run synthetic canary transactions that traverse full dependency chain.
- Correlate hardware-level signals (interrupt drops, throttling, iowait) with app latency.

### Herd Behaviors
1. **Thundering herd**:
   - Simultaneous wakeup/retry/cache-expiry floods shared resource.
2. **Leader election race**:
   - Multiple candidates contend concurrently after heartbeat loss.
3. **Cold start amplification**:
   - Many new/restarted nodes request full state from healthy nodes.

Mitigations:
- Jitter + exponential backoff.
- Staggered TTL/refresh schedules.
- Consistent hashing to spread load.
- Randomized election timeout.
- Throttled state transfer for joiners and bootstrap waves.

### Debugging Distributed Failures
Core workflow:
1. **Trace correlation**:
   - End-to-end trace IDs to locate latency/error origin.
2. **Structured log join**:
   - Request ID + trace ID across services.
3. **State inspection across path**:
   - Replication lag, queue depth, connection pool, thread pools, retries.
4. **Timeline reconstruction**:
   - Prefer monotonic/local clocks + logical sequence metadata.
   - Account for wall-clock skew before declaring causal order.
5. **Failure injection readiness**:
   - Latency/drop/kill experiments via chaos tooling.
   - Validate guardrails before production incidents force them.

## Operational Relevance
1. Failure mode classification should drive remediation path (restart vs failover vs isolation vs throttling).
2. Quorum + fencing decisions are data-integrity controls, not only availability controls.
3. Retry policies must be budgeted globally (max attempts + jitter + caps), not per-team defaults.
4. Tail-latency observability should be first-class in SLIs for distributed services.
5. Bulkheads and circuit breakers should align with real dependency boundaries.
6. Election and lease parameters should be tested against real RTT/GC profiles.
7. Cold-start orchestration should include staged rollout and transfer throttling.

## Debugging / Failure Scenarios
1. **Failover then duplicates**:
   - Likely split-brain window or replay without idempotency key enforcement.
   - First checks:
     - Was old primary fenced?
     - Epoch/fencing token monotonicity?
     - Dedup/idempotency key logs in write path?

2. **Asymmetric partition confusion**:
   - Node A reports B down, B reports A healthy.
   - Check directional packet loss, ACL/routing asymmetry, and leader quorum view.

3. **Retry storm during dependency recovery**:
   - Upstream timeout low, retries high, no jitter.
   - Symptom: dependency CPU recovers then collapses repeatedly.

4. **Thread pool collapse**:
   - Slow DB calls pin workers; queue length rises; reject rate climbs.
   - Mitigate with bulkhead pools + tighter downstream timeouts.

5. **Cache stampede after node loss**:
   - Massive miss burst overwhelms origin.
   - Mitigate with request coalescing, stale-while-revalidate, staggered TTLs.

6. **Gray NIC failure**:
   - Moderate packet drops on one host produce p999 spikes only for flows hashed there.
   - Health check still green; tail latency alarms catch it.

7. **Leader election flaps**:
   - Timeout too short vs transient latency.
   - Symptom: term churn + write stalls.

8. **Timeline misdiagnosis from skewed clocks**:
   - Logs suggest impossible ordering.
   - Reconstruct using monotonic timestamps and protocol sequence numbers.

## Observability
Signals to instrument continuously:
1. **Failure detection**:
   - Heartbeat RTT distributions.
   - Suspected-failed node count.
   - Election frequency / term changes.
2. **Partition visibility**:
   - Peer reachability matrix.
   - Directional packet loss and RTT asymmetry.
3. **Load-amplification indicators**:
   - Retry rate and retry-depth histograms.
   - Queue depth and thread pool utilization.
   - Circuit breaker open/half-open states.
4. **Tail behavior**:
   - p95/p99/p999 latency by endpoint and dependency.
   - Error budget burn by percentile class.
5. **Replication and ownership safety**:
   - Replication lag and apply delay.
   - Fencing token monotonicity violations.
   - Lease expiry/renew failures.
6. **Cache and startup pressure**:
   - Cache hit rate drop + origin QPS spike.
   - Bootstrap transfer bandwidth and join backlog.

Operational practice:
- Correlate retries, queue depth, and tail latency to detect cascading failure onset early.
- Run scheduled chaos experiments for latency injection, packet loss, and partition simulation.

## References
- Dean, J.; Barroso, L. A. "The Tail at Scale." CACM 2013. https://research.google/pubs/pub40801/
- Huang, P., et al. "Gray Failure: The Achilles' Heel of Cloud-Scale Systems." HotOS 2017. https://www.microsoft.com/en-us/research/publication/gray-failure-the-achilles-heel-of-cloud-scale-systems/
- Netflix Chaos Engineering principles: https://principlesofchaos.org/
- Fowler, M. "Circuit Breaker." https://martinfowler.com/bliki/CircuitBreaker.html
- Kleppmann, M. *Designing Data-Intensive Applications*, Chapter 8.
- Brooker, M. "Timeouts, retries, and backoff with jitter." https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Distributed Failures on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Distributed Failures is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Distributed Failures is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
