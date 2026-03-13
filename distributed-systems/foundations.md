---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

# Distributed Systems Foundations

## Key Questions
1. In a healthy-looking cluster, how do you distinguish a crashed node from a slow node without creating false failovers?
2. A service times out at p99 but median latency is stable. Which distributed-systems assumption failed first: latency, bandwidth, topology, or failure detection?
3. Two datacenter nodes report opposite event order with valid timestamps. What causality model tells you whether this is a real ordering conflict?
4. etcd says reads are linearizable. Under what read path could a client still observe older state than another client just wrote?
5. Your cluster is partitioned into 3 nodes and 2 nodes (from a 5-node quorum). What should happen to writes, and what failure mode appears if both sides keep accepting writes?
6. Why does FLP not make Raft/Paxos useless in production, and what practical assumptions make them live?
7. Clock skew jumps by 400 ms on one node. Which classes of bugs can appear immediately (leases, lock expiry, ordering) even if consensus is healthy?
8. How does phi accrual failure detection change behavior compared with fixed timeouts under bursty latency?
9. Cassandra and etcd both replicate data. Why can one remain writable through partitions while the other intentionally refuses writes?
10. When a network heals after partition, how do you reason about which writes are authoritative and which must be rolled back or merged?

## Mental Model
A production distributed system is a state machine replicated across unreliable links, with uncertain clocks, independently failing nodes, and no perfect failure detector. Correctness comes from explicit policies on ordering, quorum, and conflict handling under partition and delay; availability and latency come from how aggressively those policies relax guarantees outside the happy path. The hard part is not normal operation; it is ambiguous failure states where "slow" and "down" are observationally indistinguishable.

## Control Flow / Architecture
For most infrastructure systems, request handling has the same conceptual flow:
1. Client sends operation to a replica set or leader endpoint.
2. Membership/failure detector determines which peers are considered live.
3. Ordering layer assigns position in history (consensus log index, timestamp, vector/HLC metadata, or per-partition order).
4. Replication/quorum layer decides commit criteria (majority, `R+W>N`, local ack + async propagation).
5. Read path chooses visibility policy (linearizable leader read, quorum read, follower read, eventual read).
6. Partition policy decides behavior when quorum is unavailable (refuse writes vs accept divergent writes).
7. Repair/reconciliation resolves divergence (leader replay, read-repair, anti-entropy, conflict merge).

The system guarantees users perceive are exactly the composition of those steps.

## Internal Mechanics
### Why Distributed Systems Are Hard
Independent failure models:
- Crash-stop: node halts and stays down.
- Crash-recovery: node halts, then returns with partial durable state.
- Byzantine: node can produce arbitrary or malicious behavior.

Network behavior is non-ideal by default:
- Delay, reordering, duplication, loss, and partitions are all valid behaviors.
- Retries and idempotency are required because transport-level success is not application-level success.

No global clock:
- Wall-clock timestamps from different nodes do not define total order.
- Event ordering must be constructed via protocol metadata.

FLP result (asynchronous model):
- With unbounded delays and one crash fault, deterministic consensus cannot guarantee termination.
- Safety can be maintained; liveness can be delayed forever by adversarial timing.
- Practical systems therefore assume partial synchrony (eventual timing bounds) for liveness.

### The 8 Fallacies in Production
| Fallacy | Assumption | What Actually Breaks |
|---|---|---|
| Network is reliable | RPC either succeeds or fails clearly | Retries create duplicates; one side commits while caller times out |
| Latency is zero | Extra calls are cheap | Tail latency explodes across fan-out dependencies |
| Bandwidth is infinite | Payload size is irrelevant | Saturation increases queueing and retransmits |
| Network is secure | Internal traffic is trusted | Credential theft and lateral movement compromise control plane |
| Topology does not change | Endpoints stay stable | Rebalancing/autoscaling invalidates cached peer maps |
| There is one administrator | Single policy authority | Cross-team rollout mismatch creates partial incompatibility |
| Transport cost is zero | Remote equals local call | Serialization, TLS, and context switching dominate small operations |
| Network is homogeneous | One timeout fits all links | Multi-region links and middleboxes violate uniform assumptions |

### Time and Causality
Physical clocks:
- NTP/PTP reduce skew but do not eliminate it.
- Skew and clock step events can violate naive "timestamp implies order" logic.

Lamport happened-before:
- `a -> b` if same-process program order, send-to-receive relation, or transitive closure.
- Logical clocks guarantee `a -> b => L(a) < L(b)`.
- They do not detect concurrency precisely (false ordering is possible).

Vector clocks:
- Track per-node logical time to detect concurrency (`a || b`).
- Cost is `O(n)` metadata in number of participants.

Hybrid Logical Clocks (HLC):
- Combine physical time with logical counter to preserve causality under skew.
- Keep timestamps close to wall time while avoiding causality regressions.
- Used in CockroachDB-style designs for ordering and uncertainty windows.

TrueTime (Spanner):
- Returns bounded interval `[earliest, latest]`, not exact time.
- Commit-wait delays visibility until timestamp uncertainty window is safely past.
- This is how Spanner achieves external consistency.

Operational implication:
- "Node A observed X before Y" is local observation.
- "X happened before Y globally" requires protocol evidence (causal/consensus order).

### Failure Detection
Heartbeat + timeout tension:
- Short timeout: fast failover, more false positives.
- Long timeout: fewer false positives, slower failover.

Impossibility of perfect detection:
- In asynchronous networks, no detector can always distinguish crash from delay.

Phi accrual detector:
- Computes suspicion level `phi = -log10(1 - F(delta_t))` from heartbeat inter-arrival distribution.
- Adapts to jitter rather than using a fixed threshold.
- Used in systems such as Cassandra and Akka membership.

Gossip membership:
- Epidemic dissemination converges quickly at scale (commonly near `O(log N)` rounds).
- Gives scalable failure-state propagation with eventual consistency of membership view.

### CAP and PACELC
Formal CAP statement:
- Under partition (`P`), a system must choose between linearizable consistency (`C`) and availability (`A`).

Definitions:
- `C`: linearizability (single-copy real-time order illusion).
- `A`: every request to non-failed node receives non-error response.
- `P`: system continues operating despite partitioned communication.

"CA system" as category error:
- You cannot opt out of partitions in real networks; you only choose partition behavior.

PACELC:
- If partition (`P`), trade consistency vs availability (`C/A`).
- Else (`E`), trade consistency vs latency (`C/L`).

Common system positioning:
- etcd: CP.
- Cassandra: AP with tunable consistency and quorum knobs.
- DynamoDB: AP defaults with optional stronger read modes in constrained scopes.
- Spanner: CP with bounded-time infrastructure.

### Partial Synchrony as Real Design Space
Practical model:
- System can be asynchronous for unknown intervals, but eventually behaves within timing bounds.
- Consensus protocols use timeouts for leader election/failure suspicion, accepting occasional mistakes.

Operational consequence:
- Wrong timeout decisions are expected and recoverable.
- Safety invariants must survive false suspicions and leader churn.
- Raft, Paxos, and Viewstamped Replication all live in this space.

## Operational Relevance
1. Timeout tuning is a consistency/availability control, not only a performance knob.
2. Read mode selection (leader/quorum/follower) directly changes stale-read risk profile.
3. Clock discipline (`offset`, `maxerror`) is a correctness dependency when leases or timestamp ordering are used.
4. Partition policy must be explicit in runbooks: "refuse writes without quorum" or "accept and merge later."
5. Retry strategy must include idempotency keys and dedupe semantics to survive duplicated delivery.
6. Membership convergence speed limits failover correctness in large clusters.
7. CAP/PACELC choices map to business impact: lower latency often implies weaker immediate visibility guarantees.

## Debugging / Failure Scenarios
1. False failover from latency spike:
   - GC pause or transient network jitter triggers timeout.
   - Multiple candidates start elections.
   - Symptom: leadership churn and write latency spikes.

2. Partitioned minority accepts writes (misconfiguration):
   - Dual primaries or bad quorum enforcement cause split-brain.
   - Symptom: divergent histories requiring rollback/merge.

3. Clock-skew lease bug:
   - Fast clock expires lease early or slow clock serves stale lease.
   - Symptom: overlapping lock ownership.

4. Stale read despite "strong" database claim:
   - Client read path uses follower/serializable/non-linearizable mode.
   - Symptom: client C sees older revision than client B just committed.

5. Gossip lag in large cluster:
   - Node failure known only to subset of nodes.
   - Symptom: inconsistent routing decisions and intermittent request failures.

6. FLP-shaped ambiguity during incident:
   - Node appears dead to one peer and alive to another due to one-way delay.
   - Symptom: disagreement about cluster health without hard crash evidence.

7. etcd-style linearizability question:
   - Third client can read old data when using non-linearizable read options, stale follower endpoints, cached intermediary responses, or post-failure local reads before quorum-confirmed leader state.
   - Linearizable read path with active quorum should not return pre-committed state.

## Observability
Essential signals for this page's mechanics:
1. Consensus health:
   - Leader changes per minute.
   - Term/index progression.
   - Commit/apply lag.
2. Failure detection quality:
   - Heartbeat RTT distribution.
   - Timeout-triggered suspicions.
   - Phi values and false-positive rate.
3. Network partition indicators:
   - Peer reachability matrix.
   - Packet loss, retransmits, and asymmetric latency.
4. Time correctness:
   - NTP/PTP offset, drift, and step events.
   - Max clock uncertainty windows.
5. Consistency exposure:
   - Stale-read rate by read mode.
   - Quorum failures and refused-write counts.
6. Repair and convergence:
   - Anti-entropy backlog.
   - Replica divergence depth/age.

Operational practice:
- Correlate leader churn, skew excursions, and latency spikes in the same timeline.
- Run Jepsen-style fault injection tests before trusting model-level guarantees in production.

## References
- Lamport, L. "Time, Clocks, and the Ordering of Events in a Distributed System." CACM 1978. https://lamport.azurewebsites.net/pubs/time-clocks.pdf
- Fischer, Lynch, Paterson. "Impossibility of Distributed Consensus with One Faulty Process." JACM 1985. https://groups.csail.mit.edu/tds/papers/Lynch/jacm85.pdf
- Brewer, E. "Towards Robust Distributed Systems." PODC keynote, 2000. https://people.eecs.berkeley.edu/~brewer/cs262b-2004/PODC-keynote.pdf
- Gilbert, S.; Lynch, N. "Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services." SIGACT News 2002. https://doi.org/10.1145/564585.564601
- Abadi, D. "Consistency Tradeoffs in Modern Distributed Database System Design: CAP Is Only Part of the Story." 2012. https://dbmsmusings.blogspot.com/2011/12/rdbms-vs-nosql-part-2-consistency.html
- Corbett, J. C., et al. "Spanner: Google's Globally Distributed Database." OSDI 2012. https://research.google/pubs/pub39966/
- Kleppmann, M. *Designing Data-Intensive Applications*, Chapter 8.
- Aphyr / Jepsen analyses: https://aphyr.com/tags/jepsen

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Distributed Systems Foundations on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Distributed Systems Foundations is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Distributed Systems Foundations is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
