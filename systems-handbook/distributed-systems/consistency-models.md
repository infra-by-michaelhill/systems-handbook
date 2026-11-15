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

# Consistency Models

## Key Questions
1. A database says "strong consistency." Does that mean linearizable reads for every API path, or only specific operations?
2. Why can sequential consistency still return an older value after a later wall-clock write?
3. Two users edit the same object concurrently in different regions. Which model guarantees causal order without forcing global total order?
4. A client writes then immediately reads from another replica and misses its own write. Which session guarantee is missing?
5. Cassandra counter updates race on two replicas. What values can converge under LWW versus a CRDT counter?
6. Why does eventual consistency say nothing about convergence time, and how does that change incident response?
7. Your system is ACID with snapshot isolation. Why can write skew still break invariants?
8. Under partition, why does a CP store reject writes while an AP store may accept conflicting writes?
9. In Kafka, what consistency do you actually get per partition, and what changes with `acks=all` and `min.insync.replicas`?
10. Which observability signals prove you are serving stale reads versus merely having slow reads?

## Mental Model
Consistency is a contract about which writes a read is allowed to observe and in what order. It is not a single quality score. Stronger models reduce ambiguity for application logic but increase coordination cost (latency, availability under partition). Weaker models reduce coordination cost but shift correctness burden into merge logic, client-session routing, and user-visible conflict handling.

Latency intuition:
- A linearizable read usually pays at least one extra leader or quorum-validation RTT relative to a local follower read.
- In a healthy in-region deployment that often means low-single-digit milliseconds to low tens of milliseconds, while a local follower read can look "instant" but still be stale by replica lag.
- Eventual consistency gives no freshness bound at all: a stale read might be `10 ms` old in a healthy cluster or minutes old during replica trouble unless you add an explicit staleness contract.

## Control Flow / Architecture
Consistency behavior is determined by read/write control flow, not marketing labels:
1. Client writes to one or more replicas (leader, quorum, or any reachable node).
2. Commit rule decides when write is "visible" (leader local, majority quorum, async propagation).
3. Ordering metadata is attached (log index, term, timestamp, vector clock, HLC).
4. Read path selects source (leader, follower, quorum read, local replica, cache).
5. Session stickiness or token propagation optionally enforces client-centric guarantees.
6. Conflict policy resolves concurrency (reject, LWW, merge function, CRDT).
7. Partition policy decides whether to reject writes or accept divergence.

Changing any one of these steps changes the effective consistency model.

## Internal Mechanics
### Consistency Spectrum Overview
| Model | Formal definition (one sentence) | Guarantees | Does NOT guarantee | Typical cost profile |
|---|---|---|---|---|
| Linearizability | Each operation appears atomically at a point between invocation and response, respecting real-time order | Single-copy illusion; real-time ordering | Multi-operation transaction atomicity by default | Highest coordination cost; quorum/leader round trips; lower partition availability |
| Sequential consistency | All operations appear in one global sequence preserving each client's program order, but not real-time order | Per-client order preserved globally | Real-time order; freshness relative to wall clock | Less strict than linearizable; still needs global ordering mechanism |
| Causal consistency | Causally related operations are observed in causal order; concurrent operations may differ in order | Causal order, no causality inversion | Single global order of all writes | Metadata/tracking overhead; better latency/availability than global order |
| PRAM / session-level | Each client observes its own operations in program order; cross-client order may differ | Client-local order properties | Global ordering across clients | Low coordination overhead; requires session routing/tokens |
| Eventual consistency | If updates stop, replicas converge eventually | Eventual convergence | Bounded staleness; deterministic conflict outcome unless defined | Lowest coordination on write path; app handles staleness/conflicts |

Key insight:
- Weaker consistency is often the deliberate choice when availability and latency dominate.
- Correctness depends on matching model to workload invariants.

### Linearizability (Strict Consistency)
Definition:
- Operations appear atomic between call and return in real-time order.
- Equivalent to a single-copy atomic object for that operation scope.

What it guarantees:
- Read-after-commit for any client using linearizable read path.
- No stale read that violates completed write order.

What it does not:
- It is per operation/key unless transaction semantics extend it.
- A linearizable KV API does not imply cross-key serializable transactions.

System examples:
- etcd (linearizable mode for key operations).
- ZooKeeper (linearizable writes; reads need `sync` for strict freshness).
- Spanner (externally consistent transactions).
- FoundationDB (strict serializable transactions on keyspace operations).

Cost:
- Consensus/quorum on write path.
- Typically at least one inter-replica RTT for commit.
- A linearizable read commonly adds another leader-validation or quorum-check step unless the system has a proven lease or read-index optimization.
- Under partition, no quorum means writes (and strict reads) are refused.

Common misconception:
- "Linearizable database" is not equivalent to "all APIs always linearizable."

### Sequential Consistency
Definition:
- There exists a total order of operations preserving each process's program order, without requiring real-time ordering.

Guarantees:
- If client A does `x1` then `x2`, all observers see A's operations in that order.

Does not guarantee:
- Wall-clock freshness.
- A read can return a value that appears older than another operation that completed earlier in real time.

Where it appears:
- CPU memory models (without fences) are classic examples.

Why rarely desirable for user-facing databases:
- Violates user expectation that "later real-time write should be visible now."

### Causal Consistency
Definition:
- If write `w2` depends on write `w1` (causally), all replicas must expose `w1` before `w2`; concurrent writes can be ordered differently.

Guarantees:
- No causality inversion.
- Suitable for workflows where dependency order matters more than global order.

Causal+:
- Adds convergence guarantee for concurrent updates (all replicas eventually agree).

System examples:
- MongoDB causal sessions.
- COPS-style causally consistent stores.
- Dynamo-family systems with explicit dependency/context handling (when configured).

Use cases:
- Social feeds.
- Collaborative applications.
- Multi-step user workflows where "reply before original post" is unacceptable.

### Session Guarantees (Client-Centric)
Session guarantees are compatibility layers between weak replication and user expectations:
1. Read-your-writes:
   - Client sees its own completed writes on subsequent reads.
2. Monotonic reads:
   - Once client observes version `v`, it never sees older version `< v`.
3. Writes-follow-reads:
   - Client writes are causally ordered after values it has observed.
4. Monotonic writes:
   - Writes from same client are applied in issue order.

Operational mechanisms:
- Sticky routing to same replica/region.
- Session tokens carrying version vectors/revision numbers.
- Minimum-read timestamp fences.

Without these:
- "Submitted form disappears on refresh" is expected behavior under replica switching.

Practical calibration:
- In a healthy primary/replica system, follower staleness is often tens of milliseconds to low hundreds of milliseconds.
- During failover, replica backpressure, or cross-region trouble, the same read path can become seconds or minutes stale.
- That is why "eventual" is not a freshness SLO.

### Eventual Consistency
Definition:
- If writes stop, replicas eventually converge to same state.

What it guarantees:
- Eventual convergence only.

What it does NOT guarantee:
- Any bound on staleness duration.
- Any specific conflict outcome without explicit conflict policy.

Conflict resolution models:
1. LWW (timestamp winner):
   - Simple but can lose causally newer writes under skewed clocks.
2. CRDTs:
   - Algebraic merge with proven convergence properties.
3. Application merge:
   - Domain-specific conflict resolver in business logic.

System examples:
- Cassandra default read paths.
- DynamoDB eventual reads.
- Riak.
- DNS propagation model.

Operational warning:
- Eventual consistency is unacceptable for strict invariants (inventory, account balances) unless you add stronger primitives.

Decision boundary:
- Use strong or linearizable paths for invariants where "I just wrote this" must be globally true now: locks, uniqueness, balances, leader election, inventory decrements.
- Use causal or session guarantees when user workflows need coherent order but do not need a single global order.
- Use eventual consistency only when the domain tolerates stale reads or conflicts and you have an explicit merge or reconciliation story.

### Isolation Levels Are Different From Replication Consistency
Distinction:
- Consistency model: visibility and ordering across replicas.
- Isolation level: interaction among concurrent transactions.

Isolation levels:
1. Serializability:
   - Equivalent to some serial transaction order.
2. Snapshot isolation:
   - Transaction sees stable snapshot; avoids dirty reads but allows write skew.
3. Read committed:
   - No dirty reads; non-repeatable and phantom phenomena possible.
4. Read uncommitted:
   - Can observe in-flight writes; rarely acceptable.

ACID clarification:
- "C" in ACID is application invariants, not CAP consistency.
- Isolation level and replication protocol determine observed anomalies.

### Real System Classification
| System | Typical consistency model (default) | Isolation semantics | What breaks under partition |
|---|---|---|---|
| etcd | Linearizable key ops (with linearizable read mode) | No general cross-key SQL isolation; transactional KV ops with constraints | Minority cannot commit writes/strict reads |
| ZooKeeper | Linearizable writes; reads can be stale unless synchronized | Znode atomic operations; no general multi-row isolation model | Minority cannot progress writes; stale local reads possible |
| Spanner | External consistency (strict serializable txns) | Serializable/external-consistent transactions | Quorum-loss ranges block commits |
| Postgres (single-node) | Single-node strong local consistency | Configurable isolation (`RC`, `RR`, `SERIALIZABLE`) | No replication partition model in single-node mode; node/network failure = unavailability |
| CockroachDB | Serializable distributed transactions; follower reads may be bounded-stale modes | Serializable by default | Ranges without quorum unavailable for writes/strict reads |
| Cassandra | Eventual with tunable quorum consistency; LWT gives stronger per-row path | Limited transaction semantics; LWT (Paxos) for conditional updates | If CL permits, partition sides accept divergent writes that reconcile later |
| DynamoDB | Eventual reads by default; optional strongly consistent reads in-region for item APIs | Transaction APIs provide stronger semantics for scoped sets | Under replication faults, stale reads/conflict resolution behavior depends on mode; cross-region replication can diverge before convergence |
| Redis (single-node) | Single-threaded single-copy semantics on one node | Command-level atomicity; `MULTI/EXEC` batching | No partition tolerance; failover with async replicas may lose acknowledged writes |
| Redis Cluster | Per-slot primary semantics with async replication | Limited cross-slot transactional guarantees | Slot minority unavailable; failover can lose in-flight async replicated writes |
| MongoDB | Primary-based consistency with configurable read/write concerns; causal sessions supported | Multi-document transactions with snapshot-like semantics | Minority cannot elect primary; stale secondary reads if configured |
| Kafka | Per-partition ordered log consistency; visibility depends on producer/consumer settings | Transactional producers + `read_committed` for consumer isolation | Leader/ISR loss reduces availability; unclean election can lose acknowledged data |

## Operational Relevance
1. Read concern/consistency level should be chosen per endpoint, not globally.
2. Session stickiness and token propagation are correctness mechanisms, not UX optimizations.
3. LWW conflict policy should be treated as potential data-loss policy unless clocks are tightly controlled.
4. Isolation and consistency must be documented separately in service contracts.
5. Per-partition guarantees (Kafka, sharded stores) must be reflected in downstream processing logic.
6. "Strongly consistent" claims must be validated against specific API paths and deployment modes.
7. Availability objectives must include explicit partition behavior (fail closed vs accept and reconcile).

## Debugging / Failure Scenarios
1. Stale read after user write:
   - Client writes with quorum/primary, then reads from lagging replica.
   - In the healthy case the miss may be only tens of milliseconds behind; during failover or lag spikes it can be much older.
   - Fix: read-your-writes token or strict read path.

2. Counter anomaly under eventual consistency:
   - Concurrent increments on different replicas with LWW register can converge to a single increment.
   - CRDT counter converges to additive result.

3. Sequential vs linearizable confusion:
   - Tests pass in low contention but fail under clock/perf skew because real-time order is not guaranteed.

4. Snapshot isolation write skew:
   - Two transactions read same predicate and update disjoint rows, violating global invariant.

5. Partition split behavior mismatch:
   - CP service returns unavailable errors; caller retries as if transient and creates thundering herd.

6. Kafka ordering misuse:
   - System assumes global topic order instead of per-partition order; downstream joins become nondeterministic.

7. Mongo/secondary stale reads:
   - Read preference hits secondary without causally consistent session; client sees pre-update state.

8. ZooKeeper stale read path:
   - Client reads follower state without `sync`, assuming immediate global visibility.

## Observability
Consistency-focused telemetry to collect:
1. Staleness:
   - Replica lag by time and log position.
   - Read staleness age distribution (p50/p95/p99).
2. Quorum behavior:
   - Quorum success/failure rates by operation type.
   - Leader/term churn and election frequency.
3. Session correctness:
   - Read-your-writes violation counters (synthetic probes).
   - Session-token rejection/mismatch metrics.
4. Conflict dynamics:
   - LWW overwrite/conflict count.
   - CRDT merge rates and anti-entropy backlog.
5. Isolation anomalies:
   - Serialization retry rate.
   - Deadlocks and write-skew detector alerts (if implemented).
6. Partition indicators:
   - Cross-AZ/region packet loss and latency divergence.
   - Minority-side write attempts/refusals.

Operational test practice:
- Use Jepsen-style fault injection and invariants to validate actual guarantees.
- Keep consistency test probes in continuous canary pipelines, not only pre-launch.

## References
- Herlihy, M.; Wing, J. "Linearizability: A Correctness Condition for Concurrent Objects." ACM TOPLAS 1990. https://doi.org/10.1145/78969.78972
- Vogels, W. "Eventually Consistent." CACM 2009. https://www.allthingsdistributed.com/2008/12/eventually_consistent.html
- Kleppmann, M. *Designing Data-Intensive Applications*, Chapter 9.
- Terry, D. B., et al. "Session Guarantees for Weakly Consistent Replicated Data." PDIS 1994. https://www.cs.umd.edu/~abadi/papers/session-guarantees.pdf
- Shapiro, M., et al. "Conflict-Free Replicated Data Types." SSS 2011. https://hal.inria.fr/inria-00609399/document
- Aphyr / Jepsen consistency analyses: https://aphyr.com/tags/jepsen
- COPS paper: Lloyd, W., et al. "Don't Settle for Eventual: Scalable Causal Consistency for Wide-Area Storage with COPS." SOSP 2011. https://doi.org/10.1145/2043556.2043593

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Consistency Models on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Consistency Models is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Consistency Models is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
