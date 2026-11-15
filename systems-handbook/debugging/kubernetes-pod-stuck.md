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

# Kubernetes Pod Stuck

## Scenario
Pod remains in `Pending`, `ContainerCreating`, `Terminating`, or `CrashLoopBackOff`, blocking availability or scaling.

## Fast Triage
- First 5 minutes:
  - Identify exact pod phase/reason and latest events.
  - Determine if problem affects one pod or deployment-wide rollout.
- First 15 minutes:
  - Branch by phase: scheduler, image, volume, network, termination, crash.
  - Validate node and control-plane health for assigned/target nodes.
- First hour:
  - Confirm root cause class and restore workload availability.
  - Capture failed events/logs and rollout context.

## Decision Tree
1. Pending due to scheduling constraints (resources/affinity/taints/quota).
2. ContainerCreating due to image pull/auth issues.
3. ContainerCreating due to PVC/CSI attach or mount failure.
4. ContainerCreating due to CNI/network setup failure.
5. Terminating stuck due to app shutdown/finalizer/volume detach.
6. CrashLoopBackOff due to app crash, OOM, bad config, missing dependency.

## High-Signal Commands
1. Get canonical status and events.

```bash
kubectl get pod <pod> -n <ns> -o wide
kubectl describe pod <pod> -n <ns>
kubectl get events -n <ns> --field-selector involvedObject.name=<pod> --sort-by=.lastTimestamp
```

If event reason is explicit (`FailedScheduling`, `ImagePullBackOff`, `FailedMount`), follow matching branch.

2. Pending branch: scheduler/resource checks.

```bash
kubectl describe pod <pod> -n <ns> | sed -n '/Events:/,$p'
kubectl describe node <node>
```

If `Insufficient cpu/memory/nvidia.com/gpu`, capacity or requests mismatch.
If affinity/taint mismatch appears, fix constraints or tolerations.

3. Pending branch: labels/taints/affinity validation.

```bash
kubectl get nodes --show-labels
kubectl describe node <node> | grep -i Taints -A2
```

If no node satisfies required affinity + tolerations, pod remains Pending until spec/pool changes.

4. ContainerCreating image branch.

```bash
kubectl describe pod <pod> -n <ns> | egrep -i 'Image|Pull|BackOff|ErrImage'
```

If auth/registry DNS/connect errors appear, validate imagePullSecret and node egress path.

5. ContainerCreating volume branch.

```bash
kubectl get pvc -n <ns>
kubectl describe pvc <pvc> -n <ns>
kubectl get volumeattachments.storage.k8s.io
```

If PVC Pending or attachment errors, investigate StorageClass/CSI controller health.

6. ContainerCreating network (CNI) branch.

```bash
kubectl -n kube-system get pods -o wide | egrep -i 'cni|calico|cilium|flannel'
kubectl describe node <node> | egrep -i 'network|cni|NotReady'
```

If CNI daemon unhealthy on node, pod sandbox networking cannot complete.

7. Terminating stuck branch.

```bash
kubectl get pod <pod> -n <ns> -o json | jq '.metadata.finalizers, .spec.terminationGracePeriodSeconds'
kubectl logs <pod> -n <ns> --previous
```

If finalizer present and controller unavailable, deletion blocks.
If app ignores SIGTERM, pod waits until grace period then force kill needed.

8. Last-resort force delete (only after branch confirmation).

```bash
kubectl delete pod <pod> -n <ns> --grace-period=0 --force
```

Use only when safe; may orphan resources temporarily.

9. CrashLoopBackOff branch.

```bash
kubectl logs <pod> -n <ns> --previous
kubectl describe pod <pod> -n <ns> | egrep -i 'Exit Code|Reason|OOMKilled|BackOff'
```

Interpretation:
- Exit 137 often OOM/SIGKILL.
- Exit 139 segfault class.
- Exit 1 app-level startup/config failure.

10. Node-level corroboration.

```bash
kubectl describe node <node>
journalctl -u kubelet -n 100
```

If node pressure/NotReady events exist, pod issue may be node health, not workload spec.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Resource shortage or quota | `FailedScheduling` with insufficient resources | Scale node pool, adjust requests/limits/quota | Capacity planning and request hygiene |
| Affinity/taint mismatch | Scheduler events show no matching nodes | Fix affinity/tolerations or node labels | Admission linting for scheduling constraints |
| Image pull/auth failure | `ImagePullBackOff`, auth/network errors | Fix secret/image reference/registry access | Image pull checks in CI and node egress tests |
| PVC/CSI failure | `FailedAttachVolume`/`FailedMount`, PVC Pending | Repair CSI/storage class/backend | Storage health alerts and preflight checks |
| Finalizer/termination deadlock | Pod stuck with finalizer or unresponsive process | Restore controller/remove finalizer carefully | Termination and finalizer lifecycle tests |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Multiple workloads affected by same phase failure.
- CNI/CSI/control-plane components unhealthy.
- Force deletes required repeatedly without root cause.

Escalate to:
- Platform/orchestration team for scheduler/CNI/CSI paths.
- Service owner for CrashLoop app-level issues.
- Cloud/storage team for attach/mount backend faults.

Bring:
- Pod events and describe output.
- Node health and kubelet logs.
- CSI/CNI component status.
- Actions tried and outcomes.

## Debrief
- Was phase-specific branching done immediately?
- Which event signal was most decisive?
- Did rollout policy allow bad pods to stall availability?
- Were requests/affinity/taints validated pre-deploy?
- What automated check prevents recurrence?

## References
- [orchestration/kubernetes-scheduling.md](../orchestration/kubernetes-scheduling.md)
- [orchestration/kubernetes-storage.md](../orchestration/kubernetes-storage.md)
- [orchestration/kubernetes-networking.md](../orchestration/kubernetes-networking.md)
- [orchestration/container-runtimes.md](../orchestration/container-runtimes.md)
- [orchestration/kubernetes-reliability.md](../orchestration/kubernetes-reliability.md)
