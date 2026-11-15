---
type: handbook
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

## Key Questions
1. A user asks why a job requesting `--gpus=8` is pending while `sinfo` shows 20 free GPUs. How do you determine whether this is fragmentation, policy, or topology constraint?
2. When should a platform allocate by core, by socket, or by whole node for CPU-heavy workloads?
3. Why does GPU memory pressure often dominate scheduling outcomes even when GPU count appears sufficient?
4. What changes in scheduler behavior are required when moving from embarrassingly parallel workloads to tightly coupled NCCL jobs?
5. How do you decide whether an interactive partition should be isolated from long-running batch training jobs?
6. What happens operationally when the scheduler control plane is unavailable but compute nodes are healthy?
7. How do you set a realistic cluster utilization target without driving queue latency to unusable levels?
8. Which signals prove that low utilization is caused by over-provisioning vs scheduler fragmentation?
9. When does a federated scheduling model beat a single global scheduler in multi-cluster environments?
10. How should job mix (large multi-node vs small single-GPU) influence partition and policy design?

## Mental Model
A compute cluster is a constrained optimization system with failure domains.

- Objective: maximize delivered useful compute (for example, GPU-hours that complete successfully).
- Constraints: resource shape (CPU, memory, GPU, network, storage), policy (fairness, quotas, priority), and topology (NUMA, rack, fabric).
- Decision loop: every scheduling decision trades off utilization, fairness, and latency.

Think in three layers:

1. Resource inventory: what exists right now (free, allocated, drained, unhealthy).
2. Placement policy: what *should* run next according to rules.
3. Execution reality: what actually happens on nodes under failures and contention.

Cluster design fails when operators optimize one layer and ignore the others. Example: high nominal utilization with poor job throughput usually means placement policy or topology mismatch, not lack of hardware.

## Control Flow / Architecture
### End-to-end flow
1. User submits job with resource vector: `CPU`, `memory`, `GPU`, `walltime`, `constraints`, `partition`.
2. Scheduler validates policy (quota/QOS/account), computes priority, and checks fit.
3. Allocation decision is made at a chosen granularity (slot, bin-pack, or gang allocation).
4. Resources are reserved; launch agents on target nodes start workload processes.
5. Runtime health, heartbeats, and accounting update cluster state until completion.

### Scheduler taxonomy
- Monolithic scheduler:
  - Single scheduler owns cluster state and placement decisions.
  - Strength: global optimization and predictable policy enforcement.
  - Weakness: central bottleneck and control-plane failure domain.
  - Typical examples: Borg lineage, Slurm controller model.
- Two-level scheduler:
  - Cluster RM offers coarse resource offers; framework schedulers place tasks.
  - Strength: framework autonomy.
  - Weakness: weaker global packing and fairness guarantees.
  - Typical example: Mesos-style offer model.
- Shared-state scheduler:
  - Multiple schedulers race on shared state with optimistic concurrency.
  - Strength: higher scheduler throughput.
  - Weakness: conflicts/rollbacks and harder reasoning under contention.
  - Typical example: Omega model.
- Federated scheduler:
  - Independent clusters with a routing/meta layer for job placement.
  - Strength: fault containment and geo/tenant segmentation.
  - Weakness: weaker global optimality and cross-cluster data locality complexity.

### Control plane vs data plane
- Control plane:
  - Scheduler/controller, submission API, policy engine, node state tracking.
  - Failure impact: running jobs usually continue; new placements and health transitions stall.
- Data plane:
  - Job processes, MPI/NCCL collectives, storage I/O, network traffic.
  - Failure impact: job-level failures, collective hangs, performance collapse.

For operations, always ask first: is this a placement/control issue or an execution/data issue?

## Internal Mechanics
### Cluster resource model
A node contributes a multidimensional resource vector:

- Compute: CPU cores, sockets, threads.
- Memory: DRAM (capacity and bandwidth), sometimes HBM on accelerators.
- Accelerators: GPUs as first-class schedulable devices.
- Fabric: NIC bandwidth, latency class, topology tier.
- Storage path: local NVMe, shared filesystem throughput, metadata path.

Scheduling is multidimensional bin packing, not single-resource queueing.

### Resource granularity
- Core allocation:
  - Good for fine-grained CPU workloads.
  - Risk: cache and NUMA interference when mixed with other jobs.
- Socket allocation:
  - Better locality for memory bandwidth-sensitive jobs.
  - Lower packing efficiency than per-core.
- Node allocation:
  - Simplifies isolation and topology guarantees.
  - Highest fragmentation risk when jobs are small.
- GPU as first-class resource:
  - Must model device identity and locality, not just count.
  - Example: 4 GPUs across 4 nodes is not equivalent to 4 GPUs on one node for many training jobs.
- Memory as hard constraint:
  - Under-requesting memory causes runtime OOM and wasted queue time.
  - Over-requesting memory increases pending time and reduces packing.

### Job model
- Batch jobs:
  - Reserved resources for bounded duration.
  - Dominant model in HPC and large training runs.
- Service jobs:
  - Long-running and usually managed in service orchestrators.
  - Different SLO and autoscaling assumptions from batch scheduling.
- Interactive sessions:
  - Debug/notebook/experimentation with low startup-latency expectation.
  - Usually require dedicated policies and bounded walltime.

### Allocation unit patterns
- Slot-based:
  - Fixed quanta; simple admission control.
  - Inefficient for heterogeneous workloads.
- Bin-packing:
  - Variable resource requests; better average utilization.
  - More sensitive to fragmentation and inaccurate requests.
- Gang allocation:
  - All-or-nothing, common for tightly coupled MPI/NCCL.
  - Improves correctness/performance, increases queue variability.

### Workload classes and scheduling implications
- Tightly coupled parallel:
  - Requires synchronized startup and low-latency fabric.
  - One failed rank or node commonly aborts the job.
- Embarrassingly parallel:
  - Independent tasks; ideal for backfill/opportunistic placement.
- Serial:
  - Minimal placement complexity; often useful for spare capacity filling.
- Memory intensive:
  - NUMA and DRAM locality dominate runtime.
- I/O intensive:
  - Shared storage and metadata servers become bottlenecks.
- Long-running training:
  - High interruption cost; checkpoint cadence is part of scheduling economics.

### Node taxonomy
- Compute nodes: GPU or CPU execution targets.
- CPU nodes: preprocessing, ETL, orchestration helpers, parameter services.
- Login/head nodes: submit, debug, package environments; not for production compute.
- Storage nodes: filesystem metadata/object targets.
- Network nodes/fabric: switch and transport layer outside scheduler ownership.

### Capacity math
Use simple first-order math before complex simulations.

- Utilization:
  - `utilization = allocated_gpu_time / total_gpu_time`
  - Practical steady-state target for busy research clusters: ~80-90%.
- Queue pressure:
  - `queue_pressure = requested_gpu_hours / available_gpu_hours` per time window.
- Failure-adjusted delivery:
  - `delivered_gpu_hours = allocated_gpu_hours - lost_gpu_hours_from_failures`.
- Fragmentation signal:
  - High free aggregate GPUs with persistent large-job pending queue implies shape mismatch.

100% utilization is usually a warning sign: it often means no headroom for urgent jobs, delayed maintenance, and prolonged queue tails.

## Operational Relevance
- Policy configuration translates directly into researcher throughput and cost efficiency.
- Wrong resource granularity drives either interference (too fine) or fragmentation (too coarse).
- Mixed job classes without partition strategy cause priority conflicts and unpredictable queue times.
- Control/data plane separation determines incident response:
  - Control-plane outage playbook focuses on submission/placement continuity.
  - Data-plane degradation playbook focuses on node/fabric/storage diagnosis.
- Capacity planning must be job-mix aware:
  - More small jobs can increase apparent utilization while starving large experiments.
  - More large gang-scheduled jobs increases queue variance and backfill importance.

## Debugging / Failure Scenarios
### Scenario: jobs pending with "free" resources
- Symptom: free GPUs reported, large jobs still pending.
- Likely causes:
  - Fragmentation across nodes.
  - Partition/QOS limits.
  - Topology constraint (same rack/switch requirement).
- Checks:
  - Compare request shape to node-level free shape.
  - Inspect partition/QOS/reservation constraints.
  - Validate topology plugin constraints.

### Scenario: control plane outage
- Symptom: existing jobs continue, new submissions fail.
- Interpretation: scheduler controller path failure, not node failure.
- Actions:
  - Fail over controller if HA configured.
  - Freeze disruptive admin changes.
  - Verify accounting backlog reconciliation once controller returns.

### Scenario: low utilization with long queues
- Symptom: utilization drops and pending jobs rise.
- Likely causes:
  - Misconfigured priority or fair-share weights.
  - Over-requested walltimes disabling effective backfill.
  - Large share of drained nodes from health checks.
- Actions:
  - Audit pending reason distribution.
  - Validate walltime request quality.
  - Rebalance partitions and preemption policy.

### Scenario: repeated large-job failures late in runtime
- Symptom: long runs fail near completion, low delivered GPU-hours.
- Likely causes:
  - Weak checkpoint policy.
  - Flapping nodes or marginal fabric links.
  - Storage bursts saturating checkpoint path.
- Actions:
  - Tighten checkpoint interval to acceptable lost-work budget.
  - Quarantine unstable nodes.
  - Validate checkpoint bandwidth envelope.

## Observability
Track both absolute capacity and shape efficiency.

- Capacity and queue:
  - Running vs pending jobs by class.
  - Median and p95 wait time by request size.
  - Requested vs allocated GPU-hours.
- Shape and fragmentation:
  - Free GPUs per node histogram.
  - Pending jobs by required node count / GPU-per-node shape.
  - "Would-fit-if-defragmented" estimate.
- Reliability-adjusted productivity:
  - Job success rate by workload class.
  - GPU-hours lost to node/network/storage failures.
  - Restart count and checkpoint restore frequency.
- Control plane health:
  - Scheduler RPC latency/error rate.
  - Node heartbeat freshness.
  - Controller failover status and recovery time.

A healthy cluster is not just high utilization. It has predictable queueing behavior, low wasted compute from failures, and stable delivery for priority workloads.

## References
- Verma, Pedrosa, Korupolu, et al. "Large-scale cluster management at Google with Borg" (EuroSys 2015).
- Schwarzkopf, Konwinski, Abd-El-Malek, Wilkes. "Omega: flexible, scalable schedulers for large compute clusters" (EuroSys 2013).
- Hindman, Konwinski, Zaharia, et al. "Mesos: A Platform for Fine-Grained Resource Sharing in the Data Center" (NSDI 2011).
- Slurm Workload Manager Documentation, SchedMD: https://slurm.schedmd.com/
- Jonas, Schleier-Smith, Sreekanti, et al. "Cloud Programming Simplified: A Berkeley View on Serverless Computing".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Foundations on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Foundations is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Foundations is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
