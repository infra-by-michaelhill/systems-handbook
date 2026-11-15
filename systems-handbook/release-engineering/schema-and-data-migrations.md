---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - release-engineering/foundations.md
  - data-systems/operational-patterns.md
---

# Schema and Data Migrations

## Key Questions
1. Why are schema changes often riskier than code deploys?
2. How do you design migrations that are forward-compatible, backward-compatible, and rollback-safe?
3. When should a migration be online, offline, dual-write, or backfilled asynchronously?
4. What does “expand and contract” actually protect against in production?
5. How do you prevent large backfills from becoming hidden load tests against critical databases?
6. What is the safe ordering between application rollout and schema rollout?
7. How do metadata or model-catalog changes fit the same migration discipline as relational schema changes?
8. Which signals show a migration is safe to continue to the next phase?

## Mental Model
Schema and data migrations change the meaning of persisted state. That makes them more dangerous than ordinary deploys because rollback is often asymmetric: code can go back quickly, but data writes may already have changed shape or semantics. Safe migrations therefore separate compatibility, backfill, and cleanup into phases instead of treating them as one transaction.

## Control Flow / Architecture
Safe migration path:

1. expand schema or metadata surface without breaking old readers
2. deploy code that can read old and new forms
3. backfill or dual-write as needed
4. validate convergence and load impact
5. switch read path if required
6. contract old schema only after old writers are gone

This same pattern applies to:
- relational columns and indexes
- Kafka topic or event schema changes
- model metadata catalogs
- shard-map or config-structure evolution

## Internal Mechanics
### Expand and contract
- expand:
  - add nullable column
  - add new topic field
  - add new metadata version
- contract:
  - remove old writes
  - delete old field or index
  - retire old readers

Skipping expand-and-contract makes rollback unsafe because mixed-version fleets are normal.

### Backfill strategy
Backfills should be:
- rate-limited
- resumable
- observable
- safe to rerun

Backfills compete with production traffic, so they need their own capacity and error budget.

### Dual-write and dual-read
Use when:
- old and new stores or schemas must coexist temporarily
- cutover needs validation

Risks:
- divergence
- write amplification
- operational confusion about source of truth

If dual-write exists, define exactly which store is authoritative during each phase.

### Rollback semantics
Rollback-safe means:
- old binaries can still run
- new writes do not break old readers
- cutover can pause without corrupting data

Many migration incidents happen because teams plan rollout, not rollback.

## Operational Relevance
- Migration discipline is required for reliable production change, not just for databases.
- AI and HPC platforms also migrate metadata catalogs, queue schemas, model registries, and checkpoint manifests.
- Backfills should be treated like production workloads with rate controls and monitoring.
- Schema work belongs inside release engineering because sequencing and rollback are the real risks.

## Debugging / Failure Scenarios
### Scenario: application deploy rolled back, but errors continue
- Likely migration incompatibility:
  - new data already written
  - old code cannot read it
  - dual-write divergence persists

### Scenario: migration looks healthy, then primary DB saturates
- Backfill or index build exceeded safe load envelope.
- Check:
  - migration QPS
  - lock behavior
  - replication lag

### Scenario: only some consumers fail after event-schema change
- Mixed-version compatibility bug, not random consumer fragility.

## Observability
- migration phase and progress
- migration-generated read/write QPS
- replication lag and lock wait
- dual-write divergence count
- old-reader and old-writer population
- rollback readiness signal
- cutover error rate and latency

High-signal views:
- application version versus schema version
- migration traffic versus production traffic
- compatibility errors by consumer version

## References
- [data-systems/postgresql.md](../data-systems/postgresql.md)
- [data-systems/kafka.md](../data-systems/kafka.md)
- [service-architecture/sharding-discovery-and-config.md](../service-architecture/sharding-discovery-and-config.md)
- [release-engineering/deployment-strategies.md](deployment-strategies.md)
- [sre/change-management.md](../sre/change-management.md)

## Labs
- Design prompt: write a migration plan for one real schema or metadata change using explicit expand, backfill, cutover, rollback, and contract phases.
