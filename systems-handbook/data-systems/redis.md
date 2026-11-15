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
1. Why can one slow Redis command stall every client even when CPU usage looks low on average?
2. What does it mean operationally that Redis is single-threaded for command execution but can use threads for I/O?
3. Why are newly written keys getting evicted under `allkeys-lru`, and what does that say about working-set size?
4. How do RDB snapshots and AOF durability differ in latency impact, crash recovery, and data-loss window?
5. When should you use Redis Cluster and when is Sentinel the correct HA model instead?
6. Why is `KEYS *` dangerous in production, and what replaces it?
7. What happens when a failover or full sync collides with a large dataset and constrained memory?
8. How do large values and large result sets break Redis latency even if per-command complexity looks small on paper?
9. What kinds of application logic become unsafe once keys span multiple cluster hash slots?
10. How do you tell whether Redis is being used as a cache, a queue, or an accidental primary database?

## Mental Model
Redis is an in-memory data-structure server optimized for very low latency by keeping the command execution path simple:

- one thread executes commands against shared state
- data lives in memory first
- persistence and replication are secondary paths with their own latency costs

That design is why Redis feels fast and why a small number of bad commands, oversized values, or persistence events can dominate tail latency.

## Control Flow / Architecture
### Command path
1. Client sends command over TCP.
2. Redis parses the command and queues it on the event loop.
3. Main execution thread mutates or reads in-memory structures.
4. Response is written back to the client.
5. Persistence or replication side effects happen depending on configuration.

### Persistence path
- RDB:
  - parent forks child
  - child writes point-in-time snapshot
- AOF:
  - write commands appended to log
  - fsync behavior controls durability/latency tradeoff
  - rewrite compacts the append log

### HA and sharding path
- Sentinel:
  - monitor and fail over a single-primary topology
- Cluster:
  - shard keys across 16384 hash slots
  - each node owns a slot range and redirects clients when needed

## Internal Mechanics
### Data model and encodings
Redis keys map to typed values:

- String
- List
- Hash
- Set
- Sorted Set
- Stream

Redis uses compact internal representations for small objects and upgrades them as values grow. The exact encoding details evolve across versions, but the operational truth is stable:

- many small objects are memory-efficient
- a few very large objects create latency and fragmentation risk

### Single-threaded command execution
The main thread serializes command execution, which avoids internal locking complexity. It also means:

- one expensive command delays all other clients
- latency spikes often come from a small number of pathological commands

Redis can use I/O threads for network read/write, but command semantics still bottleneck on the main execution path.

Useful calibration points:

- healthy small `GET` and `SET` operations are often in the `~0.1-0.5 ms` range on a warm in-memory dataset
- one pathological command is enough to stall every other client because command execution still serializes through the main thread

### Memory and eviction
When `maxmemory` is hit, Redis follows the configured eviction policy.

Common policies:

- `noeviction`
- `allkeys-lru`
- `allkeys-lfu`
- `volatile-lru`
- `volatile-ttl`

Important nuance:

- Redis LRU is approximate, not a perfect global ordering

If hot keys are being evicted, the usual meaning is:

- the working set no longer fits
- memory pressure is too high
- object sizes or TTL strategy are wrong

If the application keeps saying "Redis evicted something we just wrote," the real question is usually whether the working set still fits, not whether the eviction algorithm is broken.

### RDB and AOF tradeoffs
RDB:

- lower steady-state write overhead
- fast restore
- greater potential data-loss window between snapshots
- `fork()` can cause latency spikes on large memory footprints

AOF:

- finer-grained durability
- larger write path overhead depending on `appendfsync`
- slower recovery
- periodic rewrite required to control file growth

Operational anchors:

- `appendfsync everysec` is a common compromise because it bounds the likely loss window to about `~1 second` while avoiding `always`-mode latency costs
- `KEYS *` over a keyspace on the order of `~1M` keys can easily block the server for around `~1 second`, which is enough to look like a fleet incident
- `fork()` for persistence on a dataset around `~10 GB` can take tens of milliseconds even before copy-on-write pressure inflates memory use

Real deployments often choose:

- RDB only for cache-like data
- AOF or mixed durability mode for stronger persistence requirements

### Replication and failover
Replica sync can happen incrementally or via full resynchronization.

Full sync is expensive because:

- parent may fork
- dataset transfer is large
- replica load and network traffic spike

Sentinel provides quorum-based primary promotion for non-clustered Redis.

Use Sentinel when:

- you want one writable primary with replicas
- the dataset fits one primary node

Use Cluster when:

- you need horizontal write or memory scaling

Cluster is not just "Sentinel plus sharding." It changes key-placement, transaction, and multi-key semantics.

### Cluster slot mechanics
Redis Cluster hashes keys into slots `0..16383`.

Operational consequences:

- multi-key operations need colocated keys or hash tags
- rebalancing moves slot ownership across nodes
- clients must follow `MOVED` and `ASK` redirections

If the application assumes arbitrary cross-key atomicity, Cluster is often the wrong model.

### Performance failure modes
High-frequency causes of Redis incidents:

- `KEYS` or huge `SCAN` misuse
- large `LRANGE` or `SMEMBERS` result sets
- slow Lua scripts
- oversized values or hot keys
- connection proliferation
- RDB fork pauses or AOF rewrite stalls
- full sync after failover or network flap

Redis usually tells you about these failures through latency, not correctness, until memory pressure or failover makes them correctness issues too.

## Operational Relevance
- Redis should be treated as memory infrastructure with persistence features, not a free general-purpose durable database.
- Eviction policy is part of product behavior:
  - when Redis evicts, the application semantics change.
- Failover and persistence settings directly trade latency for durability.
- Cluster adoption should be driven by keyspace and access-pattern fit, not by generic "we need HA."

Useful commands:

```bash
redis-cli INFO memory
redis-cli INFO persistence
redis-cli INFO replication
redis-cli LATENCY LATEST
redis-cli SLOWLOG GET 20
redis-cli MEMORY DOCTOR
redis-cli --cluster check 127.0.0.1:7000
```

## Debugging / Failure Scenarios
### Scenario: p99 spikes every minute
Likely causes:

- RDB snapshot fork and write
- AOF fsync or rewrite
- periodic background task or Lua script

Check:

1. `INFO persistence`
2. `LATENCY LATEST`
3. `SLOWLOG`
4. host memory and fork time

Concrete failure signature:

- p99 spikes that line up with snapshot or AOF rewrite windows usually mean persistence tax, not random client behavior.

### Scenario: recently written keys evicted under `allkeys-lru`
Interpretation:

- the active working set exceeds memory budget
- LRU approximation plus churn is selecting young keys too

The fix is usually more memory, smaller objects, lower churn, or better cache admission strategy. It is rarely "Redis forgot what LRU means."

### Scenario: client uses `KEYS *` for cleanup
Why dangerous:

- full keyspace walk on main thread
- blocks unrelated traffic
- latency grows with total key count, not matched subset

Replacement:

- `SCAN` with bounded iteration
- or maintain an explicit secondary index / set of keys to clean

### Scenario: failover causes latency storm
Likely causes:

- replicas full-syncing from large primary
- client reconnect storm
- Sentinel or Cluster redirection churn

The remediation may be in client backoff and connection management as much as in Redis itself.

## Observability
- Latency and execution:
  - command latency percentiles
  - `SLOWLOG`
  - event-loop stalls
- Memory:
  - used memory
  - fragmentation ratio
  - evictions and expirations
  - top key/value size offenders if sampled externally
- Persistence:
  - RDB save duration
  - AOF rewrite duration
  - fsync pressure
- Replication and HA:
  - replica offset lag
  - full resync count
  - failover events
- Connection health:
  - connected clients
  - blocked clients
  - rejected connections

High-signal derived metrics:

- working-set miss pressure:
  - evictions correlated with cache hit-rate drop
- persistence tax:
  - p99 latency increase during snapshot or rewrite windows
- HA fragility:
  - number of failovers that triggered full sync rather than partial sync

## References
- Redis data types: https://redis.io/docs/latest/develop/data-types/
- Key eviction: https://redis.io/docs/latest/develop/reference/eviction/
- Persistence: https://redis.io/docs/latest/operate/oss_and_stack/management/persistence/
- Cluster: https://redis.io/docs/latest/operate/oss_and_stack/management/scaling/
- Sentinel: https://redis.io/docs/latest/operate/oss_and_stack/management/sentinel/
- Latency monitoring: https://redis.io/docs/latest/operate/oss_and_stack/management/optimization/latency/
- Redis command reference: https://redis.io/docs/latest/commands/

## Labs
**Hands-on Lab**
Load Redis with a bounded cache workload, then force memory pressure under `allkeys-lru` and observe hit rate, eviction count, and latency as the working set grows past memory. Compare RDB-on and RDB-off latency.

Validation criteria:
- You can explain why cache hit rate and eviction count changed together.
- You can identify whether the latency spike came from a command or a persistence event.

**Incident Drill**
Introduce a slow command or large-result request into a busy Redis instance and trace the resulting tail-latency impact through `SLOWLOG`, latency monitoring, and client symptoms.

**Design Prompt**
Design a Redis deployment for an AI control plane that needs request caching, leader-election state, and short-lived work queues. Decide what may be safely lost, what must persist, and whether the deployment should use Sentinel or Cluster.
