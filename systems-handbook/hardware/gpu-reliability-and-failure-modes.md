---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/foundations.md
  - hardware/gpu-architecture.md
---

# GPU Reliability and Failure Modes

## Key Questions
1. Which GPU faults are safe to watch, and which require immediate node drain?
2. How do XID classes, ECC behavior, PCIe errors, and NVLink errors differ operationally?
3. Why do some GPU failures show up first as performance loss rather than hard job failure?
4. What separates a transient driver or runtime fault from a likely hardware replacement candidate?
5. How should repeated correctable errors influence lifecycle policy?
6. What failure signatures implicate the GPU itself versus power, cooling, motherboard, or interconnect?
7. When is a GPU reset acceptable, and when does it hide a fleet health problem?
8. Which signals are most predictive of expensive future failures on training nodes?

## Mental Model
GPU reliability problems usually fall into four buckets: compute faults, memory faults, interconnect faults, and platform-coupled faults. The operational challenge is that many severe failures do not begin as “GPU disappeared.” They begin as replay errors, correctable ECC drift, link instability, throttling, or runtime resets that look recoverable in isolation. Good platform operations treat those as lifecycle signals, not just one-off job annoyances.

## Control Flow / Architecture
Failure propagation path:

1. hardware or firmware fault occurs in GPU, memory, NVLink, PCIe path, or supporting platform
2. device or driver records counters, events, or resets
3. workload sees one of:
   - throughput degradation
   - communicator stall
   - kernel launch failure
   - device reset or disappearance
4. platform policy decides whether to:
   - retry job
   - reset GPU
   - drain node
   - replace component

Key planes:
- device-local reliability
- interconnect reliability
- platform thermals and power
- node lifecycle policy

## Internal Mechanics
### XID classes
XIDs are NVIDIA driver-reported error conditions. Operationally useful buckets:
- recoverable runtime faults:
  - may clear with process restart or GPU reset
- persistent device faults:
  - tend to recur across jobs and require drain
- bus or link faults:
  - often implicate PCIe, motherboard, or cable/retimer path

Useful operator anchors:
- XID `31` often points at a GPU memory/page-fault style runtime problem.
- XID `48` is commonly associated with double-bit ECC / uncorrectable memory failure.
- XID `74` is a common NVLink/link-path error anchor.
- XID `79` is the classic "GPU has fallen off the bus" / PCIe path failure signal.

These are anchors, not a complete taxonomy; still confirm against the current driver documentation and surrounding telemetry.

Do not memorize numbers without fleet context. The important discipline is to classify:
- one-off and low confidence
- recurrent on one GPU
- correlated across node cohort or firmware cohort

### ECC behavior
- correctable ECC:
  - data was repaired
  - rising rate is still a degradation signal
- uncorrectable ECC:
  - job failure or device loss likely
  - usually escalates directly to node quarantine
- on large fleets, seeing low-background correctable ECC rates in the rough `~1-10/week/GPU` class is not unusual; the real signal is one GPU diverging sharply above its cohort or trending upward over days.
- uncorrectable DRAM ECC should generally be treated as a quarantine trigger, not a "watch it and see" event.

Correctable ECC only becomes “harmless” if you ignore the trend long enough.

### Interconnect failures
- NVLink replay or fatal link errors:
  - collective performance degradation
  - communicator instability
- PCIe AER or link retraining:
  - reduced bandwidth or device disappearance
- GPUDirect RDMA path faults:
  - training stragglers or communication collapse

Many “slow GPU” incidents are really interconnect reliability incidents.

### Platform-coupled faults
GPU health also depends on:
- power delivery
- thermal headroom
- firmware baseline
- host memory and CPU stability

One node with repeated XIDs plus thermal excursions is a different lifecycle problem from one node with identical XIDs but no power or thermal anomalies.

### Lifecycle policy
Useful policy boundaries:
- first severe event:
  - drain and inspect
- repeated correctable events across jobs:
  - quarantine and deeper diagnostics
- recurring failures after reset:
  - remove from production and hand to hardware ops

Resetting GPUs can be an operational tool, but it is not a substitute for fleet health policy.

## Operational Relevance
- Reliability policy determines whether large training jobs repeatedly waste compute on marginal hardware.
- GPU fault classification should be integrated with node lifecycle, not handled ad hoc by job owners.
- Interconnect and platform context are necessary to avoid replacing healthy GPUs for motherboard or thermal problems.
- Elite platform behavior is not “recover every job.” It is “stop sending expensive work to hardware that has proven it cannot be trusted.”

## Debugging / Failure Scenarios
### Scenario: MFU drops but no explicit job errors
- Check:
  - NVLink replay counters
  - PCIe link state
  - thermal or power throttling
  - per-rank step skew

### Scenario: one GPU resets, then job succeeds on retry elsewhere
- Treat as a lifecycle event, not success.
- Determine whether the node should remain schedulable.

### Scenario: repeated correctable ECC on one GPU over a week
- This is not “still working.”
- Evaluate trend, affected workloads, and replacement threshold.

## Observability
- XID event rate by GPU and node
- ECC correctable and uncorrectable counters
- NVLink and PCIe error counters
- throttle reasons and clock behavior
- job failures by node and GPU slot
- reset frequency and recurrence

Core command set:

```bash
nvidia-smi -q -d ECC
dmesg | grep -i xid
dcgmi health -c
```

High-signal views:
- node cohort ranked by failure-adjusted delivered GPU-hours
- severe event recurrence per device
- performance degradation preceding hard faults

## References
- [hardware/gpu-architecture.md](gpu-architecture.md)
- [hardware/hardware-observability.md](hardware-observability.md)
- [hardware/pcie-and-interconnects.md](pcie-and-interconnects.md)
- [compute-platforms/gpu-node-bringup-and-health.md](../compute-platforms/gpu-node-bringup-and-health.md)
- [observability/gpu-health-and-failure-signals.md](../observability/gpu-health-and-failure-signals.md)

## Labs
- Cross-stack synthesis drill: [gpu-node-health-synthesis-drill.md](../compute-platforms/labs/gpu-node-health-synthesis-drill.md)
- Design prompt: define the exact drain, reset, and replacement policy for one GPU fleet you operate, including which signals are advisory and which are terminal.
