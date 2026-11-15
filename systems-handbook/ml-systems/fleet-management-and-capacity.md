---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
  - sre/capacity-planning.md
---

# Fleet Management and Capacity

## Key Questions
1. How do you think about GPU fleet capacity in useful work delivered, not only installed accelerators?
2. What separates reserved headroom from waste in training and inference fleets?
3. How should heterogeneous GPU generations be exposed to users and schedulers?
4. Why do repair loops, warm pools, and failed jobs belong in capacity math?
5. How do you plan for new model launches without destroying existing tenants’ latency or throughput?
6. Which metrics prove the bottleneck is control-plane churn, not raw GPU shortage?
7. How should maintenance windows and hardware burn-in be represented in available capacity?
8. What is the right operating target for a fleet that must absorb both bursts and large training runs?

## Mental Model
AI infrastructure capacity is delivered work under constraints: good jobs completed, healthy inference requests served, and recovery time kept bounded. Installed GPUs are only the upper bound. Real capacity is reduced by topology mismatch, repair inventory, failed runs, cold-start overhead, maintenance windows, and control-plane churn. Fleet management is therefore a scheduling and reliability problem, not just a procurement problem.

## Control Flow / Architecture
Capacity loop:

1. demand forecast arrives by workload class
2. fleet manager classifies available hardware and reservations
3. scheduler or router places work by fit and policy
4. health system removes bad nodes or pools
5. usage and failure data feed back into forecasts and headroom policy

Useful capacity partitions:
- interactive inference
- batch inference
- training
- reserved debugging or incident headroom
- maintenance and burn-in pool

## Internal Mechanics
### Capacity classes
Model useful categories explicitly:
- GPU generation and memory size
- fabric capability
- locality and rack or zone placement
- tenant or security class

One “GPU pool” is rarely real at scale.

### Delivered capacity math
Useful first-order measures:
- installed GPU-hours
- allocatable GPU-hours
- delivered GPU-hours
- lost GPU-hours to failures, retries, and maintenance

For inference, analogous measures:
- provisioned tokens/s
- admitted tokens/s
- delivered tokens/s within SLO

### Headroom
Headroom is justified when it protects:
- incident recovery
- hot spare replacement
- large scheduled launches
- maintenance without tail collapse

Headroom is waste when:
- no class-specific need exists
- pools remain idle because control-plane mapping is poor
- reservations never convert into useful work

### Heterogeneity
Fleet heterogeneity creates:
- different memory envelopes
- different collective performance
- different serving fit by context length or batch shape

Expose heterogeneity clearly or the scheduler will create invisible performance variance.

### Repair and lifecycle effects
Fleet math must include:
- drain and quarantine rates
- firmware and image rollouts
- node burn-in
- recurrent bad actors
- cluster-level maintenance windows

Ignoring those produces chronically optimistic capacity plans.

## Operational Relevance
- Fleet management determines whether teams experience predictable service or constant contention.
- Explicit delivered-capacity accounting exposes where expensive hardware is actually lost.
- AI fleets need stronger capacity segmentation than general compute because workload fit depends heavily on memory, topology, and latency class.
- Capacity incidents are often caused by policy or lifecycle churn, not only shortage.

## Debugging / Failure Scenarios
### Scenario: utilization looks low but launches are blocked
- Usually shape or policy mismatch:
  - wrong hardware class
  - fragmentation
  - insufficient warm capacity
  - maintenance drains

### Scenario: training jobs restart often and fleet feels full
- Capacity is being burned by instability.
- Inspect:
  - restart rates
  - node recurrence
  - checkpoint and restore overhead

### Scenario: new model launch causes broad latency regressions
- Likely capacity reassignment or routing error, not pure model slowness.

## Observability
- allocatable versus delivered GPU-hours
- admitted versus delivered inference throughput
- pool saturation by class
- node drain and quarantine rate
- warm-pool availability
- restart and retry burn rate
- reservation utilization

High-signal views:
- delivered work versus installed fleet
- headroom consumption during incidents
- capacity lost to lifecycle and failure categories

## References
- [sre/capacity-planning.md](../sre/capacity-planning.md)
- [compute-platforms/resource-scheduling.md](../compute-platforms/resource-scheduling.md)
- [compute-platforms/cluster-lifecycle-and-provisioning.md](../compute-platforms/cluster-lifecycle-and-provisioning.md)
- [ml-systems/inference-control-plane.md](inference-control-plane.md)
- [cloud-infrastructure/cost-engineering.md](../cloud-infrastructure/cost-engineering.md)

## Labs
- Design prompt: define the delivered-capacity dashboard for your fleet, including exactly how you account for warm spares, bad nodes, retries, and maintenance windows.
