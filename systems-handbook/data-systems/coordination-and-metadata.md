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
  - distributed-systems/consensus.md
---

# Coordination and Metadata

## Key Questions
1. When should metadata live in a consensus-backed store instead of a relational database or object store?
2. Why are small coordination systems often more operationally critical than large data stores?
3. What makes leader election, locks, leases, and membership data safe or unsafe in production?
4. How do stale metadata and split ownership create outages with no obvious storage corruption?
5. Which workloads should never use a coordination system as a high-QPS transactional database?
6. How do watches, sessions, and ephemeral state fail under partitions or long GC pauses?
7. What metadata belongs in etcd or ZooKeeper, and what should remain elsewhere?
8. How do you debug systems that are “healthy” but all acting on inconsistent metadata versions?

## Mental Model
Coordination systems store small, high-value state: leaders, memberships, shard maps, config, locks, and task ownership. Their data volume is usually tiny, but their correctness requirements are severe because many other systems treat them as truth. The operational rule is simple: put only the metadata there that must be linearizable or lease-aware, and keep the data-plane workload out.

## Control Flow / Architecture
Common coordination patterns:

1. Client writes or updates metadata through a quorum-backed leader.
2. Followers replicate the log and apply it in order.
3. Clients read current state, watch for changes, or maintain a lease/session.
4. Other systems react by:
   - moving ownership
   - refreshing config
   - electing leaders
   - fencing stale actors

Critical paths:
- quorum write path
- lease renewal path
- watch delivery path
- snapshot and compaction path

## Internal Mechanics
### Good uses
- leader election
- shard or partition ownership
- service membership
- feature or routing metadata
- lock or lease coordination

### Bad uses
- large-object storage
- high-cardinality event ingestion
- unbounded watch fan-out
- heavy analytical or scan workloads

### Leases and sessions
Ephemeral ownership usually depends on:
- session heartbeat
- lease TTL
- server-side expiry

Useful calibration points:

- ZooKeeper session timeouts often land in the `~10-30 second` range
- etcd and ZooKeeper are both built for small values; values on the order of `~1 MB` are already large enough to deserve scrutiny, and etcd's default request-size ceiling is commonly around `1.5 MB`

Failure risks:
- long process pause causes false expiry
- network partition causes ambiguous ownership
- watch lag means some clients act on stale truth

### Watches and compaction
Watches are operationally powerful because they avoid polling, but they create sensitivity to:
- compaction windows
- slow consumers
- reconnection storms

Throughput reality:

- healthy coordination clusters can handle a surprising number of small writes, often on the order of `~10K-50K` writes per second on strong hardware, but that does not make them a good place for data-plane event firehoses

Systems that assume watches are infallible often fail after a control-plane disruption. Good clients treat watch streams as hints plus versioned reconciliation, not as the only truth path.

### Fencing
Any ownership transfer should include a fencing primitive:
- monotonic term or epoch
- compare-and-swap version
- lease token

Without fencing, old owners can keep writing after replacement and create duplicate or divergent state.

## Operational Relevance
- Metadata correctness often matters more than raw store throughput.
- Coordination stores are common hidden dependencies for schedulers, service discovery, Kubernetes, and control planes.
- Overloading a coordination system with the wrong workload creates outages far beyond the store itself.
- AI and HPC clusters rely on metadata for job ownership, cluster membership, and config; stale or split metadata there can waste large amounts of expensive compute.

Useful first-check commands:

```bash
etcdctl member list
etcdctl endpoint health
printf ruok | nc zk-host 2181
printf mntr | nc zk-host 2181
```

## Debugging / Failure Scenarios
### Scenario: control plane is up, but components disagree on leaders
- Check:
  - term or revision observed by each component
  - lease expiry timing
  - watch reconnects and missed compaction windows

### Scenario: lock service looks healthy but duplicate workers run
- Usually missing fencing or lease misuse.
- Validate:
  - whether lock ownership is tied to a session
  - whether downstream writes reject stale epochs

### Scenario: sessions keep expiring even though the store looks up
- Common causes:
  - long GC or process pauses
  - overloaded clients missing heartbeat windows
  - partitions where the client can still do some work but cannot renew its lease reliably

Treat recurring session expiry as an ownership-safety incident, not just a transient client timeout.

### Scenario: store latency spikes during rollout
- Common causes:
  - watch fan-out burst
  - compaction pressure
  - large metadata objects

## Observability
- quorum write latency
- leader changes and term churn
- lease renewal failures
- watch reconnect and compaction miss count
- object size and key-count distribution
- pending proposals or apply lag
- stale-revision errors in clients

High-signal evidence:
- current leader
- revision numbers by client
- lease TTL and renewal outcomes
- watch lag during incidents

## References
- [distributed-systems/consensus.md](../distributed-systems/consensus.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- [service-architecture/sharding-discovery-and-config.md](../service-architecture/sharding-discovery-and-config.md)
- [orchestration/kubernetes-control-plane.md](../orchestration/kubernetes-control-plane.md)
- etcd and ZooKeeper operational documentation

## Labs
- Design prompt: identify one metadata path in your environment that currently lacks fencing and explain exactly how duplicate ownership would present operationally.
