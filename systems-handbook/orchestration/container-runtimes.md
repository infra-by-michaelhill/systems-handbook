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
1. What is the exact call chain from kubelet `RunPodSandbox` to the first process in a container, and where can startup fail?
2. Why does Kubernetes require a pod sandbox (pause container), and what operational symptoms appear if the sandbox dies?
3. How do OCI image/runtime specs map to containerd snapshot preparation and runc execution?
4. What does `containerd-shim-runc-v2` do, and why is it a separate process instead of embedding all lifecycle logic in containerd?
5. How does overlayfs copy-up work, and why can writes to large pre-existing files cause sudden disk amplification?
6. Why does PID 1 in containers change signal handling and zombie reaping behavior, and how does that affect graceful shutdown?
7. How do image layer cache misses drive scheduling startup latency and node churn effects?
8. Which runtime signals distinguish CRI API failure, snapshotter failure, CNI failure, and OCI runtime failure?

## Mental Model
Kubernetes does not run containers directly; kubelet orchestrates a runtime stack through CRI.

- kubelet: desired pod state on node.
- CRI runtime (containerd/CRI-O): image management, sandbox/container lifecycle.
- OCI runtime (runc): low-level namespace/cgroup process creation.

A Pod is built in two stages:

1. Sandbox creation (network namespace anchor).
2. Container creation/starts inside that sandbox context.

Runtime reliability depends on clean boundaries between these layers and fast node-local storage/network operations.

## Control Flow / Architecture
### CRI lifecycle flow
1. kubelet calls `RunPodSandbox`.
2. Runtime creates sandbox container and namespace context.
3. kubelet calls `CreateContainer` for each container spec.
4. Runtime prepares rootfs from image layers/snapshots.
5. kubelet calls `StartContainer`.
6. Runtime reports state via `ContainerStatus` and event stream.

### Component roles
- containerd:
  - CRI plugin endpoint.
  - Content store, image metadata, snapshot orchestration.
  - Delegates execution to shim + OCI runtime.
- shim (`containerd-shim-runc-v2`):
  - Parent of container processes.
  - Keeps stdio/status lifecycle independent from containerd daemon restarts.
- runc:
  - Applies OCI runtime spec to create namespaces/cgroups/mounts and exec init.

### Why CRI exists
CRI decouples kubelet from Docker-specific APIs and allows interchangeable runtimes with a stable gRPC contract.

## Internal Mechanics
### OCI specifications in practice
- Image spec:
  - Layer blobs, manifest/index, config JSON.
- Runtime spec:
  - `config.json` describing process args/env, mounts, namespaces, cgroups, capabilities.
- Distribution spec:
  - Registry API semantics for push/pull.

Runtime path:

- Pull image manifests/layers -> unpack -> snapshot -> construct OCI bundle -> invoke runtime.

### containerd architecture details
Key stores/components:

- Content store:
  - CAS for layer blobs and metadata.
- Snapshotter:
  - Presents mountable filesystem snapshots (overlayfs, btrfs, etc).
- Event stream:
  - Lifecycle events consumed by CRI/kubelet status loops.

Shim model benefits:

- Container processes survive containerd restart.
- Per-container lifecycle isolation.
- Correct parent/child signal and exit status handling.

### runc execution steps
At start, runc typically performs:

1. Parse OCI bundle/config.
2. Create namespaces and cgroups.
3. Set uid/gid/capabilities/seccomp settings.
4. Prepare rootfs mounts and `pivot_root`/`chroot` behavior.
5. Exec container init process.

After launch, runc is not the long-lived supervisor in standard flows; shim manages ongoing lifecycle.

### Pod sandbox (pause container)
Pause container holds shared pod namespaces (primarily network, often IPC).

Why it matters:

- App containers join existing sandbox namespaces.
- Pod IP identity is tied to sandbox.

If pause dies:

- Pod namespace anchor is lost.
- Containers may be terminated/recreated depending runtime behavior.
- Pod often cycles through recreation due to sandbox loss.

### Image layers and overlayfs
Overlayfs combines:

- Lower dirs: read-only image layers.
- Upper dir: container writable layer.
- Work dir: overlay bookkeeping.

Copy-up behavior:

- Writing to file from lower layer copies file into upper layer before modification.
- Modifying a large pre-existing file can consume near-file-size additional upper-layer space.

Operational implication: heavy mutable writes in container rootfs produce high write amplification; use volumes for write-heavy data.

### Rootfs and mount construction
Container rootfs assembly includes:

- Snapshot mount.
- Bind mounts for volumes, secrets/configs, projected files.
- Read-only flags and mount propagation options.

Not all paths are equally writable:

- Root layer writable in upper overlay.
- ConfigMap/secret/projected mounts managed separately, usually read-only.

### PID 1 behavior
PID 1 inside container has special semantics:

- Default signal handling differs from normal process assumptions.
- If PID 1 does not forward `SIGTERM`, child processes may not stop gracefully.
- If PID 1 does not reap zombies, process table can accumulate defunct children.

Use minimal init wrappers (`tini`, `dumb-init`) or proper signal/reaping logic in entrypoint.

## Operational Relevance
- Startup latency and reliability are often node-local runtime/storage issues, not scheduler issues.
- Large image pulls increase cold-start time and can cause cascading node pressure during scale events.
- Overlayfs misuse (write-heavy rootfs) causes unpredictable disk utilization and evictions.
- PID 1 mistakes directly cause rollout/drain delays due to slow or failed termination.

Useful runtime commands:

```bash
crictl ps -a
crictl pods
crictl inspectp <podid>
crictl inspect <containerid>
ctr -n k8s.io images ls
ctr -n k8s.io containers ls
journalctl -u kubelet -u containerd --since "30 min ago"
```

## Debugging / Failure Scenarios
### Scenario: Pod stuck in `ContainerCreating`
Check in order:

1. Sandbox creation errors (`RunPodSandbox`), often CNI related.
2. Image pull/unpack failures.
3. Snapshot mount or filesystem capacity issues.
4. Volume mount and permissions failures.
5. OCI runtime start errors (seccomp/cgroup/capability mismatches).

### Scenario: Pod repeatedly restarts after runtime daemon restart
Potential causes:

- Shim lifecycle mismatch or orphan issues.
- Sandbox not recovered cleanly.
- Kubelet stale state requiring resync.

### Scenario: Node disk fills unexpectedly
Potential causes:

- Overlay upperdir growth from write-heavy workloads.
- Image layer churn and GC lag.
- Log growth under `/var/log/containers` and runtime paths.

### Scenario: Graceful termination not working
Potential causes:

- PID 1 not handling `SIGTERM`.
- Shell-form entrypoint swallowing signals.
- Blocking preStop hooks.

### Scenario: Large image causes scheduling delay spikes
Mechanism:

- Scheduler binds quickly.
- Kubelet waits on image pull/decompress.
- Pod readiness lag appears as "scheduling" issue to users.

Mitigations:

- Pre-pull caches on node pools.
- Smaller images and layer reuse.
- Registry locality and bandwidth controls.

## Observability
- CRI/runtime:
  - `RunPodSandbox`, `CreateContainer`, `StartContainer` latency/error rates.
  - Runtime operation retries and failure codes.
- Image/snapshot:
  - Pull duration, cache hit ratio, unpack duration.
  - Snapshotter mount errors and upperdir growth.
- Node storage:
  - Disk inode/capacity utilization for runtime paths.
  - Container log throughput and retention compliance.
- Lifecycle correctness:
  - Termination duration percentiles.
  - Forced kill (`SIGKILL`) counts.
  - Sandbox recreation rates.

## References
- OCI Specifications: https://github.com/opencontainers
- Kubernetes CRI docs and design history.
- containerd docs: https://containerd.io/docs/
- containerd CRI plugin architecture docs.
- runc repository and runtime-spec integration notes.
- Kubernetes node and kubelet documentation.
- Rice. "Container Security".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Container Runtimes on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Container Runtimes is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Container Runtimes is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
