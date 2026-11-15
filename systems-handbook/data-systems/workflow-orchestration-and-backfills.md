---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - data-systems/batch-and-stream-processing.md
---

## Key Questions
1. Why are schedulers and DAG engines control planes rather than "just cron with dependencies"?
2. What separates a safe backfill from a replay event that overloads storage, compute, or downstream sinks?
3. Why does catchup policy need explicit governance?
4. How do you make retries safe when tasks have partial side effects?
5. Which task boundaries deserve idempotence keys or output manifests?
6. Why is backfill concurrency one of the most dangerous knobs in a pipeline platform?
7. When should an orchestration system trigger work versus own state itself?
8. How do you keep control-plane metadata from drifting away from actual data-plane state?

## Mental Model
Workflow orchestrators coordinate work. They do not make data systems transactional by themselves.

The reliable mental model is:

- the orchestrator owns desired task order and execution history
- the data plane owns the actual work and durable outputs
- backfills are controlled replays against historic intervals or partitions

Most incidents happen when operators assume the control plane and data plane are already in sync.

## Control Flow / Architecture
### Normal scheduled path
1. Scheduler determines an execution interval or trigger condition.
2. A DAG run or job run is created.
3. Tasks execute in dependency order.
4. Task success updates scheduler metadata.
5. Output state lives in external systems: object storage, tables, logs, or databases.

### Backfill path
1. Operator selects a historical interval or partition range.
2. Concurrency and resource caps are defined.
3. Compatibility with current schemas, code, and destinations is checked.
4. Historical runs are executed with explicit replay semantics.
5. Validation confirms output correctness before declaring the backfill complete.

## Internal Mechanics
### Catchup and backfill
Catchup creates runs for missed intervals according to scheduler policy. Backfill is an operator-driven replay with a deliberately chosen scope.

The risks are different:

- catchup can surprise you with volume
- backfill can surprise you with side effects

Treat both as capacity events.

### Task idempotence
A task is only replay-safe when its output semantics are replay-safe.

Good patterns:

- partition-scoped overwrite into a staging path then manifest swap
- merge/upsert with deterministic keys
- checkpointed progress plus explicit "already emitted" guard

Bad patterns:

- append into a mutable sink with no dedupe key
- send external side effects during historical replay without suppression or re-keying

### Backfill concurrency
Backfill concurrency multiplies pressure on:

- object storage LIST/GET/PUT rates
- metastore or catalog load
- shared Spark or batch cluster queues
- downstream transactional sinks

The correct concurrency is often much lower than the scheduler can technically launch.

### Control-plane drift
Schedulers may report success while:

- output partitions are missing
- manifest publication failed
- partial retries wrote duplicate rows
- a downstream sink silently dropped updates

Operators need reconciliation between scheduler history and data-plane artifacts.

## Operational Relevance
- Workflow control planes are a major source of accidental replay incidents.
- The hardest backfill problem is usually not compute; it is safe interaction with existing outputs and downstream readers.
- Governance matters: who is allowed to replay how much history, into which destinations, at what concurrency?

## Debugging / Failure Scenarios
### Scenario: an urgent backfill overloads shared infrastructure
Check:

- unbounded interval count
- default concurrency too high
- object-store metadata pressure
- downstream write amplification from historical replay

### Scenario: scheduler shows green but partitions are missing
Check whether task success means "function returned" or "durable output verified."

### Scenario: replay produced duplicates
Check:

- append-only sink usage
- missing idempotence keys
- partition overwrite semantics
- historic code running against a changed schema or target path

## Observability
- queued versus running backfill tasks
- scheduler lag and run creation rate
- backfill concurrency by DAG or job family
- partition success versus validated partition publish
- duplicate-write or replay-detection counters
- object-store and metastore request rate during replay

## References
- Airflow Dag Runs and catchup/backfill docs: https://airflow.apache.org/docs/apache-airflow/stable/core-concepts/dag-run.html
- Spark job scheduling docs: https://spark.apache.org/docs/3.5.7/job-scheduling.html
- Spark monitoring docs: https://spark.apache.org/docs/3.5.7/monitoring.html

## Labs
- [Spark Shuffle Skew Incident Drill](./labs/spark-shuffle-skew-drill.md)
