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
1. When should connection pooling live in the application, a database proxy, or both?
2. What kinds of reads may safely go to replicas, and which must never be routed off the primary?
3. Why does a cache reduce latency in one architecture and create correctness bugs in another?
4. How do you prevent a cache stampede from turning a small miss burst into a database incident?
5. Which database migrations are safe online, and which implicitly require a table rewrite or blocking lock?
6. How do you plan backup and restore around recovery time objective instead of just backup completion?
7. What is the right isolation boundary for multi-tenant data: rows, schemas, databases, or separate clusters?
8. Why is a "successful backup" meaningless until restore has been tested?
9. How do autoscaling application fleets create connection storms even when query rate per instance is modest?
10. What cross-cutting patterns belong in the app, the data tier, and the control plane respectively?

## Mental Model
Most database incidents are not caused by the core engine alone. They are caused at the boundaries:

- application connection behavior
- read-routing policy
- cache semantics
- schema change discipline
- restore readiness

Operational patterns are where correctness and operability either reinforce each other or quietly conflict.

## Control Flow / Architecture
### Request path with pooling and caching
1. Client or service obtains a pooled database connection.
2. Request optionally checks cache.
3. On miss or write, request hits primary or replica according to routing rules.
4. Response may populate or invalidate cache.
5. Metrics and pool state feed autoscaling and incident response.

### Schema change path
1. Migration code or tool proposes DDL/data change.
2. Pre-check determines lock, rewrite, and replication impact.
3. Change runs online, batched, or via shadow-copy strategy.
4. Application rollout shifts traffic to new schema assumptions.
5. Rollback or cleanup path removes compatibility scaffolding.

### Backup and restore path
1. Base backup or snapshot captured.
2. Incremental logs or WAL retained.
3. Restore pipeline reconstructs data to a target point.
4. Validation proves the restored system is usable.

## Internal Mechanics
### Connection pooling patterns
- Application-side pooling:
  - local reuse inside each service instance
  - simple and low latency
  - dangerous when autoscaling multiplies pool size across many instances
- Mid-tier proxy pooling:
  - PgBouncer, RDS Proxy, ProxySQL
  - centralizes connection management
  - adds another component, but protects the database from burst fan-in

Rule of thumb:

- if service replicas can scale faster than the database can absorb connections, add a proxy or strict global connection budgeting

### Read replica routing
Safe replica reads usually include:

- dashboards
- background analytics
- eventually consistent status views

Unsafe replica reads include:

- read-after-write paths
- uniqueness or inventory checks
- workflow steps that decide whether to emit another side effect

Replica routing is not a load-balancing trick. It is a correctness policy.

### Caching strategies
- Cache-aside:
  - app reads cache, falls back to DB, then populates cache
  - simple and common
- Write-through:
  - writes update cache and backing store synchronously
  - simpler reads, more write coupling
- Write-back:
  - cache accepts write then flushes later
  - fastest, highest correctness risk

Cache invalidation strategies:

- TTL-based
- explicit event-driven invalidation
- versioned keys
- probabilistic early expiry / single-flight locking to avoid stampedes

### Online migrations
Online change techniques vary by engine and change type.

Typical safe patterns:

- additive columns
- dual-read / dual-write transitions
- shadow table plus backfill plus cutover
- rate-limited background data migrations

Dangerous patterns:

- full-table rewrites during peak traffic
- incompatible schema changes without compatibility window
- "just run the DDL" on multi-hundred-GB tables

### Multi-tenant isolation
Common isolation levels:

- shared table with tenant ID
- separate schemas
- separate databases
- separate clusters or accounts

Tradeoff axes:

- blast radius
- noisy-neighbor risk
- operational overhead
- compliance and access-control complexity

Row-level security can help enforce tenant boundaries, but it does not eliminate the need to reason about backup, restore, and operational blast radius.

### Backup and restore
Backups are not one thing:

- logical dump:
  - portable, slower, schema-aware
- physical/base backup:
  - faster full-instance recovery
- point-in-time recovery:
  - reconstruct to a chosen moment using WAL or log archive

Recovery time depends on:

- freshness of base backup
- volume of logs to replay
- restore throughput
- time to validate the restored system

The restore path is the actual product. The backup artifact is just an input.

## Operational Relevance
- Connection storms are often caused by scaling policy, not query optimization failure.
- Replica routing belongs in application architecture review because stale reads are business-logic bugs.
- Cache design changes product semantics:
  - TTL is a consistency setting.
- Migration discipline determines whether schema evolution is routine or outage-prone.
- Restore testing is the only proof that backups are useful.

Useful questions before shipping:

1. What is the maximum real connection count at autoscale peak?
2. Which reads demand freshness?
3. What cache invalidation path exists besides waiting for TTL?
4. Which migration steps acquire strong locks or rewrite storage?
5. How long would it actually take to restore production?

## Debugging / Failure Scenarios
### Scenario: autoscaled app fleet overwhelms database with connections
Likely causes:

- each instance has its own large pool
- no proxy or global cap exists
- burst traffic scaled app replicas faster than DB can absorb backends

Response:

1. cap pool sizes immediately
2. add proxy pooling where appropriate
3. tie autoscaling and DB connection budgets together

### Scenario: stale replica read causes workflow duplication
Example:

- app writes job state to primary
- next step checks replica and does not see it
- duplicate job or duplicate billing event emitted

Fixing this after the fact is harder than admitting the read was freshness-sensitive and should never have hit a replica.

### Scenario: cache stampede on hot key
Symptoms:

- one hot object expires
- many callers miss at once
- database load surges

Mitigations:

- single-flight or mutexed recompute
- staggered expiry
- early refresh
- smaller blast radius in key design

### Scenario: migration stalls production
Likely causes:

- blocking lock
- table rewrite underestimated
- backfill too aggressive
- replica lag amplified by DDL/data churn

Treat schema changes as performance events, not only correctness events.

### Scenario: backup succeeded, restore still fails
Common causes:

- missing WAL/archive segment
- incompatible restore tooling
- hidden dependency not captured
- restore time far beyond RTO

Backup success without restore rehearsal is paperwork, not resilience.

## Observability
- Pooling:
  - client connections
  - server connections
  - wait time for pool checkout
- Replica routing:
  - read volume by target
  - replica lag
  - stale-read violations on freshness-sensitive paths
- Cache:
  - hit rate
  - fill rate
  - stampede indicators
  - eviction and expiration reasons
- Migrations:
  - lock wait time
  - rows backfilled per second
  - replica lag during migration
- Backup and restore:
  - backup duration and success
  - archive lag
  - restore rehearsal duration

High-signal derived indicators:

- connection-budget breach:
  - projected max backends from current autoscaling state
- cache correctness risk:
  - stale-serving duration for keys requiring stronger freshness
- restore readiness:
  - last verified restore age and measured RTO

## References
- Kleppmann, *Designing Data-Intensive Applications*.
- PgBouncer documentation: https://www.pgbouncer.org/
- PostgreSQL backup and restore: https://www.postgresql.org/docs/current/backup.html
- PostgreSQL continuous archiving and PITR: https://www.postgresql.org/docs/current/continuous-archiving.html
- Percona `pt-online-schema-change`: https://docs.percona.com/percona-toolkit/pt-online-schema-change.html
- `pg_repack`: https://reorg.github.io/pg_repack/
- Fontaine, *The Art of PostgreSQL*.

## Labs
**Hands-on Lab**
Take a small application with a local connection pool and a cache-aside layer, then load-test it while increasing service replica count. Measure where connection pressure and cache misses stop being independent problems.

Validation criteria:
- You can show the database failing from connection fan-in before query CPU is exhausted.
- You can explain which reads remain safe to serve stale.

**Incident Drill**
Run a mock migration that backfills a large table while traffic continues. Observe lock waits, replica lag, and cache invalidation side effects, then adjust the rollout plan.

**Design Prompt**
Design the operational data patterns for a SaaS AI platform with multi-tenant metadata, hot read paths, per-customer isolation requirements, and a strict restore-time objective. Explain pooling, replica routing, cache policy, migration discipline, and backup verification.
