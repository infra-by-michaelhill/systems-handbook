---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - service-architecture/foundations.md
  - distributed-systems/consistency-models.md
---

# Sharding, Discovery, and Config

## Key Questions
1. When should state be partitioned by hash, range, tenant, or topology?
2. How do shard maps, service discovery, and config distribution become hidden control planes?
3. What is the operational difference between moving traffic and moving ownership?
4. Why do discovery and config outages often manifest as application latency incidents first?
5. How do you rotate shard ownership safely without duplicate writers or black holes?
6. Which config changes require versioning, rollout, and rollback discipline equal to code changes?
7. How do you prevent one bad config push from becoming a fleet-wide outage?
8. What signals show skewed shard hot spots before they become pager noise?

## Mental Model
Once a system grows beyond one owner or one node, it needs a map: where data lives, where services are reachable, and which configuration is authoritative. Sharding, discovery, and config are all mapping systems. They look like metadata, but operationally they are control planes. When these maps are stale, inconsistent, or rolled out unsafely, the data plane continues to run with the wrong assumptions and fails in confusing ways.

## Control Flow / Architecture
Typical control flow:

1. Client or service resolves destination:
   - shard map
   - service discovery entry
   - config bundle or feature policy
2. Request is routed to an owner or replica set.
3. Ownership or config may change:
   - resharding
   - rollout
   - failover
4. Clients refresh and converge over time.

Operational distinctions:
- **Routing** moves traffic.
- **Ownership** moves authority.
- **Config** changes behavior.

Incidents happen when those three move on different timelines.

## Internal Mechanics
### Sharding
Common schemes:
- hash sharding
- range sharding
- tenant sharding
- topology-aware placement

Tradeoffs:
- hash spreads load but makes range scans expensive
- range preserves locality but creates hot keys and rebalance events
- tenant shards isolate noisy neighbors but can waste capacity

### Discovery
Discovery mechanisms usually provide:
- endpoint set
- health or readiness state
- sometimes locality or zone hints

Failure patterns:
- stale endpoints after rollout
- control-plane lag during rapid churn
- health checks that mark gray-failing nodes healthy

### Config distribution
Config can be:
- baked into deploy artifact
- pulled dynamically from control plane
- watched and applied live

Live config is powerful but dangerous. It needs:
- schema validation
- change review
- staged rollout
- rollback path
- observability on applied version, not only intended version

### Ownership transfer
Safe ownership movement needs:
- fencing or lease transfer
- replay/catch-up semantics
- read/write serving rules during transition
- explicit convergence checks

Without those, resharding and failover become split-brain incidents wearing different names.

### Hot spotting and skew
Shards rarely fail uniformly. Watch for:
- key skew
- tenant concentration
- topology concentration
- configuration causing sticky routing to a subset of backends

## Operational Relevance
- Metadata systems are often the first thing to harden in mature platforms because they silently bound every other service.
- Discovery and config rollouts deserve the same discipline as application rollouts.
- AI and HPC systems depend heavily on metadata correctness for model routing, cluster membership, queue ownership, and topology-aware placement.
- Resharding plans should be judged by recovery and rollback mechanics, not only steady-state balance.

## Debugging / Failure Scenarios
### Scenario: only some clients fail after rollout
- Likely stale discovery or partial config convergence.
- Check:
  - applied config version by instance
  - client cache TTL
  - endpoint set differences by zone

### Scenario: one shard saturates while average load looks fine
- Hot-key or placement skew.
- Inspect:
  - per-shard traffic and latency
  - tenant distribution
  - recent config or routing changes

### Scenario: resharding caused duplicates and misses
- Ownership transfer lacked fencing or transition rules.
- Validate:
  - shard-map version changes
  - dual-writer windows
  - replay or catch-up completion

## Observability
- per-shard traffic, latency, and error rate
- shard skew and hottest key or tenant concentration
- discovery update lag and endpoint set size
- intended config version versus applied config version
- ownership transition duration and failure count
- cache TTL hit rate for discovery/config clients

High-signal views:
- shard heat map
- config rollout convergence over time
- endpoint churn versus request failure rate

## References
- [service-architecture/foundations.md](foundations.md)
- [distributed-systems/consistency-models.md](../distributed-systems/consistency-models.md)
- [distributed-systems/replication.md](../distributed-systems/replication.md)
- [cloud-infrastructure/aws-core.md](../cloud-infrastructure/aws-core.md)
- [orchestration/kubernetes-control-plane.md](../orchestration/kubernetes-control-plane.md)

## Labs
- Hands-on extension: add a static shard map to [deadline-budget-lab.md](labs/deadline-budget-lab.md) and force one shard to be slow; measure how quickly you can detect skew.
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Design prompt: document one config or discovery source in your environment that currently has production blast radius and describe the rollback path in exact steps.
