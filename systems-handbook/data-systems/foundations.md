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

## Key Questions
1. When should a system use a relational database, a key-value store, a log, or object storage instead of forcing one system to do all four jobs?
2. Which ACID property is actually under pressure when a team lowers isolation to improve throughput?
3. Why do B-tree engines usually win on predictable point reads while LSM engines usually win on heavy write ingestion?
4. What anomalies become possible when an application reads from an asynchronously replicated follower?
5. During a network partition, why does one storage system intentionally reject writes while another accepts conflicting writes?
6. How do single-leader, multi-leader, and leaderless replication differ operationally during failover and reconciliation?
7. When is eventual consistency acceptable, and when is it an application bug waiting to happen?
8. Why is "database is slow" usually the wrong first diagnosis compared with contention, storage-engine mismatch, or bad access pattern?
9. Which storage model best fits training checkpoints, event pipelines, online transactions, and ephemeral coordination state?
10. How do you reason about operational burden before you choose a data system?

## Mental Model
Storage systems are tradeoff machines across four axes:

- data model:
  - rows, keys, documents, columns, logs, objects
- access pattern:
  - point lookup, range scan, aggregation, append, stream replay
- consistency model:
  - strong, snapshot, eventual, quorum-based
- operational burden:
  - failover, compaction, vacuum, rebalancing, backup, repair

Choosing a database is mostly choosing which failures and constraints you are willing to own later.

## Control Flow / Architecture
### Generic data-system request path
1. Client issues read or write against a logical object: row, key, record, message, or object.
2. Query planner or request router determines which node, partition, or shard owns the operation.
3. Storage engine maps the request into pages, segments, memtables, or append logs.
4. Durability path persists intent to WAL, journal, or replicated log if required.
5. Replication layer decides when the operation is committed and visible elsewhere.
6. Read path returns from memory, cache, local index, quorum, or follower depending on consistency mode.

### Taxonomy and intended use
- Relational:
  - schema-enforced, transactional, join-capable
  - best for transactional integrity and rich query semantics
- Key-value:
  - simple point access, minimal query model
  - best for low-latency lookup and cache-like access
- Document:
  - flexible nested records with secondary indexing
  - best when records evolve faster than rigid schemas
- Columnar / analytics:
  - compressed scans over large datasets
  - best for offline analysis, poor fit for hot OLTP writes
- Streaming log:
  - ordered append with replay
  - best for event transport and decoupled consumers
- Object storage:
  - immutable large blobs and metadata
  - best for artifacts, checkpoints, and bulk datasets

No system is "general purpose" once scale, failure recovery, and operator burden are included.

## Internal Mechanics
### ACID as costed guarantees
- Atomicity:
  - all-or-nothing unit of change
  - implemented via WAL, undo, or transaction log semantics
- Consistency:
  - application and database invariants must hold before and after commit
  - often confused with "strong reads," but they are different ideas
- Isolation:
  - determines which partial effects of concurrent transactions can be observed
  - weaker levels permit anomalies for higher throughput
- Durability:
  - committed changes survive crash and restart
  - depends on actual flush and replication semantics, not just API wording

Isolation is usually the most operationally contested property because it directly trades correctness anomalies against throughput and lock contention.

### BASE vs ACID
BASE-style systems choose availability and partition tolerance over immediate global agreement:

- reads may be stale
- concurrent writers may create conflicts
- repair may happen later by merge, last-write-wins, or application logic

That is acceptable when:

- stale reads are tolerable
- operations are idempotent or mergeable
- the product can survive temporary divergence

It is dangerous when:

- correctness depends on uniqueness, inventory, or ordered financial state

### B-tree vs LSM engines
- B-tree:
  - in-place page updates plus WAL/journal
  - strong point and range-read behavior
  - suffers from page splits, random-write amplification, and bloat under churn
- LSM:
  - writes land in memory then flush to immutable sorted files
  - excellent write throughput and sequential disk usage
  - pays for that later through compaction and read amplification

Operational implication:

- B-tree systems usually ask you to manage vacuum, fillfactor, and index bloat.
- LSM systems usually ask you to manage compaction debt, tombstones, and disk amplification.

### Replication patterns
- Single-leader:
  - one authoritative writer, replicas follow
  - simplest operational model, easy to reason about, failover is explicit
- Multi-leader:
  - multiple writable leaders
  - higher write availability across sites, but conflict resolution becomes the real application logic
- Leaderless:
  - writes accepted by any replica subject to quorum rules
  - tolerates leader loss, but stale reads and conflict repair become normal operations

Replication is not just a topology decision. It changes what "write committed" means.

### CAP in operations
CAP matters when links are partitioned, not when the cluster is healthy.

- CP systems:
  - preserve a single authoritative order by refusing some operations without quorum
- AP systems:
  - preserve write availability by allowing divergence and reconciling later

The operational question is concrete:

- should the service return an error now
- or should it accept a value that may be rolled back, merged, or overwritten later

### Mapping systems to handbook use
- PostgreSQL:
  - transactional source of truth, strong relational semantics
- Redis:
  - cache, coordination, low-latency ephemeral state
- Kafka:
  - durable event log and decoupled pipeline backbone
- S3-compatible object storage:
  - large immutable artifacts and checkpoint repository

Systems fail when teams use one of these for the wrong job because it was already deployed.

## Operational Relevance
- Storage-engine choice predicts failure mode more reliably than vendor branding.
- Strong consistency is expensive, but repairing inconsistency in application code is usually more expensive.
- Read/write mix matters:
  - append-heavy and range-scan-heavy systems behave very differently under load.
- Replication mode determines your incident playbook:
  - failover, repair, reindex, compaction, vacuum, replay, or conflict resolution.

Useful first questions during design:

1. What is the dominant access pattern?
2. What anomalies are unacceptable?
3. What is the unit of durability and recovery?
4. Which operational tasks recur every week: vacuum, compaction, rebalancing, or backup verification?

## Debugging / Failure Scenarios
### Scenario: stale read causes user-visible bug
Likely causes:

- async replica read
- eventual-consistency store used as source of truth
- cache not invalidated
- consumer lag in a log-driven projection

The first question is not "why was the read stale?" It is "which layer promised freshness and did not actually provide it?"

### Scenario: write throughput collapses under moderate concurrency
Likely root causes differ by engine:

- B-tree:
  - lock contention, page splits, random I/O, bloated indexes
- LSM:
  - compaction debt, flush backpressure, read-modify-write overhead

You debug the storage engine you actually have, not the abstract word "database."

### Scenario: leader fails
Operational differences:

- single-leader:
  - fail over one node, protect against split-brain
- multi-leader:
  - service may stay writable, but conflict backlog rises
- leaderless:
  - service may stay writable if quorum remains, but consistency shifts

### Scenario: using queue or object store as database
Symptoms:

- application invents ad hoc transactions
- consumers need global ordering guarantees that do not exist
- object rename/update assumptions are wrong

When the application starts re-implementing indexes, locks, and multi-record atomicity, the store selection is usually wrong.

## Observability
- Workload shape:
  - reads vs writes
  - point lookups vs scans
  - transaction duration and concurrency
- Durability and replication:
  - WAL/journal rate
  - replica lag
  - compaction or vacuum backlog
- Capacity and storage-engine health:
  - disk usage growth
  - memory pressure
  - cache hit rate
  - queue depth and fsync latency
- Consistency exposure:
  - stale-read rate
  - conflict rate
  - rebalance or failover events

High-signal derived metrics:

- useful write throughput:
  - committed writes per second, not just accepted client requests
- maintenance debt:
  - vacuum lag, compaction backlog, under-replicated partitions
- correctness risk:
  - percent of reads served from stale path when freshness was required

## References
- Kleppmann, *Designing Data-Intensive Applications*.
- Petrov, *Database Internals*.
- Brewer, "Towards Robust Distributed Systems." https://people.eecs.berkeley.edu/~brewer/cs262b-2004/PODC-keynote.pdf
- Gilbert and Lynch, "Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant Web Services." https://doi.org/10.1145/564585.564601
- PostgreSQL documentation: https://www.postgresql.org/docs/current/
- Redis documentation: https://redis.io/docs/latest/
- Apache Kafka documentation: https://kafka.apache.org/documentation/
- Amazon S3 User Guide: https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html

## Labs
**Hands-on Lab**
Compare three data paths for the same workload sketch: transactional order write, high-rate append-only event stream, and multi-GB model checkpoint storage. For each, choose PostgreSQL, Kafka, Redis, or object storage and justify the choice using access pattern, consistency, and operational burden.

Validation criteria:
- You can explain why the wrong store would fail operationally, not just functionally.
- You can name the primary maintenance debt of the chosen store.

**Incident Drill**
Take one application bug caused by stale state and trace it through four possible layers: async replica read, cache, eventual-consistency store, or lagging stream projection. Identify which system actually owned freshness.

**Design Prompt**
Design a mixed data platform that uses PostgreSQL for transactional state, Kafka for events, object storage for artifacts, and a lakehouse table format for historical analytics. Explain where replay is safe, where freshness is required, and where metadata becomes a control-plane dependency.
Design the storage architecture for an AI platform that needs transactional metadata, distributed job coordination, event replay, and large checkpoint artifacts. Explain where each store sits, how data moves between them, and which consistency guarantees matter at each boundary.
