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
---

## Key Questions
1. `kubectl drain` is hanging. Is the blocker PDB, unmanaged pods, local storage constraints, or long termination behavior?
2. A single-replica workload has `minAvailable: 1` PDB. What happens during node drain or rollout, and why does this create operational deadlock?
3. Cluster autoscaler added nodes but pods remain pending. Is the root cause scheduling constraints, daemonset overhead, volume topology, or node initialization lag?
4. Rolling update pods never become Ready. How do `maxSurge`, `maxUnavailable`, readiness probes, and progress deadlines interact?
5. HPA is oscillating every few minutes. Which stabilization windows and metric choices reduce flapping?
6. In a 3-member etcd cluster, one node fails. What is still safe, and when do you cross into quorum-loss outage?
7. What version skew is supported between API server and kubelet, and what risks appear during prolonged skew?
8. Which failures are mitigated by PDB and which are not (node crash, OOM kill, preemption, control-plane outage)?

## Mental Model
Reliability in Kubernetes is policy-driven graceful degradation under failure.

- Availability is governed by rollout, disruption, and scheduling policy.
- Recovery speed depends on controller loops, node health, and storage/network constraints.
- Control-plane health gates convergence; node-plane health gates execution.

Key principle: many outages are self-inflicted by policy conflicts.

- PDB too strict for replica count.
- Upgrade/drain pacing incompatible with readiness behavior.
- Autoscaling policy assumes schedulable pods that are constrained by affinity/storage.

## Control Flow / Architecture
### Disruption and drain path
1. Node cordon marks node unschedulable.
2. Drain uses Eviction API to remove pods safely.
3. Eviction respects PDB constraints where applicable.
4. Replacement pods schedule elsewhere if feasible.
5. Node is emptied for maintenance/termination.

### Rolling update path
1. Deployment controller creates new ReplicaSet.
2. New pods created up to `maxSurge`.
3. Old pods removed up to `maxUnavailable` as readiness allows.
4. Progress tracked; rollout may pause/fail if readiness never achieved.

### Autoscaling loops
- Cluster Autoscaler (CA): scales nodes based on unschedulable pods and node utilization.
- Horizontal Pod Autoscaler (HPA): scales replica count from metrics.

These loops interact and can conflict under poor request sizing or unstable metrics.

## Internal Mechanics
### PodDisruptionBudget semantics
- `minAvailable`:
  - Minimum healthy pods that must remain during voluntary disruption.
- `maxUnavailable`:
  - Maximum pods allowed unavailable during voluntary disruption.

PDB scope limits:

- Applies to voluntary disruptions (evictions, drains, controlled rollouts).
- Does not prevent involuntary disruptions (node crash, OOM, kernel panic, preemption outside eviction path).
- Example: a 3-replica workload with `minAvailable: 2` allows one eviction at a time; a 1-replica workload with `minAvailable: 1` allows none and deadlocks every drain.

Deadlock pattern:

- Replica count too low for PDB threshold (for example 1 replica with `minAvailable: 1`).
- Drain and rollout cannot evict any pod.

### Rolling update mechanics
Key parameters:

- `maxSurge`: extra pods above desired count during rollout.
- `maxUnavailable`: old pods allowed down during replacement.
- `terminationGracePeriodSeconds` defaults to `30s`, so rollout policy that assumes instant exit is already mismatched with Kubernetes defaults.
- Probe timing matters too: a liveness probe using common defaults like `periodSeconds: 10` and `failureThreshold: 3` takes about `30s` to kill a stuck container before restart and rescheduling cost.

If new pods never become Ready:

- Rollout stalls.
- Old ReplicaSet may remain serving depending policy.
- `progressDeadlineSeconds` eventually marks rollout as failed.

### Node cordon and drain behavior
Drain excludes DaemonSet pods by default behavior unless forced options are used.

Common blockers:

- PDB violations.
- Pods without controllers (bare pods).
- Pods using local-only data needing explicit override.
- Long termination grace/preStop delays.

### Cluster autoscaler behavior
Scale-up trigger:

- Pods unschedulable for resource-fit reasons that new nodes could satisfy.

Scale-down trigger:

- Low utilization plus safe-to-evict conditions and disruption safety checks.

Conservative by design:

- Avoids unsafe evictions.
- Avoids oscillation and costly churn.

Pending pods after scale-up often mean non-capacity constraints:

- Node affinity/taints.
- Volume zone mismatch.
- Pod requests larger than any node shape.
- Device plugin/resource initialization delays.

### HPA mechanics and flapping
HPA loop:

1. Read metrics from metrics pipeline.
2. Compute desired replicas from target utilization/value.
3. Apply scale with stabilization/cooldown rules.

Flapping causes:

- Noisy metrics.
- Aggressive targets with short windows.
- Slow-start workloads where capacity arrives after metric spikes pass.

Mitigations:

- Increase stabilization windows.
- Use appropriate custom metrics and smoothing.
- Tune request sizing to align utilization signals with real saturation.

### etcd reliability mechanics
Quorum math:

- 3 members tolerate 1 failure.
- 5 members tolerate 2 failures.

Operational symptoms under stress:

- Elevated API write latency.
- Controller and scheduler lag.
- Watch delay and stale state propagation.

Backup/restore:

- Regular verified snapshots.
- Restore drills into isolated control-plane environment.
- Clear runbook for member replacement and certificate/endpoint alignment.

### Upgrade reliability
Recommended order:

1. Control plane components.
2. Node pools/kubelets.

Respect version skew policy between API server and kubelet.

Upgrade risk areas:

- Deprecated APIs removed in target version.
- Admission/webhook compatibility.
- CRD conversion and controller compatibility.

Strategy choice:

- In-place rolling for controlled risk and smaller footprint.
- Blue/green clusters for high assurance and fast rollback at higher operational cost.

### Failure taxonomy in Kubernetes operations
- API server outage:
  - New API operations fail; existing pods may continue.
- etcd quorum loss:
  - Control plane cannot make consistent progress.
- Node NotReady:
  - Workloads may continue briefly; controllers eventually evict/reschedule based on timeouts and policies.

## Operational Relevance
- Reliability outcomes are mostly predictable from configured disruption and scaling policies.
- PDB, readiness probes, and rollout settings should be designed together, not independently.
- Drain runbooks must include explicit handling for stateful and singleton workloads.
- Autoscaler effectiveness depends on truthful resource requests and scheduler constraints.

Practical command set:

```bash
kubectl get pdb -A
kubectl describe pdb <name>
kubectl drain <node> --ignore-daemonsets --delete-emptydir-data
kubectl get deploy -A -o wide
kubectl rollout status deploy/<name>
kubectl get events --sort-by=.lastTimestamp
kubectl get hpa -A
kubectl top pods -A
```

## Debugging / Failure Scenarios
### Scenario: drain hangs indefinitely
1. Identify blocking pods and eviction errors.
2. Check PDB availability calculations.
3. Find unmanaged pods requiring manual deletion/owner assignment.
4. Check termination grace and preStop hook durations.

### Scenario: autoscaler adds nodes but pending remains
Likely causes:

- Affinity/taint mismatch.
- Storage topology constraints.
- Extended resource/plugin not ready.
- Pod request shape exceeds node type.

### Scenario: rollout stuck
Likely causes:

- New pods failing readiness/liveness.
- Startup dependencies unavailable.
- Insufficient surge/unavailable settings for current capacity.

Actions:

- Inspect ReplicaSet and pod events.
- Pause or rollback rollout if error budget risk is high.
- Fix readiness criteria and dependency gating.

### Scenario: etcd member loss in 3-node cluster
State:

- Cluster remains operational with 2/3 quorum.
- No further failures tolerated.

Actions:

- Replace failed member quickly.
- Validate snapshot freshness.
- Investigate root cause (disk, network, resource starvation) before declaring recovered.

### Scenario: HPA oscillation
Actions:

1. Inspect scale events and metric volatility.
2. Increase stabilization windows.
3. Review request/limit calibration.
4. Consider queue-length or workload-specific custom metrics.

## Observability
- Disruption/rollout:
  - Eviction success/failure rates.
  - Drain duration percentile.
  - Rollout completion time and failure rate.
- Availability:
  - Pod readiness availability by workload.
  - Restart and crashloop rates.
- Autoscaling:
  - Pending pod age distribution.
  - CA scale-up/scale-down decisions and reasons.
  - HPA desired vs current replicas and scaling events.
- Control plane:
  - API server latency/error rates.
  - etcd quorum health, leader changes, fsync latency.
- Node lifecycle:
  - NotReady frequency/duration.
  - Node replacement time to schedulable-ready state.

SLI examples:

- P95 pod startup latency.
- P95 drain completion time for eligible nodes.
- Deployment rollout success within target window.
- Failure-adjusted workload availability.

## References
- PodDisruptionBudget docs: https://kubernetes.io/docs/tasks/run-application/configure-pdb/
- Node drain and eviction docs.
- Deployment rolling update docs.
- Cluster Autoscaler design and FAQ.
- Horizontal Pod Autoscaler docs.
- etcd operations and disaster recovery guides.
- Kubernetes version skew and upgrade policy docs.
- KEDA docs for event/custom metric autoscaling.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Reliability on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Reliability is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Reliability is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
