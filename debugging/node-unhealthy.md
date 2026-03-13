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

# Node Unhealthy

## Scenario
Node becomes `NotReady`, is drained by health checks, or shows hardware errors (`MCE`, `XID`, disk faults); workloads are evicted or unavailable.

## Fast Triage
- First 5 minutes:
  - Determine if node is unreachable or only kubelet/control-plane unhealthy.
  - Protect workload by cordon/drain decisions based on impact.
- First 15 minutes:
  - Check kubelet/runtime health, disk pressure, and hardware error logs.
  - Determine transient vs persistent fault class.
- First hour:
  - Decide recover-in-place vs replace node.
  - Capture hardware/software evidence for escalation.

## Decision Tree
1. Host network path failure (node alive, control-plane unreachable).
2. Kubelet/runtime failure (heartbeat lost).
3. Resource pressure (disk, PID, memory) causing NotReady behavior.
4. Hardware fault (CPU MCE, GPU XID/ECC, disk/controller errors).
5. Kernel crash/panic loop.
6. BMC/firmware/platform instability.

## High-Signal Commands
1. Distinguish node failure from network path failure.

```bash
ping -c 3 <node_ip>
ssh <node_ip> 'uptime'
ipmitool -I lanplus -H <bmc_ip> -U <user> -P '<pass>' chassis power status
```

If host unreachable but BMC reachable, host/network path issue likely.
If both unreachable, rack/power/platform incident possible.

2. Confirm Kubernetes node condition timeline.

```bash
kubectl describe node <node>
kubectl get events --field-selector involvedObject.kind=Node,involvedObject.name=<node> --sort-by=.lastTimestamp
```

If transition tied to `Kubelet stopped posting node status`, check kubelet/runtime path.

3. Check kubelet and container runtime.

```bash
systemctl status kubelet
journalctl -u kubelet -n 200
systemctl status containerd
journalctl -u containerd -n 100
```

If kubelet cannot reach API server, investigate control-plane/network.
If runtime down, pods will fail regardless of scheduler state.

4. Check resource pressure conditions.

```bash
df -h
free -h
cat /var/lib/kubelet/config.yaml | head -n 40
```

If `/var/lib/kubelet` or runtime storage full, node may report DiskPressure and become unschedulable.

5. Check kernel and hardware error logs.

```bash
dmesg -T | egrep -i 'mce|machine check|hardware error|xid|i/o error|nvme|edac'
```

Interpretation:
- Repeated uncorrectable errors -> high replacement probability.
- Correctable spikes may be tolerable but require trend monitoring.

6. GPU-specific health checks (if GPU node).

```bash
nvidia-smi -q -d ECC,PERFORMANCE,TEMPERATURE
dmesg -T | grep -i xid
dcgmi health -g <group> -c
```

Severe/persistent XID or ECC uncorrectable patterns usually require drain and hardware escalation.

7. Check disk/runtime path for NotReady triggers.

```bash
df -h /var/lib/kubelet /var/lib/containerd
journalctl -u kubelet | egrep -i 'disk pressure|eviction|image gc'
```

If ephemeral storage exhausted, reclaim images/logs and re-evaluate node condition.

8. If kernel panic suspected, inspect crash artifacts.

```bash
ls -lah /var/crash
```

If vmcore exists, preserve before reboot/cleanup and escalate for kernel-level analysis.

9. BMC/IPMI hardware telemetry.

```bash
ipmitool -I lanplus -H <bmc_ip> -U <user> -P '<pass>' sel list
ipmitool -I lanplus -H <bmc_ip> -U <user> -P '<pass>' sdr list
```

If repeated thermal/power/fan faults, treat as hardware reliability issue, not software-only.

10. Drain vs replace decision.
- Recover in place if transient and no severe hardware errors.
- Replace immediately if:
  - recurrent kernel panics,
  - persistent severe GPU/CPU/memory hardware errors,
  - recurring NotReady flaps despite remediation.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Kubelet/runtime failure | kubelet/containerd inactive or erroring | Restart services, fix root cause (API reachability/runtime config) | Service health checks and auto-remediation |
| Disk pressure | `df` full on kubelet/container runtime paths | Cleanup images/logs, tune eviction/image GC | Ephemeral storage quotas and alerts |
| GPU hardware faults | Persistent severe XID/ECC errors | Drain and replace/repair GPU node | DCGM-based proactive quarantine |
| Kernel/driver crash loop | vmcore/panic logs recurring | Roll back driver/kernel, replace node | Canary kernel/driver rollout |
| Platform hardware issue | IPMI SEL shows power/thermal faults | Hardware maintenance/replacement | Firmware lifecycle and sensor alerting |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Node remains NotReady >15 minutes after basic service recovery.
- Hardware error patterns indicate potential data corruption risk.
- Multiple nodes in same rack/zone show correlated failures.

Escalate to:
- Platform SRE for node lifecycle decisions.
- Hardware ops for BMC/physical remediation.
- Kernel/driver owners for panic or driver faults.

Bring:
- Node condition timeline.
- kubelet/runtime logs.
- dmesg hardware excerpts.
- IPMI SEL/SDR evidence.
- Recover-vs-replace recommendation and rationale.

## Debrief
- Was node-vs-network distinction made early?
- Did health checks drain node quickly enough?
- Were severe hardware errors auto-escalated?
- Were crash artifacts preserved before remediation?
- Should this node class be auto-replaced after N failures?

## References
- [hardware/hardware-observability.md](../hardware/hardware-observability.md)
- [hardware/gpu-architecture.md](../hardware/gpu-architecture.md)
- [hardware/firmware-and-platform.md](../hardware/firmware-and-platform.md)
- [orchestration/kubernetes-reliability.md](../orchestration/kubernetes-reliability.md)
- [linux/debugging.md](../linux/debugging.md)
