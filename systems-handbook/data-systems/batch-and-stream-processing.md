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
  - data-systems/kafka.md
  - data-systems/object-storage.md
---

## Key Questions
1. When should a pipeline be modeled as bounded batch, unbounded stream, or a hybrid micro-batch flow?
2. Why is "exactly once" usually a boundary contract rather than a property of one engine flag?
3. What operational difference exists between replaying from an append log and reprocessing immutable files?
4. How do checkpoints differ from output commits?
5. Why do watermarks and late-data policy matter even outside analytics teams?
6. Which failure modes appear when a pipeline stage is idempotent but the downstream sink is not?
7. When does partitioning improve throughput and when does it only hide skew?
8. How do you decide where state lives: engine memory, external log, or durable table?

## Mental Model
Most data movement systems are state machines over ordered inputs.

The important questions are:

- what is the unit of input: file, record, partition, or offset range?
- what is the unit of progress: checkpoint, committed output, or acknowledged offset?
- what can be replayed safely?
- where does deduplication or idempotence actually live?

Batch systems get simplicity from bounded input. Stream systems get freshness from continuous input. Hybrid systems usually trade simple recovery for lower latency.

## Control Flow / Architecture
### Generic batch path
1. Discover a bounded input set.
2. Partition work into tasks or file groups.
3. Transform records.
4. Write staged output.
5. Commit output atomically at the job or partition boundary.

### Generic stream path
1. Read from a durable ordered source such as Kafka or a file-notification log.
2. Track offsets or source progress.
3. Maintain any keyed state needed for windows, joins, or deduplication.
4. Emit output to a sink with commit semantics.
5. Advance checkpoint state only when the engine can recover consistently.

### Hybrid path
- file-backed micro-batch
- stream ingest with batch compaction
- append log for source-of-truth, object storage for durable materialization

## Internal Mechanics
### Replay and progress
Reprocessing safe inputs is easy only when:

- the source is immutable or replayable
- the transform is deterministic enough
- the sink can tolerate duplicates or uses an idempotent commit protocol

If offsets advance before durable output is committed, the job is not recoverable in the way operators assume.

### Checkpoints versus output commits
Checkpoint state usually includes:

- source progress
- engine state for aggregations or joins
- metadata required to restart the job

That is not the same as sink commit state. A pipeline can hold a correct checkpoint and still duplicate output if the sink commit boundary is weaker than the replay boundary.

### Exactly-once claims
Most real-world exactly-once stories are combinations of:

- replayable source
- checkpointed processing state
- idempotent sink writes
- transactional or manifest-based output commit

Treat "exactly once" as a cross-system property. If one boundary is weak, the operator burden moves somewhere else.

### Partitioning and skew
Partitioning helps only when the key distribution is good enough for the workload. Bad keys create:

- hot partitions
- uneven task completion
- state blowups on one worker
- retry amplification on a single bottleneck

Partition count is not a free scaling knob. It changes shuffle cost, metadata pressure, and recovery granularity too.

### Late data and watermarks
Any pipeline that reasons about event time eventually has to choose:

- how long to wait for stragglers
- what output is allowed to change after publication
- whether to drop or redirect data that arrives too late

Those are product and correctness decisions, not only engine settings.

## Operational Relevance
- Replay policy is the heart of incident response for data movement systems.
- Checkpoint placement determines whether recovery is clean or duplicates data.
- Partition strategy affects both cost and on-call noise.
- Stream systems tend to surface downstream pain earlier; batch systems tend to hide it until the next large run.

## Debugging / Failure Scenarios
### Scenario: pipeline reprocessed old data and duplicated output
Check:

- whether offsets advanced before sink commit
- whether the sink is idempotent
- whether a restore reused checkpoint state but wrote to a fresh destination

### Scenario: throughput is stable but end-to-end latency grows
Check:

- hot partitions
- downstream sink pressure
- checkpoint duration growth
- watermark or state cleanup lag

### Scenario: one task repeatedly retries while others finish quickly
That usually points to partition-local skew, a bad input shard, or one downstream dependency tied to that partition.

## Observability
- source lag by partition or file-discovery backlog
- checkpoint duration and checkpoint age
- output commit latency
- state size and spill rate
- records in, records out, dropped late records
- skew indicators:
  - max task duration versus median
  - hottest partition share

## References
- Spark Structured Streaming programming guide: https://spark.apache.org/docs/3.5.7/structured-streaming-programming-guide.html
- Spark Streaming programming guide: https://spark.apache.org/docs/3.5.2/streaming-programming-guide.html
- Apache Kafka documentation: https://kafka.apache.org/documentation/
- Airflow Dag Runs and backfill docs: https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html

## Labs
- [Parquet Layout and Small Files](./labs/parquet-layout-small-files-lab.md)
- [Spark Shuffle Skew Incident Drill](./labs/spark-shuffle-skew-drill.md)
