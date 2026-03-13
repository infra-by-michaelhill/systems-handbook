---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - orchestration/foundations.md
  - compute-platforms/cluster-lifecycle-and-provisioning.md
---

# Cluster Upgrades and Node Lifecycle

## Key Questions
1. What actually happens operationally during a Kubernetes cluster upgrade?
2. How do control-plane upgrades differ from node-image rotations?
3. Which workloads make node lifecycle especially risky, such as GPU jobs or storage-heavy services?
4. How do you drain safely when pods have long startup, large caches, or nontrivial shutdown logic?
5. What signals prove a cluster is ready for the next upgrade wave?
6. How do version skew and add-on drift create partial outages?
7. When should nodes be repaired in place versus replaced with fresh images?
8. How do you keep cluster upgrades from colliding with application rollouts?

## Mental Model
Cluster upgrades are controlled capacity replacement. The goal is not merely moving version numbers forward. The goal is to rotate control-plane and node state without losing admission capacity, network correctness, storage correctness, or workload trust. Every upgrade is a choreography among API server, controllers, kubelets, CNI, CSI, runtime, and workload behavior.

## Control Flow / Architecture
Typical upgrade sequence:

1. validate version skew and add-on compatibility
2. upgrade control plane
3. upgrade node pools or machine images in waves
4. drain and replace workloads
5. verify add-ons and workload health
6. continue to next wave or roll back

Node lifecycle phases:
- provision
- join
- serve
- cordon
- drain
- replace or repair
- delete or recycle

## Internal Mechanics
### Control plane versus node plane
Control plane changes affect:
- API behavior
- scheduling and reconciliation
- webhook and CRD compatibility

Node changes affect:
- kubelet/runtime behavior
- kernel and driver behavior
- CNI and CSI execution
- device plugins

Failures often come from skew at the boundary.

### Drain semantics
Drain safety depends on:
- PDBs and disruption budgets
- pod termination grace
- local cache or state warmup time
- workload checkpoint or reschedule behavior

GPU and long-running batch workloads need explicit drain handling. A generic `kubectl drain` can turn expensive running work into waste if checkpoint or eviction hooks are absent.

### Image rotation
Replacing nodes with fresh images is often safer than mutable repair because:
- rollback is clearer
- drift is reduced
- validation is easier

But replacement still needs:
- enough spare capacity
- topology awareness
- per-pool sequencing

### Add-on coordination
Upgrade-sensitive add-ons:
- CNI
- CSI
- ingress or gateway
- device plugins
- monitoring agents

An apparently successful cluster upgrade can still fail operationally if the add-ons are out of sync.

## Operational Relevance
- Upgrade quality is a measure of platform maturity.
- Node lifecycle discipline reduces long-lived drift and makes incident remediation faster.
- GPU and storage-heavy clusters need tighter upgrade planning because pod eviction cost is high.
- Cluster upgrades should be treated as capacity events, not only control-plane maintenance.

## Debugging / Failure Scenarios
### Scenario: cluster upgrade finished, but new pods fail only on new nodes
- Check:
  - node image drift
  - CNI and CSI versions
  - runtime and device plugin compatibility

### Scenario: drains take too long and rollout stalls
- Likely missing workload lifecycle design:
  - no checkpoint
  - large warm cache
  - overly strict disruption budget

### Scenario: control plane upgraded cleanly, but scheduler behavior changed unexpectedly
- Inspect:
  - versioned defaults
  - scheduler config
  - webhook and admission changes

## Observability
- upgrade wave progress
- nodes by lifecycle state
- drain duration and eviction failures
- workload restart and recovery time
- add-on version skew
- post-upgrade pod scheduling failures
- new-node versus old-node error and latency comparison

High-signal views:
- upgrade progress against spare capacity
- drain reasons and blockers
- new image health by node pool

## References
- [orchestration/kubernetes-control-plane.md](kubernetes-control-plane.md)
- [orchestration/kubernetes-reliability.md](kubernetes-reliability.md)
- [compute-platforms/cluster-lifecycle-and-provisioning.md](../compute-platforms/cluster-lifecycle-and-provisioning.md)
- [release-engineering/progressive-delivery.md](../release-engineering/progressive-delivery.md)
- [cloud-infrastructure/kubernetes-at-scale.md](../cloud-infrastructure/kubernetes-at-scale.md)

## Labs
- Design prompt: define the upgrade plan for one production cluster, including wave size, drain safety checks, add-on order, rollback gate, and spare-capacity requirement.
