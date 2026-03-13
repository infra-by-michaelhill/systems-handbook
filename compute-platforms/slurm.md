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
1. A 256-GPU job is pending for hours while `sinfo` reports many free GPUs. How do you determine whether the blocker is fragmentation, priority, reservation, or partition policy?
2. Why can `slurmdbd` fail without immediately stopping running jobs, while `slurmctld` failure blocks new scheduling decisions?
3. What does `PENDING (Priority)` vs `PENDING (Resources)` imply about the next debugging step?
4. How does inaccurate walltime (`--time`) estimation reduce backfill effectiveness at cluster scale?
5. When should preemption use checkpoint-restart vs kill-requeue?
6. How do you confirm fairshare is the dominant term in a job's priority score?
7. Why can orphaned `slurmstepd` processes after daemon disruption lead to stuck allocations?
8. What happens to running MPI/NCCL jobs if one node fails mid-run?
9. Which Slurm components must be highly available for scheduler continuity?
10. How do prolog/epilog and health check scripts become hidden causes of startup failures?

## Mental Model
Slurm is a control-plane coordinator over a distributed execution substrate.

- `slurmctld` owns desired state and placement decisions.
- `slurmd` and `slurmstepd` implement execution on nodes.
- `slurmdbd` persists accounting and fairshare history.

The scheduler loop is:

1. Admit request under policy.
2. Rank by priority.
3. Try fit across partitions/topology constraints.
4. Reserve and launch.
5. Reconcile runtime state, failures, and completion.

Operationally, most incidents are not "Slurm is broken" but mismatches between job shape, policy, and live node health.

## Control Flow / Architecture
### Core components
- `slurmctld` (controller):
  - Maintains cluster/job/node state.
  - Runs scheduling and backfill logic.
  - Handles submission and placement RPCs.
  - HA mode uses primary/backup controller with shared state mechanism.
- `slurmd` (node agent):
  - Runs on each compute node.
  - Starts/stops job steps and reports node/job state.
  - Enforces local execution policy and cgroup integration.
- `slurmstepd` (per-step executor):
  - Created for each job step (`srun`).
  - Manages process tree, I/O forwarding, signal handling, cleanup.
- `slurmdbd` (accounting):
  - Writes historical usage, associations, and fairshare inputs to DB.
  - Usually not in immediate scheduling critical path.
  - Outage impacts accounting/fairshare freshness and reporting.

### Authentication and communication
- Control traffic primarily TCP between controller and node daemons.
- Authentication commonly via Munge credentials tied to UID/GID and shared trust domain.

### Submission and execution path
1. `sbatch` submits script and metadata.
2. `slurmctld` assigns job ID and transitions to `PENDING` with reason code.
3. Scheduler loop picks runnable jobs by priority + fit.
4. Allocation granted on selected nodes.
5. Prolog hooks run.
6. `slurmd` starts job script and `srun` steps; step-level `slurmstepd` manages tasks.
7. Completion path runs epilog hooks, resource release, and accounting updates.

## Internal Mechanics
### Job lifecycle and states
Canonical states include:

- `PENDING`
- `RUNNING`
- `COMPLETING`
- Terminal states: `COMPLETED`, `FAILED`, `CANCELLED`, `TIMEOUT`, `NODE_FAIL`, `OUT_OF_MEMORY`

Pending reasons often identify subsystem class:

- `Resources`: no valid fit for requested shape now.
- `Priority`: other jobs are ahead.
- `Dependency`: blocked by upstream completion.
- `QOSMaxJobsPerUser` or account/QOS caps.
- `ReqNodeNotAvail`: required nodes are down, drained, reserved, or filtered.

### Scheduling mechanics
#### Multifactor priority
Typical ranking combines weighted terms like age, fairshare, QOS, partition, and job size. Practical outcome depends on weights and normalization, not just raw values.

#### Fairshare
- Tracks historical consumption relative to entitlement.
- Usage decays over configured horizon.
- Prevents a single user/account from monopolizing capacity long-term.

#### Backfill
- Reserves resources for high-priority jobs.
- Allows lower-priority jobs that can finish before reservation window.
- Sensitive to requested walltime accuracy.

#### Gang behavior for tightly coupled jobs
- MPI/NCCL jobs generally require simultaneous start across allocation.
- Partial start is not useful; scheduler must secure full set first.

#### Preemption
- Modes:
  - Checkpoint + restart.
  - Kill + requeue.
  - Suspend/resume (less common for GPU training due memory/state constraints).
- Tradeoff: urgency vs wasted compute.

### Partitions, QOS, and reservations
- Partition: node set + policy boundary.
- QOS: layered constraints/priority controls.
- Reservation: time-bounded dedicated resource carve-out.

Common hidden blockers:

- Partition `MaxNodes` and `MaxTime` limits.
- QOS caps per user/account.
- Nodes idle but reserved for future windows.

### MPI and NCCL execution details
- `srun` can serve as MPI launcher with PMI/PMIx integration.
- For GPU distributed training, environment selection influences communication path:
  - `NCCL_IB_HCA`
  - `NCCL_SOCKET_IFNAME`
  - `NCCL_DEBUG`
- Node loss during tightly coupled run usually terminates the step/job.

### Prolog/Epilog and health hooks
- `PrologSlurmctld`, node `Prolog`, `EpilogSlurmctld`, node `Epilog` are high-leverage extension points.
- Frequent functions:
  - GPU reset or validation.
  - Scratch setup/cleanup.
  - Quota and policy checks.
- `HealthCheckProgram` can automatically drain unhealthy nodes.
- Misbehaving hooks are a common source of start delays and false job failures.

## Operational Relevance
- Scheduler policy is user experience:
  - Queue wait predictability.
  - Fair access across teams.
  - Priority handling for urgent workloads.
- Walltime discipline matters:
  - Overestimation hurts backfill and cluster throughput.
  - Underestimation increases `TIMEOUT` failures.
- Strong Slurm operations reduce hidden waste:
  - Fewer jobs blocked by policy misconfiguration.
  - Faster node quarantine/recovery.
  - Better delivered GPU-hours per day.

Useful command set for on-call triage:

```bash
squeue -j <jobid> -o "%.18i %.9P %.8j %.8u %.2t %.10M %.6D %R"
squeue -j <jobid> --start
sprio -j <jobid>
sshare -u <user>
sinfo -N -l
scontrol show job <jobid>
scontrol show node <node>
sacct -j <jobid> --format=JobID,State,Elapsed,ExitCode,MaxRSS
```

## Debugging / Failure Scenarios
### Scenario: "PENDING (Resources)" with apparent free GPUs
1. Inspect requested shape: node count, `gpus-per-node`, memory, constraints.
2. Compare against node-level availability, not aggregate free count.
3. Check reservations and drained/down nodes reducing effective pool.
4. Validate topology/feature constraints (rack, GPU type, interconnect).

### Scenario: "PENDING (Priority)"
1. Use `sprio` to identify dominant terms.
2. Check fairshare debt (`sshare`) and QOS/partition weight effects.
3. Verify starvation protections (age factor, decay settings).

### Scenario: jobs not starting though allocation exists
Potential causes:

- Prolog timeout/failure.
- Munge/auth mismatch.
- Node daemon issues (`slurmd` unhealthy).
- Stale/orphaned `slurmstepd` or cgroup cleanup failure.

Actions:

- Inspect node logs for prolog and launch phases.
- Validate daemon state and restart if needed.
- Clean orphaned steps/cgroups carefully.

### Scenario: `NODE_FAIL` terminations
- Confirm failing node health and hardware logs.
- Drain node to prevent repeat incidents.
- For long-running jobs, verify checkpoint restore path and recovery SLO.

### Scenario: controller outage
- Expected behavior:
  - Running jobs continue in many environments.
  - Submissions/new starts stall.
- Actions:
  - Trigger HA failover.
  - Protect state store.
  - Reconcile queued submissions and accounting after recovery.

## Observability
Track Slurm as both control system and workload delivery engine.

### Control-plane SLI/SLO candidates
- Scheduler loop latency and cycle duration.
- Submission success rate.
- Controller failover time.
- Node heartbeat freshness.

### Queue and policy visibility
- Pending jobs by reason code.
- Wait-time distribution by partition and job size.
- Priority term contribution trends (age/fairshare/QOS).

### Execution reliability
- Terminal state distribution (`FAILED`, `TIMEOUT`, `NODE_FAIL`, `OOM`).
- Node drain/down rates and recurrence by node.
- Prolog/epilog failure counts and duration percentiles.

### Resource efficiency
- Allocated vs idle CPUs/GPUs by partition.
- Backfill effectiveness: jobs started via backfill, preserved reservation accuracy.
- Delivered GPU-hours vs requested GPU-hours.

## References
- Slurm Workload Manager Documentation: https://slurm.schedmd.com/
- Slurm Architecture Overview (SchedMD): https://slurm.schedmd.com/overview.html
- Slurm Priority / Multifactor Scheduling: https://slurm.schedmd.com/priority_multifactor.html
- Slurm Fair Tree and Fairshare docs: https://slurm.schedmd.com/fair_tree.html
- Slurm Backfill Scheduling: https://slurm.schedmd.com/sched_config.html
- Slurm Accounting and `slurmdbd`: https://slurm.schedmd.com/accounting.html
- PMIx Standard and Documentation: https://pmix.org/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Slurm on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Slurm is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Slurm is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
