---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - orchestration/foundations.md
---

## Key Questions
1. A Pod is stuck in `ContainerCreating`. How do you distinguish CSI attach failure from node-stage/mount failure?
2. Why does `WaitForFirstConsumer` change scheduling outcomes for topology-constrained volumes (zonal disks, local NVMe)?
3. What happens to `ReadWriteOnce` volumes when a node fails hard, and why can failover take minutes?
4. How can bound PVCs and local storage semantics cause `kubectl drain` to hang or require forceful disruption?
5. What is the exact difference between `ControllerPublishVolume` and `NodeStageVolume`, and which side owns retries?
6. Why do StatefulSet replicas require stable identity and per-replica volumes, and what breaks peer discovery when order is violated?
7. How do secret/configMap projected volumes update in running pods, and what propagation delays matter operationally?
8. When should RWX backends (NFS/CephFS/EFS) be used despite weaker performance/locking characteristics than block RWO volumes?

## Mental Model
Kubernetes storage is split into control-plane binding and node-plane mounting.

- Control plane: PVC/PV matching, provisioning, attach orchestration.
- Node plane: filesystem/device setup and bind-mount into container.

Most incidents happen at boundaries:

- Scheduler and storage topology mismatch.
- Attach succeeded but mount failed.
- Node failure leaves stale attachment state and delayed fencing.

Treat storage as a stateful reconciliation pipeline, not a single mount operation.

## Control Flow / Architecture
### PVC -> running pod flow
1. User creates PVC referencing StorageClass or static selector.
2. External provisioner (CSI sidecar) creates backing volume for dynamic provisioning.
3. PV object is created/bound to PVC.
4. Scheduler places Pod, considering node and storage topology constraints.
5. Attach controller triggers `ControllerPublishVolume` if backend requires attach.
6. Node plugin performs `NodeStageVolume` (format/mount global path).
7. Node plugin performs `NodePublishVolume` (bind mount into pod path).
8. Kubelet starts container after volume setup success.

### Components
- PV controller / attach-detach controller in controller manager.
- CSI external sidecars (provisioner, attacher, snapshotter, resizer).
- CSI controller plugin (cluster-scoped ops).
- CSI node plugin (node-local mount/publish ops).

## Internal Mechanics
### PV/PVC binding and reclaim policy
Access modes:

- `ReadWriteOnce` (RWO)
- `ReadWriteMany` (RWX)
- `ReadOnlyMany` (ROX)

Reclaim policy:

- `Delete`: remove backend asset on release.
- `Retain`: keep asset for manual recovery.
- `Recycle`: legacy behavior, rarely used.

Bound PVCs can block disruptive operations when workloads depend on persistent local attachment semantics.

### StorageClass and dynamic provisioning
StorageClass controls:

- Provisioner driver.
- Backend parameters.
- Binding mode.

`WaitForFirstConsumer`:

- Defers provisioning/binding until pod scheduling context is known.
- Prevents creating volume in wrong zone/node before pod placement.

Without it, early binding can force unschedulable pod-volume topology combinations.

### CSI call semantics
Controller plugin typically handles:

- `CreateVolume`, `DeleteVolume`
- `ControllerPublishVolume` (attach)
- `ControllerUnpublishVolume` (detach)

Node plugin handles:

- `NodeStageVolume` (global node path prepare)
- `NodePublishVolume` (pod-specific bind mount)
- Corresponding unstage/unpublish cleanup.

Attach success does not imply mount success; failures are independent and must be debugged separately.

### Attach/detach under node failure
On node failure:

- Control plane marks node NotReady.
- Attach-detach logic waits for safety timeouts/fencing assumptions.
- Volume may remain attached until cloud/backend confirms detach or force-detach.
- Replacement pod scheduling can stall on `Multi-Attach` protection.

### StatefulSet storage behavior
StatefulSet provides:

- Stable ordinal identities.
- Per-replica PVC templates.
- Ordered startup/termination by default.
- Commonly paired with headless service for stable DNS.

If identities/ordering are bypassed, quorum systems can fail peer discovery or elect wrong members.

### Volume types and operational semantics
- `emptyDir`:
  - Node-local ephemeral storage.
  - Optional memory-backed mode (`medium: Memory`).
- `hostPath`:
  - Direct host filesystem exposure; high security and portability risk.
- ConfigMap/Secret/projected volumes:
  - Managed file projection with eventual update propagation.

Secret/config update behavior:

- kubelet periodically refreshes projected data.
- App may need file watch or reload logic; updates are not process-env rewrites.

### RWX backends
Common options:

- NFS: simple, common, weaker consistency/performance under high concurrency.
- CephFS: distributed scale and stronger semantics with complexity overhead.
- EFS/cloud RWX services: managed ops, variable latency and throughput models.

Locking and concurrent write semantics vary by backend and client behavior; application-level assumptions must match backend reality.

### Snapshots and clones
VolumeSnapshot flow:

1. Snapshot CR created.
2. CSI snapshotter invokes backend snapshot API.
3. Snapshot content object tracks provider artifact.
4. Restore/clone creates new PVC from snapshot source.

Point-in-time correctness requires workload quiescence or app-consistent snapshot procedure where needed.

## Operational Relevance
- Storage path is often the dominant source of pod startup tail latency in stateful clusters.
- Topology-aware binding (`WaitForFirstConsumer`) avoids chronic unschedulable states.
- Node failure recovery SLO for stateful workloads depends on attach/detach fencing behavior.
- Drain and maintenance operations must account for storage semantics, not only pod controller ownership.

Useful commands:

```bash
kubectl get pv,pvc,storageclass -A
kubectl describe pvc <pvc>
kubectl describe pod <pod>
kubectl get volumeattachments.storage.k8s.io
kubectl logs -n kube-system <csi-controller-pod>
kubectl logs -n kube-system <csi-node-pod> -c <node-plugin-container>
```

## Debugging / Failure Scenarios
### Scenario: Pod stuck in `ContainerCreating`
1. Check pod events for attach vs mount-specific failures.
2. Inspect `VolumeAttachment` objects and status.
3. Inspect CSI controller logs for attach calls.
4. Inspect CSI node logs for stage/publish and filesystem errors.
5. Validate node device visibility and mount points.

### Scenario: Drain hangs on stateful node
Likely causes:

- PDB restrictions.
- Pods without higher-level controller.
- Local storage semantics (`emptyDir`/local PV) and eviction safeguards.

Actions:

- Enumerate blocking pods and eviction errors.
- Adjust disruption policy intentionally.
- For local PV workloads, coordinate controlled failover/migration.

### Scenario: Node fails, replacement pod cannot attach volume
Likely causes:

- Stale attachment on failed node.
- Cloud/backend detach lag.
- Driver bug in attach-detach reconciliation.

Actions:

- Confirm old attachment state.
- Force-detach only with data safety validation.
- Verify node fencing and backend health.

### Scenario: StatefulSet peers fail discovery
Likely causes:

- Headless service misconfiguration.
- Broken ordinal DNS assumptions.
- Startup ordering and readiness gating mismatch.

### Scenario: Secret rotated but app still uses old value
Likely causes:

- App reads secret only at startup.
- File watch/reload missing.
- Projection refresh delay window.

## Observability
- Provisioning/attach/mount latency histograms by StorageClass/driver.
- Volume operation error rates by CSI RPC method.
- Pending PVC count and age.
- `VolumeAttachment` stale age and detach lag.
- Pod startup time decomposition (schedule vs volume vs image vs app init).
- Snapshot creation/restore latency and failure rates.
- Backend-specific metrics: IOPS, queue depth, filesystem/mount errors.

## References
- Kubernetes storage concepts and CSI docs.
- CSI specification: https://github.com/container-storage-interface/spec
- External-provisioner/attacher/snapshotter sidecar docs.
- StatefulSet docs and design notes.
- Kubernetes volume snapshot docs.
- Ibryam, Huss. "Kubernetes Patterns" (stateful patterns).

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Storage on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Storage is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Storage is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
