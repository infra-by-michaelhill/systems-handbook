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
1. Two jobs meet their requested GPU count but both slow down periodically. How do you determine whether the interference is CPU, memory, network, or storage isolation failure?
2. Why is GPU device assignment alone not equivalent to strong multi-tenant isolation?
3. When should you use MIG instead of MPS for shared-GPU environments?
4. How do cgroup CPU pinning and NUMA placement affect NCCL and input pipeline performance?
5. What controls prevent one tenant from exhausting shared parallel filesystem capacity?
6. How do you validate that GPU memory is sanitized between job allocations?
7. When does SR-IOV materially improve isolation compared with namespace-only networking?
8. Which container runtime model is safer and more practical in HPC: rootless user identity mapping or privileged daemon model?
9. How do you design isolation policy without collapsing cluster utilization?
10. What observability proves that accounting reflects actual consumed resources rather than requested resources?

## Mental Model
Isolation in compute clusters has three goals:

1. Performance isolation: one job cannot steal shared bottleneck capacity unpredictably.
2. Security isolation: one tenant cannot read or influence another tenant's data/processes.
3. Accounting isolation: actual usage can be measured and enforced for quota/chargeback.

Isolation is layered. No single mechanism solves all dimensions.

- cgroups control CPU/memory/device access.
- GPU partitioning and runtime policies control accelerator sharing behavior.
- Network/storage controls constrain blast radius and contention.
- Container/runtime controls constrain software environment and privilege.

## Control Flow / Architecture
### Isolation enforcement path
1. Scheduler allocates resources and identity context.
2. Node agent creates cgroup hierarchy and device ACLs for job/step/tasks.
3. Runtime environment (container or bare process) launches under those controls.
4. Periodic health/audit checks verify limits and detect policy drift.
5. Post-job cleanup resets transient state (tmp dirs, GPU context/memory, mounts).

### Primary enforcement domains
- CPU and memory: cgroup v2, cpuset affinity, memory and CPU quota.
- GPU: explicit device exposure, optional hardware partitioning (MIG), runtime multiplexing (MPS).
- Network: PKeys/VLAN/subnet/namespace/SR-IOV controls.
- Storage: quotas, per-job scratch, permissions.
- Software environment: container image or managed package environment.

## Internal Mechanics
### Why isolation matters
- Noisy-neighbor risks:
  - Memory bandwidth saturation on shared sockets.
  - Network bursts increasing collective latency.
  - Shared filesystem metadata storms degrading all jobs.
- Security risks:
  - Residual data exposure on GPU or local scratch.
  - Cross-tenant process/network reachability mistakes.
- Governance risks:
  - Inaccurate accounting if requests diverge from actual usage.

### CPU and memory isolation (cgroup v2)
Typical controls:

- `cpuset.cpus`, `cpuset.mems`: bind execution and memory locality.
- `memory.max`: hard memory cap; exceeding triggers OOM kill inside cgroup.
- `cpu.max`: quota/period for CPU bandwidth control.

Best practice for GPU jobs:

- Pin CPU threads and memory to NUMA domain nearest assigned GPUs/NIC.
- Avoid cross-socket memory traffic for dataloaders and comm threads.

### GPU isolation
#### Device assignment
- Scheduler sets per-job visible devices (for example `CUDA_VISIBLE_DEVICES`).
- Prevents accidental use of unallocated GPUs.

#### MPS (software multiplexing)
- Allows multiple clients to share a GPU execution context path.
- Good for small inference kernels and throughput consolidation.
- Does not provide memory isolation: GPU memory is **not cleared** between MPS client contexts. A process can read memory written by a prior tenant in the same MPS session.
- MPS is unsafe for confidential multi-tenant workloads. Use only when all tenants sharing a GPU are mutually trusted (for example, same user's concurrent inference workers).
- MPS server crash kills all client processes sharing that GPU.

#### MIG (hardware partitioning)
- Splits supported GPUs into isolated compute/memory instances with hardware-enforced boundaries.
- Memory is fully isolated: one MIG instance cannot observe another's memory state.
- Stronger isolation and deterministic slices for multi-tenant inference.
- Reduced flexibility for large monolithic training jobs that cannot be sliced.
- MIG partition sizes are fixed at configuration time; reconfiguring requires draining the GPU.

#### Memory sanitization
- For non-MIG workloads, GPU memory from a completed job persists until the device context is destroyed.
- Prolog/epilog scripts must explicitly reset GPU state between allocations; CUDA context teardown does not guarantee scrub of device-visible memory.
- Treat missing cleanup as both a security risk (prior job data readable) and a correctness risk (stale allocations affect subsequent job behavior).

### Network isolation
- InfiniBand partition keys (PKeys):
  - Segment communication domains on fabric.
- SR-IOV VFs:
  - Hardware-enforced NIC function separation for VMs/containers.
- Network namespaces:
  - Per-workload stack isolation at OS namespace level.
- IPoIB subnet design:
  - Separate traffic classes (for example storage vs training control traffic) to reduce interference.

### Storage isolation
- Per-job scratch:
  - Dedicated directories with cleanup guarantees and optional size controls.
- Quotas:
  - Per-user/project limits on shared filesystems.
- Permission model:
  - Shared POSIX storage often depends on Unix ACLs rather than hard tenancy walls.

### Container and environment isolation in HPC
- Singularity/Apptainer:
  - User-identity execution model, widely adopted for HPC.
- Enroot + Pyxis (common in GPU clusters):
  - Lightweight container path integrated with scheduler workflows.
- Spack:
  - Environment/version isolation without full containerization.

Choice depends on security posture, reproducibility needs, and performance overhead tolerance.

## Operational Relevance
- Isolation policy defines cluster trust model.
- Stronger isolation usually reduces packing flexibility; weaker isolation increases performance variance and incident risk.
- For mixed-trust multi-tenant clusters, GPU sharing without MIG and robust cleanup is usually unacceptable.
- For single-tenant research clusters, looser isolation may be acceptable to maximize throughput.

Practical operator controls:

- Default to cgroup enforcement for all jobs.
- Enforce NUMA-aware pinning templates for GPU partitions.
- Maintain standardized prolog/epilog cleanup contracts.
- Separate preemptable/experimental tenants from critical workloads via partitioning.

## Debugging / Failure Scenarios
### Scenario: periodic correlated slowdowns across co-located jobs
Potential root causes:

- Missing CPU pinning causing scheduler migration and cache thrash.
- Memory bandwidth contention on shared NUMA socket.
- Shared NIC queue contention from unmanaged traffic classes.

Checks:

1. Validate cpuset assignment and NUMA locality.
2. Compare NIC queue/error/throughput per host.
3. Check dataloader/storage spikes at slowdown intervals.

### Scenario: job accesses unallocated GPU
Potential causes:

- Incorrect device cgroup rule.
- Runtime environment overriding visibility variables.
- Misconfigured container runtime GPU passthrough.

Actions:

- Inspect job cgroup device whitelist.
- Validate launch wrapper exports.
- Run minimal verification job in same partition/runtime.

### Scenario: tenant data exposure concern after job completion
Actions:

1. Audit prolog/epilog cleanup logs.
2. Confirm GPU reset/memory clear procedure.
3. Verify scratch directory teardown and permission reset.
4. Review container image and mount policy for residual artifacts.

### Scenario: unexplained chargeback inflation
Potential causes:

- Accounting on requested rather than consumed resources.
- Jobs bypassing limits in certain launch paths.
- Cgroup hierarchy drift after daemon restart.

Actions:

- Reconcile scheduler accounting with cgroup actual usage metrics.
- Test enforcement on edge launch paths.
- Restart and verify cgroup plugin behavior if drift detected.

## Observability
### Isolation compliance metrics
- Jobs with valid cgroup attachment.
- CPU/memory limit violation counts.
- OOM events per partition/user.
- Device ACL policy violations.

### Performance isolation indicators
- Co-located job slowdown correlation.
- NUMA remote-memory access rate.
- NIC queue drops/retransmits by tenant/job class.
- Shared filesystem per-tenant IOPS/metadata rates.

### Security isolation indicators
- GPU reset/sanitization success rate.
- Unauthorized device access attempts.
- Cross-namespace communication violations.
- Container runtime policy exceptions.

### Accounting integrity
- Requested vs actual CPU/GPU/memory usage deltas.
- Quota violation and enforcement outcomes.
- Chargeback reconciliation error rate.

## References
- Slurm cgroup plugin documentation: https://slurm.schedmd.com/cgroups.html
- Linux cgroup v2 documentation: https://www.kernel.org/doc/html/latest/admin-guide/cgroup-v2.html
- NVIDIA MIG User Guide.
- NVIDIA MPS documentation.
- Apptainer/Singularity documentation: https://apptainer.org/docs/
- Enroot documentation: https://github.com/NVIDIA/enroot
- InfiniBand partitioning (PKey) vendor documentation.
- SR-IOV kernel documentation and vendor NIC guides.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Workload Isolation on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Workload Isolation is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Workload Isolation is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
