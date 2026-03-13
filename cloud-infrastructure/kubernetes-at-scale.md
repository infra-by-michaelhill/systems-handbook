---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - cloud-infrastructure/foundations.md
---

## Key Questions
1. The Cluster Autoscaler is not scaling up despite pending pods. What are the most common causes, and what is the quickest order to eliminate them?
2. Why does running more clusters reduce some risks while multiplying others?
3. How should GPU, CPU, system, and inference workloads be separated into node pools, and which policies enforce that separation?
4. When is Karpenter better than Cluster Autoscaler, and when is a fixed node-group model still the safer choice?
5. A Kubernetes upgrade must happen while 48-hour training jobs are running. What is actually possible without interruption?
6. Why can a namespace have unused GPU quota while its pods remain pending?
7. What do PodDisruptionBudgets protect, and what failures are completely outside their scope?
8. How do you tune autoscaling and consolidation without creating eviction churn?
9. Which signals show that you have a provisioning problem vs a scheduling-constraint problem?
10. How do you attribute Kubernetes cost by team or model workload without lying to yourself about idle capacity?

## Mental Model
Operating Kubernetes at fleet scale is a control-loop problem across three coupled systems:

- Scheduler:
  - decides whether a pod can fit.
- Provisioner:
  - decides whether new nodes should exist.
- Disruption controller:
  - decides when nodes and pods may be replaced or drained.

Most large-cluster incidents happen when those loops disagree. A pod can be valid from the scheduler's perspective, impossible from the provisioner's perspective, and blocked by disruption policy once it finally lands.

## Control Flow / Architecture
### Fleet control path
1. Workload definition declares requests, limits, affinity, tolerations, and disruption policy.
2. Scheduler attempts placement on existing nodes.
3. Unschedulable pods trigger Cluster Autoscaler or Karpenter.
4. Cloud provider creates or expands backing instances or node groups.
5. New node boots, joins cluster, installs required agents and device plugins.
6. Scheduler places pending pods if the node actually satisfies the constraints.

### Multi-cluster operating model
Teams run multiple clusters for:

- Blast-radius isolation.
- Environment separation.
- Geographic placement.
- Tenant or team isolation.
- Hardware segmentation, especially CPU vs GPU or training vs inference.

The tradeoff is duplicated control-plane, policy, upgrade, and observability work. Fleet count should be intentional, not accidental.

### Upgrade control path
1. Control plane upgraded first.
2. New node group or new node image created.
3. Workloads drained or migrated subject to PDB and job semantics.
4. Old nodes removed only after replacement capacity is healthy.

For long-running training jobs, the real upgrade plan is often "wait for jobs to finish on old pool while steering new work elsewhere," not "drain everything now."

## Internal Mechanics
### Multi-cluster rationale and cost
Multiple clusters buy down correlated failure and policy collision, but each cluster adds:

- Another control plane.
- Another add-on surface.
- Another upgrade calendar.
- Another observability and IAM boundary.

Use separate clusters when the failure domain or hardware policy truly differs. Do not create new clusters just to avoid namespace hygiene.

### Node pool and node group design
Separate node pools by workload behavior:

- System pool:
  - control add-ons, CNI, logging, autoscaler.
- CPU general pool:
  - preprocessing, APIs, services.
- GPU training pool:
  - long-running, checkpointable, often Spot-capable.
- GPU inference pool:
  - latency-sensitive, often On-Demand or committed baseline.

Typical controls:

- Labels:
  - selection and affinity.
- Taints:
  - keep general workloads off specialized nodes.
- Topology spread:
  - avoid replica concentration in one zone or node group.

Example GPU reservation pattern:

- Taint nodes with `nvidia.com/gpu=true:NoSchedule`
- Require matching toleration from GPU workloads

### Cluster Autoscaler mechanics
Cluster Autoscaler scales when a pending pod is unschedulable for a reason a larger node fleet could fix.

Common blockers:

- Pod requests exceed every node shape.
- Affinity, selectors, or taints do not match any scalable node group.
- Node group already at max size.
- Cloud quota or capacity shortage.
- Extended resource not modeled correctly, such as GPU device plugin not present after bootstrap.

Scale-down is conservative because it must prove pods can move safely.

### Karpenter vs Cluster Autoscaler
Cluster Autoscaler works from predefined node groups.

Strengths:

- Predictable shapes.
- Easier quota and budget reasoning.
- Simpler compliance review.

Karpenter provisions instances more directly from pod requirements.

Strengths:

- Less node-group sprawl.
- Faster adaptation to heterogeneous workloads.
- Better consolidation in dynamic fleets.

Tradeoff:

- More power in the provisioning layer means more need for clear policy, constraints, and spend guardrails.

### Upgrade strategies
Two useful patterns:

- Rolling node-group upgrade:
  - cheaper, smaller footprint, but constrained by current disruption policy and workload runtime.
- Blue-green node-group or cluster upgrade:
  - higher temporary cost, cleaner rollback, better for sensitive fleets.

For 48-hour training jobs, zero interruption is only possible if:

- Existing job nodes are left running until completion, or
- The workload supports checkpoint and clean resume.

Kubernetes alone does not make an in-flight GPU job magically survive node termination.

### PodDisruptionBudgets
PDBs protect against voluntary disruption:

- drain
- rollout
- controlled scale-down

They do not protect against:

- node crash
- kernel panic
- OOM kill
- preemption outside eviction path

Operationally:

- Training jobs often need permissive PDBs or job-aware drain policy.
- Inference services need enough replicas and PDB budget to preserve serving capacity during maintenance.

### ResourceQuota and LimitRange
- ResourceQuota:
  - caps namespace aggregate resource consumption.
- LimitRange:
  - sets default or bounded per-pod requests and limits.

Quota answers "may this namespace consume more?"
It does not answer "does a node exist right now that can run this pod?"

GPU pending pods under available quota usually indicate one of:

- insufficient cluster capacity
- wrong node selectors or tolerations
- missing device plugin
- additional CPU or memory request that prevents fit

### Cost optimization in large clusters
Reliable cost controls:

- Right-size requests.
- Keep node pools narrow enough for good packing but broad enough for capacity flexibility.
- Use consolidation carefully.
- Attribute both direct and idle cost by namespace, service, or team.

A team using zero pods on a cluster with expensive reserved GPU headroom is still consuming shared cost. Chargeback models must reflect that reality.

## Operational Relevance
- Large Kubernetes fleets fail at the boundaries between scheduler intent and cloud capacity reality.
- GPU fleets need explicit pool design:
  - without taints and labels, specialized nodes become expensive general-purpose nodes.
- Upgrades are workload-aware:
  - maintenance plans must account for training-job runtime and checkpointability.
- Cost control requires both technical and organizational policy:
  - request hygiene, autoscaling behavior, and chargeback must all align.

Useful commands:

```bash
kubectl get nodes -L eks.amazonaws.com/capacityType,node.kubernetes.io/instance-type
kubectl describe pod <pending-pod>
kubectl get events --sort-by=.lastTimestamp
kubectl get pdb -A
kubectl top nodes
kubectl top pods -A
```

## Debugging / Failure Scenarios
### Scenario: pending pods but no scale-up
Check in this order:

1. Is the pod unschedulable for fit or for policy?
2. Does any node pool or provisioner match the pod's selectors, tolerations, and resource shape?
3. Is the node group maxed out or quota-constrained?
4. Are new nodes joining but remaining unready because bootstrap or device plugins fail?
5. Is the pod requesting an extended resource that autoscaler logic cannot satisfy from current templates?

If step 2 fails, autoscaling is behaving correctly. The workload has described an impossible node.

### Scenario: all GPU nodes full, new GPU pod pending, no new nodes appear
Common reasons:

- GPU node group has reached maximum size.
- Provisioner constraints exclude the required instance family or zone.
- Pending pod also needs CPU, memory, or local storage unavailable on the GPU shape.
- Device plugin is absent, so the control plane model of schedulable GPUs is wrong.

Do not assume "pending GPU pod" means "add GPU node." Read the full scheduling reason.

### Scenario: Kubernetes 1.x upgrade with 48-hour jobs and no interruption target
Possible approaches:

- Freeze scheduling of new long jobs to old pool.
- Create new pool or cluster at target version.
- Let existing jobs finish undisturbed.
- Migrate only new jobs to the upgraded capacity.

What is not possible:

- draining active GPU job nodes with no checkpointing and expecting zero interruption

### Scenario: namespace has GPU quota left but pods are pending
Interpretation:

- Quota is not the bottleneck.

Likely causes:

- no real node capacity
- wrong taint/toleration or affinity
- CPU or memory side constraints
- device plugin or node initialization issue

Quota answers admission budget, not placement feasibility.

## Observability
- Scheduling:
  - pending pod age distribution.
  - top unschedulable reasons.
  - scheduler latency and failed scheduling attempts.
- Provisioning:
  - node provision time.
  - nodes launched vs nodes ready.
  - autoscaler decisions and rejection reasons.
- Disruption:
  - drain duration.
  - eviction failures.
  - PDB violation pressure.
- Utilization and packing:
  - requested vs allocatable CPU, memory, and GPU.
  - idle GPU node hours.
  - namespace-level utilization and cost attribution.

High-signal derived metrics:

- Provisioning efficiency:
  - `ready_nodes / launched_nodes`
- Packing efficiency:
  - requested GPU / allocatable GPU
- Disruption friction:
  - p95 drain duration plus count of blocked drains

## References
- Amazon EKS Best Practices: https://aws.github.io/aws-eks-best-practices/
- Cluster Autoscaler on AWS: https://docs.aws.amazon.com/eks/latest/best-practices/cas.html
- Karpenter documentation: https://karpenter.sh/
- Kubernetes Pod Disruption Budgets: https://kubernetes.io/docs/tasks/run-application/configure-pdb/
- Kubernetes Resource Quotas: https://kubernetes.io/docs/concepts/policy/resource-quotas/
- Kubernetes Limit Ranges: https://kubernetes.io/docs/concepts/policy/limit-range/

## Labs
**Hands-on Lab**
Build two node pools in a test cluster: one general CPU pool and one tainted GPU pool. Deploy a mix of workloads, then intentionally create a pending pod by mismatching selectors and tolerations. Observe the scheduler reason, then fix the policy and watch autoscaling converge.

Validation criteria:
- You can force and then resolve an unschedulable condition without changing the application image.
- The final placement respects the intended node-pool boundaries.

**Incident Drill**
Create an upgrade deadlock: an inference deployment with too few replicas and an overly strict PDB blocks node drain. Diagnose why the drain stalls, then change the workload and disruption policy so maintenance can proceed without dropping below minimum capacity.

**Design Prompt**
Design a fleet strategy for three Kubernetes clusters: training, shared platform services, and production inference. Explain why each cluster exists, how upgrades happen, how cost is attributed, and where Karpenter or Cluster Autoscaler is appropriate.
