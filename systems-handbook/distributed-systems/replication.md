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

# Replication

## Key Questions
1. A PostgreSQL primary fails and the promoted replica was 5 seconds behind. What data can be lost, and how do you prove exactly what was lost?
2. Why can synchronous replication improve durability but still reduce availability during replica slowness?
3. In multi-leader replication, two regions update the same record concurrently. What determines the winner under LWW, and what is the failure mode under clock skew?
4. In leaderless replication with `N=3, W=2, R=2`, what anomalies can still occur despite `W+R>N`?
5. Why do read-your-writes and monotonic reads fail when clients bounce across lagging replicas?
6. What is the operational difference between anti-entropy and read-repair in Dynamo-style systems?
7. When should you choose CRDT types over ad hoc application merge logic?
8. How does sloppy quorum improve write availability during partition, and what debt does hinted handoff create?
9. Why does statement-based replication fail on nondeterministic SQL functions?
10. How does the outbox pattern provide reliable CDC without a distributed transaction between DB and Kafka?

## Mental Model
Replication is an ordering and convergence problem under failure. Every write must be ordered, propagated, acknowledged, and eventually reconciled across replicas that can be slow, partitioned, or restarted. Your design chooses where to pay: write latency, stale-read risk, conflict complexity, or temporary unavailability. Replication strategy is therefore a policy decision about failure behavior, not just a throughput scaling tool.

## Control Flow / Architecture
Replication control paths by model:
1. **Single-leader**:
   - Client writes to primary.
   - Primary orders writes and ships log/row changes to replicas.
   - Read path may use primary (fresh) or replicas (possibly stale).
2. **Multi-leader**:
   - Multiple primaries accept writes.
   - Each leader forwards writes to peers.
   - Conflict resolution pipeline required at apply/merge time.
3. **Leaderless (Dynamo-style)**:
   - Client or coordinator writes to `W` replicas in parallel.
   - Reads query `R` replicas and reconcile divergent versions.
   - Background anti-entropy plus read repair drive convergence.

Cross-cutting architecture:
- Conflict policy: reject, LWW, CRDT, or application merge.
- Durability policy: sync, async, or semi-sync acknowledgments.
- Repair path: replay, anti-entropy trees, or snapshot/state transfer.
- CDC path: WAL/binlog stream into Kafka and downstream sinks.

## Internal Mechanics
### Why Replication Is Hard
Core difficulties:
- One logical write becomes many physical writes with ordering constraints.
- Replicas diverge under delay, packet loss, node restarts, and concurrent updates.
- Tradeoff is explicit: stronger consistency generally increases latency and partition-time unavailability.

### Single-Leader (Primary-Replica)
Model:
- Primary is authoritative ordering point for writes.
- Replicas follow ordered stream and may serve reads.

Replication lag:
- Replica apply position trails primary commit position.
- Directly causes stale reads and session consistency violations.

Acknowledgment modes:
1. **Synchronous**:
   - Primary waits for replica ACK before success.
   - Better durability, lower availability if replica path is slow/down.
2. **Asynchronous**:
   - Primary ACKs immediately after local commit.
   - Better latency/availability, but failover can lose acknowledged writes not yet replicated.
3. **Semi-synchronous**:
   - Wait for at least one replica ACK.
   - Compromise between durability and availability/latency.
   - Seen in MySQL semi-sync and PostgreSQL `synchronous_standby_names`.

Replication methods:
- Statement-based:
  - Replays SQL text; nondeterministic functions (`now()`, `rand()`) can diverge replicas.
- WAL/binlog shipping:
  - Physical/logical log shipping (e.g., PostgreSQL streaming replication).
- Row-based:
  - Replicates row mutations; more verbose but deterministic.

Failover risks:
- Split-brain if old primary still accepts writes.
- Data loss on async failover window.
- Client rerouting delay and stale DNS/connection pools.

### Multi-Leader (Multi-Primary)
Model:
- Multiple leaders accept writes, then replicate among themselves.

Use cases:
- Multi-region active-active writes near users.
- Offline clients synchronizing later.

Conflict handling required:
- Concurrent writes to same key can race.
- Resolution policies:
  - **LWW** (timestamp winner): simple, but can drop causally newer updates under skew.
  - **Application merge**: domain-specific, correctness burden on app.
  - **CRDT convergence**: mathematically-defined merge for supported data types.

Topologies:
- All-to-all: robust but high replication fan-out.
- Star: hub bottleneck/failure risks and reordering around hub.
- Ring: propagation delay and ordering vulnerabilities under link faults.

### Leaderless Replication (Dynamo Family)
Model:
- No fixed primary.
- Client/coordinator writes to multiple replicas and reads from multiple replicas.

Quorum math:
- `N` replicas total, write quorum `W`, read quorum `R`.
- Overlap condition for read/write intersection: `W + R > N`.
- Common: `N=3, W=2, R=2` (tolerates one node loss for both reads and writes).

Caveat:
- Quorum overlap reduces stale reads but does not eliminate all anomalies (e.g., concurrent writes, clock/order ambiguity).

Repair mechanisms:
- **Read repair**: detect stale response during read, write back newer version.
- **Anti-entropy**: background synchronization using structures such as Merkle trees.
- **Sloppy quorum**: accept writes on non-home nodes during partition.
- **Hinted handoff**: temporary holder later forwards write to intended replica.

Real systems:
- Dynamo (original), Cassandra, Riak, Voldemort.

### Replication Lag Pathologies
1. **Read-your-writes violation**:
   - Write hits primary, read goes to lagging replica.
   - Mitigate with sticky session routing or LSN/revision token tracking.
2. **Monotonic-read violation**:
   - Client observes newer state on replica A, then older on replica B.
   - Mitigate with replica affinity or minimum-version session tokens.
3. **Consistent-prefix violation**:
   - Reads observe effects out of causal/log order.
   - Mitigate with causal read policies or shard/ordering discipline for related writes.
4. **Lag monitoring**:
   - Track byte lag (LSN distance) and time lag (seconds behind source).
   - Alert on sustained lag and replay-stall conditions.

### CRDTs
What they solve:
- Deterministic convergence under concurrent updates without coordination for supported semantics.

Core examples:
1. **G-Counter**:
   - Per-node only-increment counters; merge by per-node max; total is sum.
2. **PN-Counter**:
   - Two G-Counters (increments, decrements); value = `P - N`.
3. **LWW-Register**:
   - Picks value with greatest timestamp/clock tuple; simple but can discard intent.
4. **OR-Set**:
   - Adds tagged uniquely; remove removes observed tags; concurrent add/remove resolves add-wins.

Operational styles:
- **Op-based CRDTs**:
  - Send operations; lower bandwidth, requires reliable causal dissemination assumptions.
- **State-based CRDTs**:
  - Exchange and merge state; simpler convergence semantics, higher transfer cost.

Adoption examples:
- Redis Enterprise CRDT, Riak CRDTs, collaborative editing systems with CRDT-like merge models.

### Log-Based Replication and CDC
WAL-based CDC:
- Stream committed changes from database log (WAL/binlog/oplog) into downstream systems.
- Debezium consumes PostgreSQL/MySQL/MongoDB log streams.

Kafka as replication fabric:
- Database changes published to Kafka topics.
- Consumers project into caches, search indexes, analytics stores.

Log compaction:
- Retains latest value per key.
- Functions as replicated key-value history with bounded storage for superseded keys.

Outbox pattern:
1. Transaction writes business row + outbox row atomically in same DB transaction.
2. CDC reads outbox rows and publishes to broker.
3. Consumer dedupes by event ID for idempotency.

Why it works:
- Avoids dual-write race between DB commit and message publish.
- Provides exactly-once effect at system level when consumers are idempotent.

## Operational Relevance
1. Replication mode is an incident policy: it decides who can write during partition and what can be lost on failover.
2. Async replication should always be accompanied by explicit RPO documentation.
3. Multi-leader deployments require conflict budget and merge semantics before rollout.
4. Leaderless quorum settings (`N/W/R`) should be tied to expected failure domains, not defaults.
5. Session guarantees should be encoded in client routing libraries, not left to caller behavior.
6. CDC pipelines are part of consistency boundary; lag there becomes stale downstream materializations.
7. CRDT adoption should be scoped to data types that match CRDT algebra; forcing CRDT where business invariants are non-commutative creates hidden bugs.

## Debugging / Failure Scenarios
1. **PostgreSQL async failover data loss**:
   - Primary commits transaction `T`; replica not yet replayed `T`.
   - Primary fails; replica promoted.
   - `T` disappears from new primary.
   - Recovery steps:
     - Compare old primary WAL/archive with promoted timeline.
     - Identify missing LSN range and affected transactions.
     - Reconcile from app logs/outbox/idempotent replay sources.

2. **Split-brain primary election**:
   - Network/control-plane bug leaves old primary writable while new primary promoted.
   - Resolve by fencing old primary, choosing authoritative timeline, replay/merge conflict set.

3. **Replica lag causes user-visible inconsistency**:
   - User updates profile then refreshes via read replica and sees old value.
   - Fix by read-your-writes token or temporary primary routing.

4. **Multi-leader timestamp conflict loss**:
   - Region with skewed clock wins LWW incorrectly.
   - Detect via skew metrics + conflict logs; mitigate with HLC/logical clocks or CRDT/merge policy.

5. **Leaderless sloppy quorum debt**:
   - Partition-era writes accepted on temporary nodes not handed off promptly.
   - Read anomalies persist until hinted handoff and anti-entropy complete.

6. **CDC dual-write anomaly without outbox**:
   - DB commit succeeds but message publish fails.
   - Downstream never receives update; requires reconciliation batch.

7. **Anti-entropy saturation**:
   - Merkle-tree sync backlog grows; convergence window becomes hours.
   - Symptoms: long-lived divergent reads and high repair traffic.

## Observability
Replication-critical telemetry:
1. **Lag**:
   - Source-replica byte lag (LSN/binlog offsets).
   - Time lag (`seconds_behind_master`-style metrics).
2. **Durability window**:
   - Async commit acknowledgment minus replicated quorum position (effective RPO exposure).
3. **Failover health**:
   - Promotion duration, client reroute latency, split-brain fencing success.
4. **Conflict metrics**:
   - LWW overwrites, CRDT merge counts, application merge failure rate.
5. **Quorum behavior (leaderless)**:
   - Read/write quorum success rates and fallback/sloppy quorum usage.
6. **Repair pipeline**:
   - Hinted handoff queue depth.
   - Anti-entropy backlog and repair throughput.
7. **CDC pipeline**:
   - Source log position vs connector position vs sink apply position.
   - Outbox unprocessed row age and event duplication rate.

Operational practice:
- Alert on sustained lag and rising conflict/repair backlog, not only node up/down.
- Tie SLOs to both primary write success and downstream replication freshness.

## References
- Kleppmann, M. *Designing Data-Intensive Applications*, Chapter 5.
- DeCandia, G., et al. "Dynamo: Amazon's Highly Available Key-value Store." SOSP 2007. https://www.allthingsdistributed.com/files/amazon-dynamo-sosp2007.pdf
- Cassandra architecture docs: https://cassandra.apache.org/doc/latest/cassandra/architecture/
- PostgreSQL streaming replication docs: https://www.postgresql.org/docs/current/warm-standby.html
- Debezium documentation: https://debezium.io/documentation/
- Shapiro, M., et al. "Conflict-Free Replicated Data Types." SSS 2011. https://hal.inria.fr/inria-00609399/document
- MySQL semi-synchronous replication docs: https://dev.mysql.com/doc/refman/8.0/en/replication-semisync.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Replication on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Replication is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Replication is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
