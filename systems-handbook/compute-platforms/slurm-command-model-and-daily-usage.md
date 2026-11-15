---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/slurm-job-launch-and-runtime.md
---

# Slurm Command Model and Daily Usage

## Key Questions
1. What is the operator-relevant difference between `sbatch`, `salloc`, and `srun`?
2. When should you read queue state with `squeue` versus historical state with `sacct`?
3. Why does `scontrol` often explain more than user-facing commands?
4. How do `sinfo`, `squeue`, `sacct`, and `sstat` map to different parts of Slurm state?
5. What does `scancel` actually do to jobs, steps, and signals?
6. Why can `srun` succeed inside an existing allocation while `sbatch` remains pending?
7. Which commands hit `slurmctld` versus `slurmdbd`, and why does that matter during incidents?
8. How should operators use the CLI to separate control-plane issues from policy issues from launch issues?

## Mental Model
The Slurm CLI is not one interface. It is several views into different state planes:

- submission and allocation commands
- live queue and cluster state commands
- historical accounting commands
- administrative mutation commands

If you use the wrong plane, the cluster looks contradictory. A job can be absent from one command not because it vanished, but because you asked the wrong subsystem.

## Control Flow / Architecture
### Command families
1. Submission or allocation:
   - `sbatch`
   - `salloc`
   - `srun`
2. Live state inspection:
   - `squeue`
   - `sinfo`
   - `scontrol`
   - `sstat`
3. Historical accounting:
   - `sacct`
   - `sshare`
   - `sprio`
4. Mutation and admin:
   - `scancel`
   - `scontrol update`
   - `sacctmgr`

### Main control-plane interactions
- `sbatch`, `salloc`, `srun`, `squeue`, `sinfo`, and most `scontrol` queries rely primarily on `slurmctld`
- `sacct`, `sshare`, and much of association or accounting state rely on `slurmdbd`
- `sstat` and step-specific live views depend on active runtime state

## Internal Mechanics
### `sbatch`
`sbatch` submits a batch job script to the controller. It asks for an allocation and records the batch script as the entry point for later execution.

Operationally:

- it creates queued intent, not immediate task launch
- it is where account, partition, QOS, time, and resource shape are registered
- failures here are admission or policy failures, not runtime failures

### `salloc`
`salloc` requests an interactive allocation. It is often used for debugging, ad hoc testing, or building a live shell inside allocated resources.

Operationally:

- it proves allocation policy independently of job script behavior
- it is useful when you need to separate "can I get resources?" from "can the application launch?"

### `srun`
`srun` launches a job step. It can also request resources directly, but the important operator distinction is that `srun` often acts inside an already granted allocation.

That means:

- `sbatch` pending does not imply `srun` inside another allocation would fail
- `srun` problems are often launch-path or step-path problems, not scheduler problems
- MPI and PMIx integration usually appears here, not at `sbatch` time

### `squeue` versus `sacct`
`squeue` is a live queue view. It is for:

- pending jobs
- running jobs
- visible reason codes and near-term queue state

`sacct` is an accounting view. It is for:

- completed jobs
- terminal states
- elapsed time, exit codes, resource usage

When operators mix them up, they reach the wrong conclusions. A recently completed job may disappear from `squeue` but remain authoritative in `sacct`.

### `scontrol`
`scontrol` is the operator microscope. It exposes rawer controller state for jobs, nodes, steps, partitions, and reservations. It is usually higher signal than user-facing summaries because it shows:

- exact resource requests
- node lists and state
- constraints and reservations
- detailed job and step fields

This is often the fastest path from "Slurm looks weird" to a mechanically correct explanation.

### `sinfo`
`sinfo` is the cluster and partition inventory view. Use it to answer:

- which partitions exist
- which nodes are idle, allocated, drained, or down
- whether apparent free capacity is actually in the wrong pool

### `sprio` and `sshare`
These are governance and ranking tools:

- `sprio` explains priority composition
- `sshare` explains fairshare debt or credit

They matter when users say "the queue is unfair" and the answer is actually policy plus history.

### `sstat`, `scancel`, and `sacctmgr`
- `sstat` is live step-level runtime inspection
- `scancel` issues termination or signal requests to jobs or steps
- `sacctmgr` manages accounts, users, associations, and QOS

These are different levels of power. `scancel` changes live runtime state. `sacctmgr` changes future policy reality.

## Operational Relevance
- Knowing which command hits which state plane shortens incident response.
- `sbatch`/`salloc`/`srun` differences are foundational for separating scheduler failure from launch failure.
- `squeue` plus `scontrol` is usually the fastest live debugging pair.
- `sacct`, `sprio`, and `sshare` are where postmortem and governance truth live.

## Debugging / Failure Scenarios
### Scenario: user says "my job disappeared"
Check:

- `squeue` for live status
- `sacct` for terminal history
- `scontrol show job` if the job is still controller-visible

### Scenario: allocation succeeded but distributed launch failed
Check:

- `srun` step behavior
- `slurmd` and `slurmstepd` logs
- PMI or PMIx integration
- cgroup, prolog, and node-local launch path

### Scenario: job is pending and the reason feels incomplete
Check:

- `squeue`
- `sprio`
- `sshare`
- `scontrol show job`

The reason code is often only the visible symptom of a deeper policy or fit issue.

### Scenario: jobs complete but users claim wrong usage or billing
Check `sacct` and `slurmdbd` health before trusting live queue tools.

## Observability
- submission success and rejection rate
- `slurmctld` query latency for live commands
- `slurmdbd` latency for accounting commands
- queue reason distribution from `squeue`
- accounting completeness and lag for `sacct`
- step runtime visibility from `sstat`

## References
- `sbatch` documentation: https://slurm.schedmd.com/sbatch.html
- `salloc` documentation: https://slurm.schedmd.com/salloc.html
- `srun` documentation: https://slurm.schedmd.com/srun.html
- `squeue` documentation: https://slurm.schedmd.com/squeue.html
- `sinfo` documentation: https://slurm.schedmd.com/sinfo.html
- `scontrol` documentation: https://slurm.schedmd.com/scontrol.html
- `sacct` documentation: https://slurm.schedmd.com/sacct.html
- `sstat` documentation: https://slurm.schedmd.com/sstat.html
- `scancel` documentation: https://slurm.schedmd.com/scancel.html
- `sacctmgr` documentation: https://slurm.schedmd.com/sacctmgr.html

## Labs
- [slurm-pending-job-lab.md](./labs/slurm-pending-job-lab.md)
- [slurm-controller-failover-drill.md](./labs/slurm-controller-failover-drill.md)
