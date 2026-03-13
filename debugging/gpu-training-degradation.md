---
type: playbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - linux/foundations.md
  - observability/foundations.md
---

# run short representative step or nccl-tests

## Scenario
Training step time increased and sustained, MFU dropped below baseline, or NCCL collectives became slow/unreliable.

## Fast Triage
- First 5 minutes:
  - Confirm regression against last known-good baseline.
  - Scope to one job, one node subset, or cluster-wide.
- First 15 minutes:
  - Determine whether bottleneck is compute, communication, or input pipeline.
  - Check GPU health (thermals, ECC, XID) and fabric counters.
- First hour:
  - Confirm root cause class (NCCL topology/fabric, hardware throttle/error, data loader bottleneck, config drift).
  - Mitigate (drain nodes, adjust NCCL settings, rollback model/config changes).

## Decision Tree
1. Workload/config change (batch size, model graph, precision, optimizer) caused expected shift.
2. NCCL collective path degraded (algorithm/topology mismatch).
3. Fabric issue (IB/RoCE bandwidth/errors).
4. GPU hardware health issue (thermal throttling, ECC/XID).
5. PCIe/NVLink path degradation.
6. Data loader or storage pipeline bottleneck.

## High-Signal Commands
1. Re-establish baseline and diff changes.
- Compare with last successful run: code commit, hyperparameters, NCCL env, node type, firmware.

2. Validate GPU utilization and memory behavior.

```bash
dcgmi dmon -e 1001,1002,1003
nvidia-smi dmon -s pucm -d 1
```

If SM utilization low with high step time, likely waiting on comms/input.

3. Inspect NCCL diagnostics.

```bash
export NCCL_DEBUG=INFO
# run short representative step or nccl-tests
```

If logs show repeated slow/allreduce warnings or topology fallback, communication path likely.

4. Isolate collective bandwidth with nccl-tests.

```bash
all_reduce_perf -b 8M -e 1G -f 2 -g 1
```

If measured bandwidth << expected for topology, investigate fabric/NVLink/PCIe.

5. Check IB fabric health and throughput.

```bash
ibstat
perfquery -x
ib_send_bw -d <hca> -F
ib_read_bw -d <hca> -F
```

If port errors/retries rise or bandwidth low, fabric path is likely root cause.

6. Check NVLink/PCIe topology and errors.

```bash
nvidia-smi topo -m
nvidia-smi nvlink -e
dmesg -T | egrep -i 'nvrm|xid|pcie|nvlink'
```

If NVLink errors or PCIe link downtraining observed, drain affected nodes.

7. Check thermal and power throttling.

```bash
nvidia-smi --query-gpu=index,temperature.gpu,power.draw,clocks.sm,clocks_throttle_reasons.active --format=csv
```

If clocks throttled by thermal/power reasons, cooling/power cap branch is likely.

8. Check ECC and XID health.

```bash
dcgmi health -g <group> -c
dmesg -T | grep -i xid
```

Interpretation:
- Persistent severe XID or uncorrectable ECC patterns -> drain and hardware escalation.

9. Check data pipeline bottleneck.

```bash
# Python training loop profiling example
py-spy top --pid <trainer_pid>
```

If loader/CPU preprocessing dominates while GPUs idle, input pipeline is bottleneck.

10. Mitigation decision.
- Fabric/NCCL path: reroute/drain bad nodes, adjust NCCL algorithm/env.
- Thermal/power: reduce load temporarily, fix cooling/power policy.
- Data pipeline: increase prefetch/workers, improve storage throughput.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| NCCL topology mismatch | NCCL logs show fallback path and low allreduce bandwidth | Pin correct NCCL settings, topology-aware placement | Topology validation in job launcher |
| Fabric degradation | perfquery errors, low ib_send_bw | Drain/fix fabric links, switch remediation | Continuous IB/RoCE health monitoring |
| Thermal throttling | High temp + throttle reasons active | Restore cooling, remove power cap constraints | Thermal SLO and rack cooling audits |
| ECC/XID hardware faults | Repeated XID/UE ECC on affected nodes | Drain/replace node/GPU | Automated node quarantine policy |
| Data loader bottleneck | GPU idle while CPU loader busy | Optimize input pipeline, cache data locally | Data pipeline perf tests per model |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- MFU regression >20% persists after quick branch checks.
- Hardware health counters show repeated severe faults.
- Cluster-wide training throughput impact spans multiple jobs/teams.

Escalate to:
- GPU platform team (fabric/topology/driver).
- Storage/data pipeline team for input bottlenecks.
- Hardware ops for node/GPU replacement.

Bring:
- Baseline vs current MFU and step time.
- NCCL logs and nccl-tests results.
- Fabric counters and GPU health outputs.
- Node list affected and timeline.

## Debrief
- What changed before regression (code/config/topology/firmware)?
- Were fabric and GPU health alerts timely?
- Did job placement violate topology assumptions?
- Were bad nodes auto-drained quickly enough?
- What benchmark/regression test should gate future rollouts?

## References
- [hardware/gpu-architecture.md](../hardware/gpu-architecture.md)
- [hardware/network-hardware.md](../hardware/network-hardware.md)
- [hardware/power-and-thermal.md](../hardware/power-and-thermal.md)
- [hardware/hardware-observability.md](../hardware/hardware-observability.md)
- [compute-platforms/gpu-clusters.md](../compute-platforms/gpu-clusters.md)
