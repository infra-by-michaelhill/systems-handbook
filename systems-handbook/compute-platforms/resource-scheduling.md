---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
---

## Key Questions
1. Utilization dropped from 88% to 65% with stable demand. How do you distinguish policy regression from workload-shape drift?
2. Why can strict FIFO produce both long queues and low utilization at the same time?
3. Which priority factors should dominate in a research cluster vs a production inference cluster?
4. How do you detect fairshare misconfiguration that penalizes one organization more than intended?
5. What walltime error patterns make backfill ineffective, and how do you correct user behavior?
6. When should preemption be checkpoint-restart vs kill-requeue?
7. How do you quantify GPU fragmentation beyond a simple free GPU count?
8. Which topology constraints should be mandatory for multi-node GPU jobs?
9. How should debug/interactive partitions be sized so they do not cannibalize batch throughput?
10. What evidence shows that a federated queue policy is needed instead of a single-cluster policy tweak?

## Mental Model
Scheduling is a multi-objective optimization under uncertainty.

Primary objectives conflict:

- Efficiency: keep expensive resources busy.
- Fairness: enforce long-term entitlement.
- Responsiveness: reduce queue wait, especially for high-priority or interactive work.

No policy simultaneously optimizes all three for all workloads. Good schedulers make explicit tradeoffs and expose them in metrics.

Think in two clocks:

1. Instantaneous clock: what can run now?
2. Historical clock: who has consumed how much over time?

## Control Flow / Architecture
### Scheduling pipeline
1. Admission: validate job request against partition/QOS/account limits.
2. Scoring: compute priority from policy factors.
3. Candidate selection: sort runnable jobs.
4. Feasibility check: test fit against current node/resource/topology state.
5. Placement and reservation: allocate now or reserve future window.
6. Re-evaluation: periodic backfill and priority recomputation.

### Core algorithm families
- FCFS/FIFO:
  - Submit-order execution.
  - Predictable but poor under heterogeneous job sizes.
- Priority scheduling:
  - Sort by policy score.
  - Enables fairness, urgency, and class differentiation.
- Fairshare overlays:
  - Modulate priority based on historical consumption.
- Backfill:
  - Opportunistically run short jobs in gaps without delaying top jobs.
- Preemptive scheduling:
  - Reclaims resources for urgent workloads.

### Placement dimensions
- Scalar fit is insufficient. Scheduler must satisfy shape constraints:
  - GPUs per node.
  - Memory per node.
  - Fabric/topology requirements.
  - Affinity/anti-affinity and feature constraints.

## Internal Mechanics
### Scheduling objectives and tradeoffs
- Utilization:
  - High utilization improves cost efficiency.
  - Extreme utilization often increases p95 queue wait and maintenance risk.
- Fairness:
  - Prevents resource monopolies.
  - Can reduce short-term throughput if strict.
- Turnaround and response time:
  - Short jobs benefit from shorter waits.
  - Large jobs can starve if short-job bias is excessive.

### FCFS / FIFO
- Mechanism: first submitted, first considered for placement.
- Failure mode: convoy effect. A large blocked job prevents smaller jobs from using idle fragments.
- Useful mostly for simple/single-tenant settings.

### Priority scheduling
Priority typically mixes terms such as:

- Age (wait time accumulation).
- Fairshare score.
- QOS/partition tier.
- Job size (cluster-specific choice).
- Administrative boosts.

Priority inversion occurs when urgent work waits behind lower-priority allocations. Preemption and reservation are the main mitigations.

### Fairshare mechanics
- Compare historical usage against allocated share.
- Apply decay to avoid permanent penalties.
- Hierarchical fairshare maps account trees to user priorities.

Operational implication: new or low-usage users get temporary advantage; heavy users recover score over decay horizon, not instantly.

### Backfill mechanics
- Reserve earliest feasible start for highest-priority blocked job.
- Run lower-priority jobs only if predicted completion is before reserved start.
- Accuracy depends on walltime quality.

If users over-request `--time`, scheduler assumes long occupancy and skips backfill opportunities.

### Gang scheduling
Required when workloads need all ranks together (MPI/NCCL).

- Good: avoids partial launch dead time.
- Bad: increases queueing variance and sensitivity to fragmentation.

### Preemption
- Checkpoint-restart:
  - Preserves progress if workload supports fast checkpoints.
  - Requires storage and app-level readiness.
- Kill-requeue:
  - Simple operationally.
  - Wastes in-flight compute.
- Suspend/resume:
  - Preserves memory state but often impractical for GPU-intensive jobs.

### Fragmentation and topology-aware placement
Fragmentation exists when free capacity is not in a usable shape.

Example:

- 16 nodes each with 1 free GPU yields 16 free GPUs aggregate.
- A job needing 8 GPUs on one node still cannot run.

Mitigations:

- Bin-pack small jobs to fill nodes before spreading.
- Reserve whole-node pools for large jobs.
- Drain/compact nodes before maintenance windows.
- Enforce rack/fabric-aware placement for collective-heavy jobs.

### Partitioning strategy
A practical design usually includes:

- Debug partition: short max time, low quota, fast start.
- Batch partition: high throughput and fairshare controls.
- Interactive partition: bounded resources with strict limits.
- Priority/emergency partition: controlled preemption rights.

## Operational Relevance
- Scheduler configuration is one of the highest-leverage controls for effective GPU-hours delivered.
- Small policy changes can shift cluster behavior dramatically:
  - Backfill interval and depth impact idle gap recovery.
  - Fairshare decay changes weekly team dynamics.
  - Partition boundaries define who waits and who runs.

Practical governance loop:

1. Define explicit SLOs (utilization, p95 wait, fairness index).
2. Apply one policy change at a time.
3. Measure effect over at least one workload cycle.
4. Roll forward or revert with evidence.

## Debugging / Failure Scenarios
### Scenario: utilization down, queue up
1. Check pending reason distribution over time.
2. Validate whether jobs are blocked by policy vs fit.
3. Inspect fragmentation histograms (free GPUs per node).
4. Audit recent config changes (fairshare, QOS, partition limits).

### Scenario: large jobs starved
Likely causes:

- Small-job-biased placement.
- No reserved capacity for large allocations.
- Overly conservative backfill due inflated walltimes.

Actions:

- Create large-job reservation windows.
- Adjust bin-packing to preserve contiguous capacity.
- Enforce realistic walltime and historical correction.

### Scenario: urgent jobs not starting
Likely causes:

- Insufficient preemption rights.
- Priority weights too weak for urgent class.
- Resources tied in non-preemptable partitions.

Actions:

- Validate preemption policy path end-to-end.
- Increase emergency tier weight or reservation guarantees.
- Bound non-preemptable utilization.

### Scenario: fairness complaints across teams
Actions:

1. Compare delivered vs entitled GPU-hours by account.
2. Inspect fairshare tree and decay parameters.
3. Identify hidden caps (QOS/user limits) causing asymmetric throttling.
4. Publish transparent policy and measured outcomes.

## Observability
### Core scheduler outcomes
- GPU/CPU utilization by partition.
- Queue depth and wait-time percentiles by job class.
- Turnaround time by request size.
- Throughput in delivered GPU-hours/day.

### Policy diagnostics
- Pending reason time series.
- Priority term decomposition trends.
- Fairshare debt by account/user.
- Backfill hit rate and preserved reservation accuracy.

### Fragmentation metrics
- Free GPU distribution by node (shape, not just total).
- Unscheduled demand by requested shape.
- Topology-fit failure counts.

### Preemption impact
- Preemptions per partition/QOS.
- Lost compute from kill-requeue.
- Recovery time for checkpoint-restart jobs.

## References
- Slurm Priority Multifactor documentation: https://slurm.schedmd.com/priority_multifactor.html
- Slurm Fairshare and Fair Tree documentation: https://slurm.schedmd.com/fair_tree.html
- Slurm Backfill Scheduler documentation: https://slurm.schedmd.com/sched_config.html
- Slurm Preemption documentation: https://slurm.schedmd.com/preempt.html
- Verma et al. "Large-scale cluster management at Google with Borg" (EuroSys 2015).
- Schwarzkopf et al. "Omega" (EuroSys 2013).
- Apache Hadoop YARN FairScheduler documentation.
- Scheduling survey literature on grid/cluster scheduling algorithms.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Resource Scheduling on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Resource Scheduling is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Resource Scheduling is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
