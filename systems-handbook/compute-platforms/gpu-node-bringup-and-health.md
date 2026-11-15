---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
  - hardware/gpu-architecture.md
---

# GPU Node Bring-Up and Health

## Key Questions
1. What must be true before a fresh GPU node is allowed into production?
2. Which checks should happen at boot, which at admission, and which continuously?
3. How do you validate topology, driver stack, fabric path, and thermal behavior together?
4. Why are “GPU visible in `nvidia-smi`” and “node is production-ready” very different standards?
5. Which failures should block admission even if the node appears functional?
6. How do burn-in and benchmark checks reduce later cluster-wide incidents?
7. What is the minimal bring-up contract for a new node image or firmware cohort?
8. How do you keep health checks from becoming noisy enough that operators stop trusting them?

## Mental Model
GPU node bring-up is an admission-control problem. The question is not whether the host booted. The question is whether the node can be trusted with expensive distributed work. That requires more than driver installation. It requires proven topology, device health, cooling, telemetry, scheduler integration, and communication performance under representative conditions.

## Control Flow / Architecture
Useful bring-up pipeline:

1. firmware and BIOS baseline applied
2. OS image and drivers installed
3. GPU inventory and topology validated
4. fabric and storage paths validated
5. telemetry and health agents confirmed
6. short burn-in and bandwidth tests run
7. node admitted to scheduler or cluster

Health gates should exist at:
- boot time
- post-image or post-firmware rollout
- periodic runtime validation
- pre-return-to-service after fault

Typical timing:

- a useful post-image health run is often `5-15 minutes`, not a multi-hour burn-in
- fast admission checks should still include topology, fabric, and telemetry, not only "device is visible"

## Internal Mechanics
### Admission checklist
At minimum:
- all expected GPUs present
- expected driver and runtime versions loaded
- PCIe topology matches node design
- NIC affinity and fabric devices match expected mapping
- clocks, thermals, and power draw are sane under load
- DCGM or equivalent telemetry functioning
- short collective or bandwidth validation passes

### Why simple presence checks are insufficient
`nvidia-smi` can look fine while the node still has:
- degraded PCIe link width
- broken GPUDirect path
- stale firmware
- missing telemetry exporter
- thermal or fan issues that only show under load

### Burn-in and validation
Useful short tests:
- device memory test
- GPU-to-GPU and GPU-to-NIC topology validation
- small NCCL or bandwidth benchmark
- telemetry collection sanity check

The goal is not exhaustive qualification at every boot. The goal is to catch the most expensive classes of bad admission.

Practical quarantine rules:

- any uncorrectable ECC event should block admission until hardware triage completes
- NVLink or PCIe throughput materially below the known-good baseline, often on the order of `<80%` of expected, should keep the node out of distributed jobs
- missing telemetry is an admission failure, not a nice-to-have warning

### Return-to-service discipline
After node faults:
- clear reason for drain must be known
- corrective action must be recorded
- validation should be stricter than normal boot checks

Otherwise the platform simply cycles bad nodes back into production.

## Operational Relevance
- Good node bring-up reduces recurring training failures more effectively than heroic mid-incident debugging.
- Health policy should protect delivered GPU-hours, not just keep nominal capacity high.
- Cohort-aware validation is especially important after firmware, driver, or image changes.
- Elite GPU platform operations treat admission checks as production risk controls, not checklist theater.

Practical baseline command set:

```bash
nvidia-smi topo -m
nvidia-smi nvlink -s
nvidia-smi -q -d ECC,PERFORMANCE,TEMPERATURE
dcgmi diag -r 3
ibstat
```

## Debugging / Failure Scenarios
### Scenario: new node cohort underperforms but never crashes
- Likely bring-up gap:
  - topology mismatch
  - power profile mismatch
  - fabric path issue
  - one weak NVLink or PCIe path creating a persistent straggler rather than a hard fault

### Scenario: repaired node keeps failing after re-admission
- return-to-service validation too weak or wrong root cause fixed

### Scenario: health checker noisy across entire cluster
- may indicate baseline drift in telemetry or a rollout bug, not sudden fleet-wide hardware decay

## Observability
- admission pass/fail reasons
- health-check failures by cohort
- benchmark pass/fail and variance
- topology mismatch count
- post-admission incident rate by node cohort
- time from drain to validated return

High-signal views:
- bad-node recurrence after return to service
- delivered work per cohort after rollout
- admission failures by failure class

## References
- [compute-platforms/cluster-lifecycle-and-provisioning.md](cluster-lifecycle-and-provisioning.md)
- [hardware/gpu-reliability-and-failure-modes.md](../hardware/gpu-reliability-and-failure-modes.md)
- [networking/rdma-and-hpc-fabric.md](../networking/rdma-and-hpc-fabric.md)
- [hardware/numa-and-topology.md](../hardware/numa-and-topology.md)
- [observability/gpu-health-and-failure-signals.md](../observability/gpu-health-and-failure-signals.md)

## Labs
- Cross-stack synthesis drill: [gpu-node-health-synthesis-drill.md](labs/gpu-node-health-synthesis-drill.md)
- Design prompt: write the admission contract for a new GPU node in your environment, including which checks are mandatory before scheduler admission.
