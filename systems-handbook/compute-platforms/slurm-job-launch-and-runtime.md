---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/mpi-runtime-and-job-launch.md
---

# Slurm Job Launch and Runtime

## Key Questions
1. What actually happens between `sbatch` or `salloc` and processes running on nodes?
2. How do `srun`, PMI or PMIx, `slurmd`, and `slurmstepd` divide responsibility?
3. Why do cgroup setup, prolog hooks, or container setup failures look like generic launch failures?
4. What breaks when one node launches slowly or never reaches step startup?
5. How do environment propagation and task layout influence MPI and NCCL behavior?
6. Which failures are launch-path failures versus application failures after launch?
7. How should operators reason about requeue, restart, and cleanup after partial launch failure?
8. What should be inspected first when users say "the allocation exists but nothing is running"?

## Mental Model
Slurm launch is a distributed transaction with multiple boundary crossings:

- client to controller
- controller to node daemons
- node daemon to step daemon
- step daemon to task runtime

Most launch incidents are failures at one of those boundaries. The operator’s job is to identify which boundary stopped progressing.

## Control Flow / Architecture
### Batch or interactive launch path
1. `sbatch` or `salloc` obtains an allocation.
2. `srun` creates one or more job steps inside that allocation.
3. `slurmctld` authorizes the step and issues credentials.
4. `slurmd` on target nodes prepares local execution.
5. `slurmstepd` starts tasks, manages cgroups, I/O, signals, and cleanup.
6. PMI or PMIx wires up rank metadata for MPI-style runtimes.
7. Application runtime initializes communication libraries and begins work.

### Runtime boundary objects
- job allocation
- job step
- step credentials
- task cgroups and affinity
- per-step environment

## Internal Mechanics
### `sbatch`, `salloc`, and `srun`
- `sbatch` submits batch scripts for later execution.
- `salloc` grants an interactive allocation.
- `srun` launches steps and can also serve as the MPI launcher.

For operators, `srun` is often the most interesting tool because it sits on the line between allocation success and actual work starting.

### PMI and PMIx
PMI or PMIx provides rank and process-management metadata to MPI runtimes. Mismatches here often surface as:

- rank wireup failure
- hangs before useful application logs
- launch success on one MPI stack and failure on another

The failure is often blamed on MPI or NCCL, but the first break may be in launch integration.

### `slurmd` and `slurmstepd`
`slurmd` is the persistent node agent. `slurmstepd` is the per-step executor. `slurmstepd` is where many launch-path realities live:

- cgroup setup
- standard I/O handling
- signal forwarding
- process tracking
- cleanup after success or failure

Orphaned or wedged `slurmstepd` state can leave allocations present but unusable.

### Cgroups, prologs, and health checks
Before useful application work starts, the launch path may run through:

- cgroup and device setup
- `PrologSlurmctld`, node `Prolog`, or SPANK plugins
- node health checks
- container runtime hooks

These are high-leverage extension points and common failure points. They fail before user code does, but users often only see "job failed to launch."

### Common launch failure classes
- credential or authentication mismatch
- PMI or PMIx library mismatch
- cgroup creation or cleanup failure
- prolog timeout or bad exit
- container mount or environment propagation failure
- node-local filesystem, temp, or spool problems

## Operational Relevance
- Launch-path reliability is as important as steady-state runtime reliability for tightly coupled jobs.
- Broken launch hooks can silently turn a healthy fleet into a queue of jobs that start slowly or fail immediately.
- Good operators distinguish allocation, launch, and runtime failure because the mitigations are different.
- For AI and HPC clusters, launch jitter on one node can waste entire large-job reservations.

## Debugging / Failure Scenarios
### Scenario: allocation exists but no tasks start
Check:

- `scontrol show job <jobid>`
- `scontrol show step <jobid>`
- node `slurmd` and `slurmstepd` logs
- prolog or SPANK plugin outcomes

### Scenario: launch hangs before MPI or NCCL logs appear
Check:

- PMI or PMIx integration
- environment propagation
- one node lagging or failing step creation
- authentication and credential path

### Scenario: jobs fail only on reused nodes
Check for stale cgroups, orphaned `slurmstepd`, leftover mounts, or bad epilog cleanup.

### Scenario: requeue works but repeated relaunches keep failing on the same host set
Treat it as node lifecycle or launch-hook debt, not user bad luck.

## Observability
- step start latency
- prolog and epilog duration and failure counts
- `slurmd` registration and health-check failures
- step launch failures by node
- cgroup or process-tracking cleanup failures
- requeue count and repeated host correlation

## References
- [slurm-command-model-and-daily-usage.md](slurm-command-model-and-daily-usage.md)
- `srun` documentation: https://slurm.schedmd.com/srun.html
- `slurmd` documentation: https://slurm.schedmd.com/slurmd.html
- `slurmstepd` documentation: https://slurm.schedmd.com/slurmstepd.html
- Slurm MPI users guide: https://slurm.schedmd.com/mpi_guide.html
- Slurm cgroup guide: https://slurm.schedmd.com/cgroups.html
- Slurm prolog and epilog guide: https://slurm.schedmd.com/prolog_epilog.html

## Labs
- [slurm-pending-job-lab.md](./labs/slurm-pending-job-lab.md)
- [slurm-controller-failover-drill.md](./labs/slurm-controller-failover-drill.md)
