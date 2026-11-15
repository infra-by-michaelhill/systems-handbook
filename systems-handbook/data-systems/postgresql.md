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
1. Why can a table keep bloating even though autovacuum is visibly running?
2. What do `xmin` and `xmax` actually mean for row visibility?
3. How does PostgreSQL turn random writes into durable commits without corrupting heap pages on crash?
4. When does `VACUUM` help, and when do you actually need `VACUUM FULL`, `pg_repack`, or `REINDEX CONCURRENTLY`?
5. How do you read `EXPLAIN ANALYZE` well enough to spot row-estimate error, wrong join choice, or missing index?
6. What anomalies can an application observe when it reads from an asynchronous standby?
7. What operational difference does synchronous replication make compared with asynchronous replication?
8. Why does too many client connections hurt PostgreSQL even before CPU looks saturated?
9. What happens as transaction ID wraparound approaches the emergency boundary?
10. How do you decide whether a query problem is planner error, storage bloat, or application access-pattern error?

## Mental Model
PostgreSQL is a durable B-tree-oriented relational engine built around:

- WAL for crash recovery
- MVCC for concurrent reads and writes
- background maintenance for reclaiming dead tuples
- a process-per-connection execution model

The database usually fails gradually before it fails catastrophically: dead tuples accumulate, plans drift, replicas lag, connections pile up, and only then does the service become obviously unavailable.

## Control Flow / Architecture
### Write path
1. Client sends statement inside or outside a transaction.
2. Executor finds target heap pages and index entries.
3. WAL records describing the change are generated.
4. Commit waits according to durability settings for WAL flush.
5. Dirty heap and index pages are written to data files later by background processes and checkpoints.

Crash-safety rule:

- WAL must reach durable storage before modified data pages are considered committed.

### Read and visibility path
1. Planner chooses scan and join strategy.
2. Executor reads heap and index pages via shared buffers and OS cache.
3. MVCC visibility rules decide which tuple version each statement may see.
4. Long-running transactions keep old row versions alive.

### Replication path
1. Primary writes WAL.
2. Standby receives WAL via streaming replication.
3. Standby replays WAL to data files.
4. Read-only traffic may hit standbys subject to replay lag.

## Internal Mechanics
### WAL and checkpoints
PostgreSQL uses write-ahead logging so changes can be replayed after crash.

Key ideas:

- each WAL record advances the LSN
- heap and index pages can be written later because WAL already preserves intent
- checkpoints bound recovery time by ensuring dirty pages are eventually flushed

Operational tradeoff:

- frequent checkpoints reduce crash-recovery window but can increase write pressure
- infrequent checkpoints smooth writes but make recovery and WAL retention larger

Useful calibration points:

- `shared_buffers` often starts around `~25%` of RAM in production tuning, then moves based on workload and page-cache behavior.
- checkpoint cadence is a real latency lever; when forced checkpoints rise, user-visible write jitter often follows.

### MVCC tuple versions
PostgreSQL does not update rows in place from a visibility perspective. It creates new tuple versions.

Important fields:

- `xmin`:
  - transaction that created the tuple version
- `xmax`:
  - transaction that deleted or superseded the tuple version

Readers decide visibility from snapshot rules, not from a single "current value" flag.

Operational consequence:

- updates and deletes leave dead tuples behind
- long transactions delay cleanup
- heap and indexes accumulate historical debris until vacuum catches up

### VACUUM and autovacuum
`VACUUM` reclaims dead tuple space for reuse and updates visibility metadata. It does not normally shrink the physical file on disk.

Autovacuum triggers based on:

- table size
- `autovacuum_vacuum_threshold`
- `autovacuum_vacuum_scale_factor`
- analyze thresholds for planner statistics

Operationally important default:

- the default `autovacuum_vacuum_scale_factor` is `0.2`, which means a `100M`-row table can accumulate on the order of `20M` dead tuples before scale factor alone says "vacuum now"

Bloat accumulates despite autovacuum when:

- write churn outruns cleanup
- autovacuum cost limits are too conservative
- long-running transactions pin dead tuples
- frozen-xid pressure changes autovacuum priorities

### Transaction ID wraparound
Transaction IDs are finite. If tuples become too old relative to freezing progress, PostgreSQL enters anti-wraparound protection.

Operationally:

- warnings appear well before the hard stop
- anti-wraparound vacuum becomes aggressive
- if the limit is reached, PostgreSQL prevents further writes to protect data integrity

The number to keep in your head is that transaction ID space is finite at about `2 billion` visible steps of age. You do not need exact freeze math during an incident, but you do need to recognize that wraparound pressure is not a theoretical cleanup issue once it starts surfacing in monitoring.

This is one of the few PostgreSQL failures where delayed maintenance can become a service-level emergency.

### B-tree indexes and bloat
Default PostgreSQL indexes are B-trees.

Good at:

- point lookups
- ordered scans
- range predicates

Pathologies:

- index bloat after heavy update/delete churn
- random-write amplification
- poor planner use when statistics are stale or predicates are nonselective

`VACUUM` cleans heap tuple visibility and dead index entries, but badly bloated indexes often need `REINDEX CONCURRENTLY` or online rebuild tooling.

### Query execution and `EXPLAIN ANALYZE`
Useful plan distinctions:

- sequential scan:
  - read table directly, good for large fraction scans
- index scan:
  - fetch heap tuples through index lookups
- index-only scan:
  - avoid heap fetch if visibility map allows
- bitmap heap scan:
  - collect many matching TIDs then visit heap efficiently

Join types:

- nested loop:
  - good with selective inner lookup and supporting index
- hash join:
  - good for medium/large equality joins with enough memory
- merge join:
  - good when both sides are sorted or cheaply sortable

The highest-signal comparison is often:

- estimated rows vs actual rows

Large mismatch means statistics, correlation, or predicate selectivity assumptions are wrong.

### Streaming and logical replication
Streaming replication:

- ships WAL bytes
- good for standby, failover, and hot reads
- async mode risks stale reads after primary commit
- sync mode increases write latency to reduce acknowledged-data loss risk

Logical replication:

- ships row-level changes
- good for version upgrades, selective replication, CDC, or cross-system feeds
- higher semantic flexibility, less direct physical fidelity

### Connection pooling and PgBouncer
PostgreSQL forks or manages a backend process per connection. Large connection counts consume memory and scheduler time even when queries are idle.

As a rough planning number, each connection often costs on the order of `5-10 MB` before query-specific memory such as `work_mem` turns a connection spike into a host-memory problem.

PgBouncer mitigates this by multiplexing client sessions onto fewer server connections.

Pooling modes:

- session:
  - safest, least efficient
- transaction:
  - common operational default for stateless applications
- statement:
  - highest reuse, but incompatible with multi-statement transaction assumptions

Connection saturation is frequently an application burst-control problem, not a database CPU problem.

## Operational Relevance
- MVCC makes read concurrency strong, but it turns cleanup into an always-on maintenance obligation.
- Planner quality depends on fresh statistics and realistic access patterns.
- Replica reads are an explicit consistency tradeoff:
  - stale data is not a replication bug if you chose async replay.
- Connection pooling is part of capacity management:
  - without it, autoscaling apps can DOS their own database.

Useful commands:

```sql
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum
FROM pg_stat_user_tables
ORDER BY n_dead_tup DESC
LIMIT 20;

SELECT pid, usename, state, wait_event_type, wait_event, query
FROM pg_stat_activity;

SELECT checkpoints_timed, checkpoints_req, checkpoint_write_time, checkpoint_sync_time
FROM pg_stat_bgwriter;

SELECT datname, age(datfrozenxid)
FROM pg_database
ORDER BY age(datfrozenxid) DESC;

EXPLAIN (ANALYZE, BUFFERS, VERBOSE) SELECT ...;
```

## Debugging / Failure Scenarios
### Scenario: 50M dead tuples, autovacuum still runs
Likely causes:

- autovacuum scale factor too high for table size
- long-running transaction prevents cleanup
- high update churn outpaces worker capacity
- index bloat persists even after heap cleanup

Check:

1. `pg_stat_user_tables`
2. long transactions in `pg_stat_activity`
3. autovacuum logs and worker cadence
4. table and index size growth over time

### Scenario: replica 15 minutes behind primary
Application-visible anomalies:

- user writes then immediately reads old data
- uniqueness or inventory checks on replica return stale answer
- background workers process obsolete state

The correct fix is usually routing or freshness policy, not telling the application team that replication is "mostly fine."

### Scenario: nested loop over huge inner table
Most common interpretation:

- planner expected few outer rows or selective inner lookup
- required inner-side index is missing or statistics are wrong

Confirm with:

1. `EXPLAIN ANALYZE` estimated vs actual rows
2. existing indexes on join predicates
3. `ANALYZE` recency and column skew

### Scenario: wraparound risk approaches emergency boundary
Actions:

1. identify old tables and blocking transactions
2. stop long-idle transactions
3. run targeted vacuum or emergency vacuum
4. protect write availability by resolving freeze backlog before hard stop

This is not a tune-later issue once warnings are active.

### Scenario: PgBouncer in statement mode with explicit transactions
What breaks:

- transaction state does not stay pinned to one backend connection
- `BEGIN ... COMMIT` semantics become invalid for session-local assumptions
- temp tables, prepared statements, or transaction-scoped settings misbehave

The pool mode must match the application protocol contract.

## Observability
- Storage health:
  - WAL generation rate
  - checkpoint time and frequency
  - heap and index size growth
- MVCC and vacuum:
  - dead tuples
  - autovacuum cadence
  - oldest transaction age
  - freeze age / wraparound risk
- Query behavior:
  - `pg_stat_statements` top total time and mean time
  - slow query percentiles
  - temporary file creation and sort spill
- Replication:
  - sent/write/flush/replay lag
  - replication slots and retained WAL
- Connection health:
  - active vs idle vs idle-in-transaction sessions
  - PgBouncer client/server pool occupancy

High-signal derived indicators:

- maintenance debt:
  - dead tuples plus index growth trend
- planner drift:
  - estimated/actual row error on top queries
- freshness risk:
  - percent of replica reads served beyond application tolerance

## References
- WAL introduction: https://www.postgresql.org/docs/current/wal-intro.html
- MVCC introduction: https://www.postgresql.org/docs/current/mvcc-intro.html
- Routine vacuuming: https://www.postgresql.org/docs/current/routine-vacuuming.html
- Monitoring statistics: https://www.postgresql.org/docs/current/monitoring-stats.html
- Warm standby and replication: https://www.postgresql.org/docs/current/warm-standby.html
- `pg_stat_statements`: https://www.postgresql.org/docs/current/pgstatstatements.html
- Suzuki, *The Internals of PostgreSQL*: https://www.interdb.jp/pg/
- PgBouncer documentation: https://www.pgbouncer.org/

## Labs
**Hands-on Lab**
Create a large PostgreSQL table, generate churn with updates and deletes, measure dead tuples and relation size, then compare `VACUUM ANALYZE` with a physical table rewrite. This should link directly to the section lab on table bloat and vacuum.

Validation criteria:
- You can explain why dead tuples fell before file size fell.
- You can distinguish heap reuse from physical shrink.

**Incident Drill**
Trigger rising replica lag while an application still reads from the standby. Decide which query classes can continue on the replica and which must be rerouted to primary.

**Design Prompt**
Design a PostgreSQL deployment for a multi-tenant control plane with high connection fan-in, read-heavy dashboards, and zero tolerance for duplicate billing events. Explain pooling mode, replica strategy, backup plan, and anti-wraparound controls.
