---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - data-systems/foundations.md
---

## Key Questions
1. Consumer lag is growing while producer throughput stays flat. How do you tell whether the root cause is dead consumers, slow processing, partition skew, or broker trouble?
2. Why are partitions the unit of both ordering and parallelism?
3. What exactly does `acks=all` protect you from, and what failure still breaks writes if ISR shrinks too far?
4. How do consumer-group rebalances create visible pauses even when brokers are healthy?
5. When does log compaction change a topic from "event history" into "latest state per key"?
6. What happens operationally when a broker disk fills up?
7. Why can adding more consumers stop helping once consumer count exceeds partition count?
8. How do batching and compression trade latency for throughput on the producer side?
9. What does idempotent production solve, and what does it not solve by itself?
10. How do you distinguish durable messaging from exactly-once application semantics?

## Mental Model
Kafka is a replicated append-only log partitioned for scale.

Its core operational truths are:

- ordering exists only within a partition
- durability depends on leader plus ISR policy
- consumers own their own pace through offsets
- rebalances and storage pressure are normal parts of steady-state operations

Most Kafka incidents are not mysterious. They are visibility problems around partition ownership, ISR health, offset progress, or disk capacity.

## Control Flow / Architecture
### Produce path
1. Producer picks partition by key or partitioner.
2. Request goes to current partition leader.
3. Leader appends record to local log.
4. Followers replicate from leader.
5. Leader acknowledges according to `acks` and ISR policy.

### Consume path
1. Consumer group coordinator assigns partitions to group members.
2. Each consumer reads its assigned partitions in order.
3. Application processes records.
4. Offsets are committed explicitly or automatically.
5. On consumer join/leave/failure, group rebalances.

### Retention path
- standard retention:
  - log kept by time or size regardless of consumption
- compacted retention:
  - latest value per key retained, older superseded records eventually removed

## Internal Mechanics
### Topics, partitions, and leaders
Each partition is an ordered log on one leader broker with zero or more followers.

Operational consequences:

- total topic throughput usually scales by partition count
- one hot partition can bottleneck an otherwise healthy topic
- consumer parallelism is bounded by partition count

Capacity shorthand that matters in reviews:

- if `100` partitions each sustain `10 MB/s`, the brokers behind that topic are collectively carrying about `1 GB/s` of log traffic before replication multiplies the storage and network cost

### ISR and write durability
ISR is the set of replicas considered sufficiently caught up with the leader.

Important configurations:

- `acks=0`:
  - producer does not wait for broker confirmation
- `acks=1`:
  - leader-only acknowledgement
- `acks=all`:
  - leader waits per durability policy
- `min.insync.replicas`:
  - minimum ISR members required to accept writes when producer uses `acks=all`

This is the common durable pattern:

- `acks=all`
- replication factor at least 3
- `min.insync.replicas=2`

If ISR shrinks below the minimum, writes fail rather than silently degrading durability.

### Consumer groups and rebalancing
Kafka assigns each partition in a group to exactly one consumer at a time.

Implications:

- 12 partitions, 6 consumers:
  - typically 2 partitions per consumer
- 12 partitions, 13 consumers:
  - one consumer sits idle

Rebalances happen when:

- consumers join
- consumers leave or time out
- topic partition count changes

Even cooperative rebalancing only reduces disruption; it does not eliminate ownership churn.

In real fleets, a rebalance pause on the order of `5-30 seconds` is common enough that it should be treated as a visible latency event, not just a control-plane detail.

### Offsets and delivery semantics
Offsets represent consumer progress, not producer durability.

Common modes:

- at-most-once:
  - commit before processing, risk loss
- at-least-once:
  - process then commit, risk duplicates on retry
- exactly-once pipeline:
  - requires idempotent and transactional coordination, not just a marketing checkbox

Many systems that say "exactly once" actually mean "at least once plus dedupe downstream."

### Log compaction
Compaction retains the latest record per key and eventually discards older superseded values.

Use cases:

- changelog topics
- state recovery
- configuration streams

Compacted topics are not full event history. They are latest-state history with partial temporal retention.

### Producer throughput controls
Key knobs:

- `batch.size`
- `linger.ms`
- `compression.type`
- `enable.idempotence`

Larger batches and nonzero linger improve throughput by amortizing network and broker overhead. They can also increase end-to-end latency and burstiness.

Compression reduces network and disk pressure at CPU cost. In practice it often improves overall throughput.

### Common failure modes
- under-replicated partitions:
  - durability reduced or writes blocked depending on config
- consumer lag:
  - processing behind production
- leader election:
  - temporary partition unavailability or error spikes
- disk full:
  - brokers stop accepting writes reliably and partitions may go offline
- rebalance storms:
  - consumers repeatedly pause and resume without making progress

Kafka is healthy when data movement, storage, and ownership all converge. Any one of those can stall independently.

## Operational Relevance
- Kafka capacity planning is partition and disk planning as much as CPU planning.
- Write durability is an explicit config choice, not a default assumption.
- Consumer lag is only useful when paired with partition ownership and consumer health.
- Rebalances are a latency event:
  - they pause useful work even if no hardware failed.

Useful commands:

```bash
kafka-topics.sh --bootstrap-server localhost:9092 --describe --topic my-topic
kafka-consumer-groups.sh --bootstrap-server localhost:9092 --describe --group my-group
kafka-configs.sh --bootstrap-server localhost:9092 --describe --entity-type topics --entity-name my-topic
kafka-log-dirs.sh --bootstrap-server localhost:9092 --describe --topic-list my-topic
```

## Debugging / Failure Scenarios
### Scenario: lag grows for two hours, producer rate stable
Most likely causes:

1. one or more consumers died and partitions were not effectively recovered
2. consumers are alive but processing slower than ingress
3. partition skew created one hot partition
4. broker or disk issue throttled fetch or produce path

Distinguish them by:

- lag distribution across partitions
- group membership and state
- consumer processing metrics
- broker health and ISR status

Concrete failure signature:

- if one partition owns most of the lag while others stay healthy, suspect key skew or one poisoned partition path before you add more consumers.

### Scenario: `acks=all`, `min.insync.replicas=2`, one of three replicas fails
With one replica failed:

- ISR may still be 2
- producers can continue writing

With two replicas failed:

- ISR falls below 2
- writes with `acks=all` fail

That is the intended tradeoff: fail writes rather than pretend durability exists when it does not.

### Scenario: adding a 7th consumer to a 12-partition topic with 6 consumers
Result:

- work redistributes
- some consumers may move from 2 partitions to 1 or 2
- total parallelism ceiling remains 12 partitions

Adding consumers only helps while there are partitions left to own and enough downstream capacity to process them.

### Scenario: broker disk fills
Symptoms:

- produce errors and timeouts
- replica fetch failures
- partitions under-replicated or offline
- consumer lag rises because ingress/replication is impaired

Immediate response:

1. stop uncontrolled producer pressure if possible
2. free space or expand storage
3. move partitions or reduce retention safely
4. verify cluster health before restoring full traffic

## Observability
- Partition and replication health:
  - under-replicated partitions
  - offline partitions
  - leader election count
- Producer path:
  - request latency
  - record send rate
  - retries and error rate
- Consumer path:
  - lag by partition and group
  - rebalance count and duration
  - commit latency
- Broker storage:
  - disk used percent
  - segment count
  - flush and page-cache pressure

High-signal derived metrics:

- effective durability risk:
  - partitions with ISR below target
- useless rebalances:
  - rebalance count without membership change or throughput gain
- lag shape:
  - subset-of-partitions lag vs all-partitions lag
- broker durability pressure:
  - partitions with shrinking ISR or rising under-replicated-partition count

## References
- Kafka design overview: https://kafka.apache.org/documentation/#design
- Topic configuration including `min.insync.replicas`: https://kafka.apache.org/documentation/#topicconfigs
- Producer configuration: https://kafka.apache.org/documentation/#producerconfigs
- Consumer configuration: https://kafka.apache.org/documentation/#consumerconfigs
- Log compaction: https://kafka.apache.org/documentation/#compaction
- *Kafka: The Definitive Guide*.

## Labs
**Hands-on Lab**
Create a topic with multiple partitions, then vary consumer count and show how ownership, lag, and idle consumers change as group membership crosses the partition count.

Validation criteria:
- You can predict which consumers will be idle at each group size.
- You can explain lag growth shape by partition assignment.

**Incident Drill**
Run the section-local Kafka consumer lag drill and distinguish a dead consumer from uniformly slow consumers using lag distribution and group state.

**Design Prompt**
Design a Kafka-backed training data pipeline that needs durable ingestion, replay for debugging, and per-tenant isolation. Choose partition count, retention mode, producer durability settings, and consumer scaling policy.
