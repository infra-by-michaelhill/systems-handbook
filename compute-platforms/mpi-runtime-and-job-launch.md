---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
  - compute-platforms/slurm.md
---

# MPI Runtime and Job Launch

## Key Questions
1. Why does an MPI job hang at launch even though every allocated node is healthy?
2. What is the operational difference between `mpirun`, `srun`, and PMIx-backed launch paths?
3. How do rank placement and CPU binding decisions change collective performance and tail latency?
4. Why can one bad environment variable create a full-cluster job failure with no obvious hardware issue?
5. What happens when one rank exits early in a tightly coupled job?
6. How do you distinguish transport bootstrap failure from application deadlock?
7. When should MPI runtime state be delegated to Slurm, and when should it remain inside the MPI stack?
8. Which signals prove a launch failure is auth, fabric, hostlist, or process-manager related?

## Mental Model
MPI launch is a distributed control-plane event before it is an application event. The runtime must discover nodes, create process managers, propagate environment, establish out-of-band control channels, and then bind ranks to CPUs, memory, and NICs correctly. If any of those steps is inconsistent across nodes, the job can fail before useful compute begins.

## Control Flow / Architecture
Typical Slurm-backed MPI launch path:

1. Scheduler grants an allocation and exposes node list and task layout.
2. Launcher (`srun`, `mpirun`, or wrapper) starts per-node agents.
3. Process manager exchanges rank metadata and bootstrap addresses.
4. PMIx or PMI wireup shares environment, rank IDs, and job topology.
5. MPI library selects transport:
   - shared memory for local ranks
   - TCP or RDMA fabric for remote ranks
6. Ranks enter `MPI_Init`, establish communicators, and begin application work.

Operational control points:
- hostlist correctness
- rank count and slot count agreement
- environment propagation
- CPU and NUMA binding
- fabric bootstrap endpoint reachability

## Internal Mechanics
### Launchers and process managers
- `srun`:
  - Slurm-native launcher
  - good when scheduler should own task startup and accounting
- `mpirun` / `mpiexec`:
  - MPI-stack launcher
  - common when runtime-specific startup or mapping rules matter
- PMIx / PMI:
  - metadata exchange layer between scheduler and MPI runtime
  - mismatched versions are a common cause of startup failure

### Rank mapping and binding
Rank placement choices:
- by slot
- by core
- by socket
- by NUMA domain

Bad placement causes:
- remote NUMA memory access
- shared LLC contention
- NIC or GPU affinity mismatch
- inconsistent collective timing across ranks

Useful commands:

```bash
srun --cpu-bind=verbose -n 8 hostname
lstopo
numactl --hardware
```

### Environment propagation
MPI jobs depend on more environment than most services:
- `LD_LIBRARY_PATH`
- module-injected compiler or MPI paths
- fabric selectors such as `UCX_NET_DEVICES` or `NCCL_SOCKET_IFNAME`
- PMI and PMIx library paths

One node with stale environment can fail the whole job because communicator setup is global.

### Failure modes at `MPI_Init`
Common launch failures:
- PMI/PMIx handshake mismatch
- Munge or scheduler auth mismatch
- hostlist resolves to wrong interface
- firewall or security policy blocking bootstrap ports
- fabric library chooses unusable device
- rank oversubscription or slot mismatch

### Early-rank failure semantics
In tightly coupled jobs, one rank exiting usually means:
- communicator failure
- collective hang or abort
- job teardown by launcher or scheduler

This is operationally different from queue-based batch systems where one worker failure may be tolerated. MPI launch and teardown should be treated as all-or-nothing unless the runtime explicitly supports failure-tolerant execution.

## Operational Relevance
- Startup failures waste expensive cluster time before useful work begins.
- Correct binding and environment propagation often matter more than incremental code tuning for large jobs.
- MPI launch paths are a frequent integration boundary between Slurm, fabric libraries, container runtimes, and user environments.
- Stable launch behavior is a prerequisite for AI training jobs that still rely on MPI-style bootstrap even when collectives are handled by NCCL or UCX.

## Debugging / Failure Scenarios
### Scenario: job hangs in `MPI_Init`
- Check:
  - PMI/PMIx compatibility
  - launcher output from all nodes
  - bootstrap interface selection
  - firewall and security policy on ephemeral control ports

### Scenario: launch succeeds, performance is erratic
- Likely placement or binding issue.
- Validate:
  - rank-to-core mapping
  - NUMA locality
  - NIC/GPU affinity

### Scenario: one node works interactively but fails under scheduler launch
- Usually environment or auth drift between login shell and batch environment.
- Compare:
  - module state
  - exported variables
  - effective launcher command inside allocation

## Observability
- launch latency from allocation granted to first application log line
- `MPI_Init` duration by job size
- rank startup skew
- failed launch reason by runtime, fabric, or auth category
- CPU and NUMA binding reports
- fabric device chosen per rank

High-signal evidence:
- launcher stderr with per-node timestamps
- PMIx/PMI version and library path
- rank mapping and binding dump

## References
- [compute-platforms/slurm.md](slurm.md)
- [networking/rdma-and-hpc-fabric.md](../networking/rdma-and-hpc-fabric.md)
- [linux/processes-and-threads.md](../linux/processes-and-threads.md)
- [orchestration/container-runtimes.md](../orchestration/container-runtimes.md)
- MPI and PMIx implementation documentation for the runtime in use

## Labs
- Design prompt: write the exact launch path for one production MPI or NCCL job, including scheduler, process manager, environment source, binding policy, and failure boundary.
