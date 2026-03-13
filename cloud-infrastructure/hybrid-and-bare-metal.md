---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - cloud-infrastructure/foundations.md
  - compute-platforms/foundations.md
---

# Hybrid and Bare Metal

## Key Questions
1. When should a platform keep workloads in cloud, move them to bare metal, or operate both?
2. What operational problems appear only in hybrid environments?
3. How do identity, networking, storage, and observability change when one fleet is cloud-managed and the other is not?
4. Why do GPU and HPC workloads often force bare-metal decisions earlier than ordinary services?
5. How should image, config, and secret management work across hybrid infrastructure?
6. What is the failure boundary between cloud control planes and self-managed cluster control planes?
7. Which capabilities are hardest to keep consistent across hybrid environments?
8. How do you avoid building two unrelated platforms by accident?

## Mental Model
Hybrid infrastructure is one operating model stretched across different control boundaries. Cloud gives managed primitives and elastic capacity. Bare metal gives more control over topology, networking, and cost profile for steady high-performance workloads. The hard part is not deploying to two places. The hard part is keeping identity, config, observability, rollout, and capacity semantics coherent enough that operators can reason across them.

## Control Flow / Architecture
Hybrid platform layers:

1. common identity and trust model
2. image and config distribution
3. scheduling or placement policy
4. network connectivity and service discovery
5. telemetry and incident workflow

A good hybrid design makes those layers look consistent even when the underlying infrastructure differs.

## Internal Mechanics
### Why bare metal matters
Drivers:
- predictable GPU or fabric topology
- lower steady-state cost for long-running fleets
- control over firmware and BIOS baseline
- access to high-performance interconnects

### Hybrid failure boundaries
Cloud failure modes:
- managed service control-plane delay
- quota and capacity shortages
- service dependency behavior

Bare-metal failure modes:
- lifecycle and provisioning drift
- firmware and hardware instability
- self-managed control-plane outages

Operators need to know which failures are provider-bounded and which are fully self-owned.

### Common consistency points
Must align across environments:
- identity and role model
- artifact versioning
- configuration schema
- telemetry labels and dashboards
- rollout and rollback semantics

If each environment evolves its own patterns, hybrid turns into two platforms.

### Networking and data gravity
Hybrid designs must respect:
- WAN latency between sites
- checkpoint or dataset movement costs
- service discovery boundaries
- auth and secret distribution over separate trust domains

Many hybrid mistakes come from assuming control-plane consistency without accounting for data-plane physics.

## Operational Relevance
- Hybrid is often the practical path for AI and HPC teams that need both elastic cloud access and high-performance dedicated clusters.
- Platform consistency matters more than identical tooling; operators need the same decision model across both environments.
- Bare-metal lifecycle discipline is a prerequisite for any hybrid strategy that aims to feel coherent rather than custom per cluster.

## Debugging / Failure Scenarios
### Scenario: workload succeeds in cloud but fails on bare metal
- Check:
  - identity or secret distribution
  - driver/runtime boundary
  - topology assumptions
  - image drift

### Scenario: hybrid failover plan exists but never works cleanly
- Usually inconsistent control-plane semantics:
  - different config propagation
  - different service discovery
  - different auth or storage assumptions

### Scenario: observability is fragmented by environment
- Treat as a platform design failure, not a dashboard inconvenience.

## Observability
- workload placement by environment
- config and image version parity
- identity/auth failures by environment
- telemetry pipeline health across sites
- cross-environment latency and transfer cost
- capacity headroom in cloud versus bare metal

High-signal views:
- intended versus actual placement by environment
- environment-specific incident causes
- parity drift in config and artifacts

## References
- [cloud-infrastructure/aws-core.md](aws-core.md)
- [compute-platforms/cluster-lifecycle-and-provisioning.md](../compute-platforms/cluster-lifecycle-and-provisioning.md)
- [service-architecture/sharding-discovery-and-config.md](../service-architecture/sharding-discovery-and-config.md)
- [release-engineering/gitops.md](../release-engineering/gitops.md)
- [security/identity-and-access.md](../security/identity-and-access.md)

## Labs
- Design prompt: document one hybrid workload path you would trust in production, including identity, image source, config source, discovery, and rollback path across cloud and bare metal.
