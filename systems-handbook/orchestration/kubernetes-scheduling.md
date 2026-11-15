---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - orchestration/foundations.md
---

## Key Questions
1. A Pod is `Pending`. How do you prove whether the blocker is Filter stage rejection, queue backoff behavior, taints, or true resource shortage?
2. What is the practical difference between `requiredDuringSchedulingIgnoredDuringExecution` and `preferredDuringSchedulingIgnoredDuringExecution` during node churn?
3. Why do TopologySpread constraints fail to distribute replicas as expected when `labelSelector` or topology keys are wrong?
4. How does preemption choose victims, and why can preemption still fail to make a Pod schedulable?
5. Why does default Kubernetes scheduling deadlock gang-style jobs, and what mechanics do Volcano/YuniKorn add?
6. How are GPUs surfaced to the scheduler via device plugins, and what breaks with mixed GPU SKU pools?
7. Which score plugins optimize utilization vs fragmentation, and how should that differ for batch APIs vs distributed training?
8. How does scheduler queue design (`activeQ`, `backoffQ`, `unschedulableQ`) affect tail scheduling latency under bursty workloads?

## Mental Model
The scheduler is a constrained decision engine over dynamic cluster state.

- Filter stage asks: which nodes are feasible?
- Score stage asks: among feasible nodes, which is best by policy?
- Bind stage commits placement.

Scheduling correctness is feasibility; scheduling quality is policy alignment. Most production issues are quality failures (poor fit, fragmentation, unfairness), not correctness bugs.

The scheduler is eventually consistent with API state and continuously requeues unschedulable work. Queue dynamics matter as much as plugin logic.

## Control Flow / Architecture
### Scheduling cycle
1. Pop Pod from scheduling queue.
2. Run PreFilter and Filter plugins to produce feasible node list.
3. Run Score plugins on feasible nodes.
4. Normalize/weight scores and choose node.
5. Reserve/Permit hooks (if configured).
6. Bind Pod to node via API server.
7. PostBind and async bookkeeping.

Binding cycle can proceed asynchronously while next scheduling cycle starts.
Healthy clusters commonly schedule on the order of `~100-500` pods/sec, but heavy plugin chains, large node sets, and expensive affinity checks can reduce that sharply.

### Queue structure
- `activeQ`: pods ready for immediate scheduling attempt.
- `backoffQ`: recently failed pods delayed by exponential backoff.
- `unschedulableQ`: pods that failed feasibility and wait for cluster change signals.

Signals that requeue pods include node updates, pod deletions, resource availability changes, and periodic retries.

## Internal Mechanics
### Filter plugins and failure modes
Common filters:

- `NodeResourcesFit`: CPU/memory/extended resource checks.
- `NodeAffinity`: required node selector constraints.
- `PodTopologySpread`: skew constraints across domains.
- `InterPodAffinity/AntiAffinity`: co-location or separation constraints.
- `TaintToleration`: rejects nodes with untolerated taints.

Failure pattern: multiple soft constraints combine into zero feasible nodes, often misdiagnosed as pure capacity shortage.

### Score plugins and policy intent
Examples:

- `LeastAllocated`: prefer emptier nodes, can reduce immediate packing pressure.
- `MostAllocated`: pack nodes tighter, can reduce fragmentation for some workloads.
- `InterPodAffinity` score: encourages preferred colocation.
- `ImageLocality`: favors nodes already caching image layers.

Weights matter more than plugin presence. Misweighted scoring causes surprising placement despite passing filters.

### Affinity, anti-affinity, topology spread
- Required rules:
  - Hard feasibility constraints.
  - If unmet, pod remains unschedulable.
- Preferred rules:
  - Influence ranking only.
  - Scheduler may violate them when needed.
- For topology spread, `maxSkew=1` means the scheduler tries to keep the difference between the busiest and emptiest eligible domains within one pod, which is usually the first useful HA setting for replicated services.

Common mistakes:

- Using preferred when hard separation was required.
- Mismatched labels causing rules to match nothing.
- Topology key not present uniformly across nodes.

### Taints and tolerations
Taint effects:

- `NoSchedule`: block new pods without toleration.
- `PreferNoSchedule`: soft preference to avoid node.
- `NoExecute`: evict existing pods lacking toleration and block new ones.

Node lifecycle taints (`not-ready`, `unreachable`) interact with `tolerationSeconds` and drive eviction timing.

### Preemption mechanics
Trigger:

- Pod cannot be scheduled and has higher priority than candidates that could be evicted.

Victim selection considers:

- Minimal set to free required resources.
- Pod disruption constraints (best effort respect to PDB semantics).
- Priority ordering.

What preemption does not guarantee:

- Immediate scheduling success (other constraints may still fail).
- Strict avoidance of all disruption under tight PDB/resource conditions.

### Gang scheduling and deadlock
Default scheduler is single-pod oriented.

Deadlock pattern:

- Distributed job needs N pods simultaneously.
- Partial placement consumes resources.
- Remaining pods unschedulable; no all-or-nothing guarantee.

Gang schedulers (Volcano/YuniKorn/Coscheduling approaches) add:

- PodGroup semantics and minimum-member constraints.
- Batch admission and coordinated placement decisions.
- Queueing policies aware of whole-job readiness.

### GPU scheduling mechanics
- Device plugin advertises extended resources (for example `nvidia.com/gpu`).
- Scheduler treats extended resources as integer, node-scoped capacities.
- Kubelet and plugin runtime path handle concrete device assignment.

Mixed GPU type considerations:

- Node labels and affinity required for SKU-specific jobs.
- Topology-aware placement needed for NVLink/NUMA locality.
- MIG introduces fractional profiles exposed as distinct resources.

## Operational Relevance
- Scheduler policy directly determines cost and developer throughput.
- Bad queue tuning produces long tail startup latency under burst load.
- Wrong affinity and spread settings silently reduce resiliency and increase noisy-neighbor contention.
- GPU cluster efficiency depends on balancing utilization against fragmentation and gang-job starvation.

Practical commands:

```bash
kubectl describe pod <pod>
kubectl get events --sort-by=.lastTimestamp
kubectl get pod <pod> -o jsonpath='{.status.conditions}'
kubectl get nodes -L topology.kubernetes.io/zone,kubernetes.io/hostname
kubectl top nodes
kubectl logs -n kube-system <kube-scheduler-pod> --tail=100
```

## Debugging / Failure Scenarios
### Scenario: Pod stuck Pending
1. Inspect `kubectl describe pod` scheduler events for failed filter reasons.
2. Distinguish hard constraints (required affinity, taints, resource requests) from soft scoring preferences.
3. Verify extended resources (GPU plugin healthy and allocatable values present).
4. Check queue behavior: repeated backoff may hide intermittent feasibility windows.

### Scenario: Topology spread not respected
Likely causes:

- Selector mismatch with workload labels.
- Topology key missing on some nodes.
- Constraint is preferred, not required.
- Insufficient feasible domains after other filters.

### Scenario: Preemption occurred but pod still unscheduled
Likely causes:

- Non-resource constraints still unsatisfied (affinity, taints, topology).
- PDB and victim constraints limit effective eviction.
- Competing high-priority pods consume freed capacity first.

### Scenario: Distributed training deadlocks at startup
Likely causes:

- No gang scheduling semantics.
- Partial pod placement consuming capacity.
- Rigid affinity constraints reducing feasible node sets.

Mitigations:

- Use PodGroup-aware scheduler.
- Reserve partitions/nodes for gang workloads.
- Use admission controls to prevent partial launch waste.

### Scenario: Mixed GPU pool scheduling errors
Likely causes:

- Missing GPU type labels/affinity.
- Device plugin reporting mismatch.
- Insufficient MIG profile capacity for fractional requests.

## Observability
- Scheduler latency:
  - End-to-end scheduling duration percentiles.
  - Queue wait time by priority class.
- Queue health:
  - `activeQ/backoffQ/unschedulableQ` sizes and transitions.
- Filter/score insight:
  - Failed plugin counts by reason.
  - Score distribution per plugin.
- Preemption:
  - Preemption attempts, success rate, victim count.
  - Rescheduling latency after eviction.
- GPU placement:
  - Pending GPU pod count by reason.
  - Requested vs allocatable GPU resources by node type/profile.

## References
- Kubernetes Scheduling Framework docs and KEPs.
- Kubernetes scheduler configuration reference.
- Taints and tolerations docs.
- Affinity/anti-affinity and topology spread docs.
- Volcano scheduler design docs.
- Apache YuniKorn documentation.
- NVIDIA Kubernetes device plugin documentation.
- Tim Hockin scheduler internals talks.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Scheduling on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Scheduling is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Scheduling is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
