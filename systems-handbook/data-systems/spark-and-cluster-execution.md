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
  - compute-platforms/foundations.md
---

## Key Questions
1. What is the control-plane difference between the Spark driver, cluster manager, executors, jobs, stages, and tasks?
2. Why does one skewed partition turn into long-tail task latency and cluster underutilization?
3. When do shuffle and spill dominate runtime more than pure compute?
4. Why can dynamic allocation improve one workload and destabilize another?
5. What does executor loss mean for cached state, shuffle files, and task retries?
6. How do you distinguish scheduler pressure, shuffle pressure, and sink pressure in a slow Spark job?
7. Why is file layout part of Spark performance engineering, not just storage hygiene?
8. When is Spark the wrong execution engine for a job shape?

## Mental Model
Spark is a distributed execution engine with a driver-owned control loop.

The driver turns logical work into:

- jobs
- stages
- tasks

Executors run tasks and may keep cached or shuffle-related data. The critical performance questions are usually not "is Spark fast?" but:

- how much data is shuffled?
- how balanced are the partitions?
- how much spills because memory is insufficient?
- what external system is the job waiting on?

## Control Flow / Architecture
### Cluster execution path
1. The driver connects to a cluster manager.
2. Executors are allocated on worker nodes.
3. The driver creates jobs in response to actions.
4. Jobs are divided into stages by shuffle boundaries.
5. Each stage is divided into tasks, often one per partition.
6. Tasks run on executors, reading data, computing, shuffling, spilling, and writing output.

### Main components
- driver:
  - planning, scheduling, and coordination
- cluster manager:
  - resource allocation
- executor:
  - task execution process on a worker node
- stage:
  - group of tasks separated by shuffle boundaries
- task:
  - unit of partition-scoped work

## Internal Mechanics
### Shuffle
Shuffle is where many Spark jobs become expensive.

It introduces:

- network transfer
- temporary disk I/O
- skew amplification
- stage boundaries and retry cost

The amount of shuffled data matters, but the distribution matters more. One oversized partition is enough to dominate end-to-end runtime.

### Spill
Spill happens when in-memory structures exceed available executor memory. The job may still succeed, but:

- task time rises
- disk I/O rises
- GC pressure and memory churn grow

Spill is a signal that data shape and memory budgeting are misaligned, not merely an implementation detail.

### Skew
Skew appears when one or a few partitions hold a disproportionate share of the work.

Symptoms:

- long-tail tasks
- low cluster utilization while one task still runs
- repeated retries on the same hot partition

### Dynamic allocation and resource sizing
Executor sizing is a workload choice. Too few large executors and too many small executors both create failure modes.

Dynamic allocation can help bursty jobs, but it can also:

- increase cold-start latency
- interact badly with external shuffle behavior
- cause storage or sink pressure to look like CPU starvation

### Cluster manager and data source interactions
Spark performance is shaped by:

- executor memory and cores
- input partitioning
- output file sizing
- remote storage throughput
- cluster-manager queueing and allocation policy

This is why Spark tuning rarely lives entirely inside one config file.

## Operational Relevance
- Shuffle, skew, and spill are the three fastest ways to understand why a distributed job is slow.
- File layout in object storage or lakehouse tables directly affects Spark planning and task balance.
- Spark failures often come from interaction with external systems: catalogs, object storage, sinks, or cluster queues.

## Debugging / Failure Scenarios
### Scenario: one Spark stage runs forever after most tasks finish
Check:

- skewed partition distribution
- one executor tied to a hot partition
- sink-local slowdown on one partition's output path

### Scenario: executors are busy but throughput is poor
Check:

- heavy spill
- excessive shuffle
- too-small files causing planning and task overhead
- external storage or sink throttling

### Scenario: job is slower after increasing parallelism
Check whether more partitions increased scheduler overhead, file-count overhead, or downstream pressure without improving balance.

## Observability
- stage duration and task duration distribution
- max versus median task time per stage
- shuffle read and write bytes
- spill bytes to memory and disk
- executor loss and executor runtime
- input records, output records, and output file count

## References
- Spark cluster mode overview: https://spark.apache.org/docs/3.5.6/cluster-overview.html
- Spark job scheduling docs: https://spark.apache.org/docs/3.5.7/job-scheduling.html
- Spark monitoring docs: https://spark.apache.org/docs/3.5.7/monitoring.html
- Spark configuration docs: https://spark.apache.org/docs/3.5.4/configuration.html

## Labs
- [Spark Shuffle Skew Incident Drill](./labs/spark-shuffle-skew-drill.md)
