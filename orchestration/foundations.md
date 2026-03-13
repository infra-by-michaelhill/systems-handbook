---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

## Key Questions
1. What happens between `kubectl apply -f deployment.yaml` and the first container process becoming `Running`, and which component can stall each stage?
2. A Pod is `Pending` with seemingly free nodes. Is this scheduler fit failure, quota/admission rejection, or delayed kubelet/runtime execution?
3. How does an etcd watch stream map to controller reconcile behavior, and what breaks when watch connections churn or fall behind?
4. What is the practical difference between Deployment, ReplicaSet, and Pod-level reconciliation loops during rollout and failure recovery?
5. How does kubelet detect dead containers, what role does PLEG play, and what symptoms indicate PLEG starvation?
6. During termination, when does Kubernetes send `SIGTERM`, run `PreStop`, and escalate to `SIGKILL`?
7. When etcd quorum is lost, which Kubernetes actions continue (if any) and which classes of operations fail immediately?
8. Which isolation boundaries are provided by containers, and which risks remain because containers share a kernel?

## Mental Model
Kubernetes is a distributed control system, not a single scheduler binary.

- Desired state: API objects persisted in etcd.
- Observers: controllers, scheduler, kubelet consuming object state.
- Actuators: kubelet and runtime changing node-local reality.
- Feedback: status updates, events, heartbeats, conditions.

The model is level-triggered reconciliation: components repeatedly drive actual state toward desired state. There is no single "apply and done" transaction.

Containers are process isolation constructs on a shared kernel.

- Isolation comes from namespaces, cgroups, mount/pivot root, capability filtering, seccomp/apparmor.
- Isolation does not equal VM-grade kernel isolation; kernel bugs or privileged escapes still cross workload boundaries.

Pods are the unit of scheduling and failure handling.

- All containers in a Pod share network namespace and IP.
- Pod lifecycle semantics, restart policy, probes, and grace periods apply at Pod scope.

## Control Flow / Architecture
### End-to-end path: apply to running process
1. Client sends object to API server (`kubectl apply` does patch/create semantics).
2. API server runs authn, authz, admission, validation, then writes to etcd.
3. Deployment controller observes Deployment and creates/updates ReplicaSet.
4. ReplicaSet controller creates Pod objects to satisfy replica target.
5. Scheduler watches unscheduled Pods, chooses a node, writes `spec.nodeName` (bind).
6. Kubelet on bound node observes PodSpec and calls CRI runtime to create sandbox and containers.
7. CNI configures networking; CSI mounts volumes; image pulls complete.
8. Container process starts; kubelet updates Pod conditions and status.

### Control loops and trigger semantics
- Level-triggered controllers:
  - Reconcile toward current desired state each pass.
  - Missing one event is tolerable if later list/watch catches up.
- Edge-trigger assumptions:
  - Dangerous in Kubernetes because event loss and watch reconnects happen.
  - Robust controllers derive state from object reality, not single event edges.

### Core architectural actors
- etcd: strongly consistent object store and watch source.
- API server: validated, authorized, versioned gateway over state.
- Controller manager: object graph reconcilers (ReplicaSet, Node, Endpoints, Job, etc).
- Scheduler: one-Pod-at-a-time placement with queueing and plugin framework.
- Kubelet: node-local reconciler for Pod execution and node status.

## Internal Mechanics
### The container model in Kubernetes context
A running container is created from OCI image layers and runtime spec, with namespace/cgroup constraints.

- Namespaces: PID, NET, IPC, MNT, UTS, optionally USER.
- cgroups: CPU, memory, pids, I/O constraints and accounting.
- Root filesystem: snapshot/overlay with writable upper layer.
- Security context influences capability set, seccomp, fs permissions.

Operational implication: noisy-neighbor and kernel-surface risks still exist unless hardened policy is applied.

### Pod as scheduling and sharing boundary
- Shared network namespace:
  - Sidecars and app containers communicate over localhost.
  - Port collisions are within Pod scope.
- PID namespace options:
  - Shared process namespace allows cross-container process visibility.
- Init containers:
  - Must complete in order before app containers start.
- Sidecar lifecycle coupling:
  - Pod readiness and shutdown are affected by sidecar behavior.

### etcd watch and resourceVersion
Controllers and kubelets typically run LIST then WATCH pattern.

- LIST returns current objects and a `resourceVersion` checkpoint.
- WATCH streams changes after that version.
- If compaction removes old revisions, watchers get "too old resource version" and must relist.

Optimistic concurrency uses `resourceVersion` on update.

- If object changed since read, update conflicts.
- Controller retries with fresh read-modify-write loop.

When etcd is unavailable or loses quorum:

- API writes fail.
- Most reads degrade or fail depending on API server cache and request path.
- Controllers and scheduler cannot make durable progress.

### API server behavior that matters operationally
- Request chain: authentication -> authorization -> admission -> persistence.
- Watch fan-out: API server multiplexes many watch clients from etcd-backed storage.
- API Priority and Fairness (APF): classifies requests into queues with concurrency shares.

Failure mode: bulk expensive requests can starve latency-sensitive control traffic without APF tuning.

### Controller manager and reconcile mechanics
- Controllers are independent loops keyed by object type/ownership.
- Deployment controller manages rollout strategy and ReplicaSet setpoint.
- ReplicaSet controller enforces pod replica count.
- Node controller manages node liveness and taints.
- Endpoint/EndpointSlice controllers connect Service selectors to backend sets.

Crash behavior:

- On restart, controllers relist state and continue reconciliation.
- Because reconciliation is level-driven, transient controller downtime is usually recoverable without manual repair.

### Kubelet reconciliation and PLEG
Kubelet sync loop compares desired pods from API server against local runtime state.

- Creates/tears down pod sandboxes and containers through CRI.
- Updates status, probe results, and node heartbeat.

PLEG (Pod Lifecycle Event Generator):

- Polls runtime state and generates container lifecycle events for kubelet sync.
- If PLEG is delayed/stuck, kubelet can stop reacting to dead containers or probe changes promptly.

Symptoms of PLEG issues:

- Pods stuck in `ContainerCreating` or stale `Running` despite container exits.
- Kubelet logs indicating PLEG unhealthy thresholds exceeded.

### Pod lifecycle and termination details
Common progression:

- `Pending` (admission/scheduling/image/volume/network setup)
- `ContainerCreating`
- `Running`
- `Terminating`

Termination sequence:

1. API marks pod for deletion and sets grace deadline.
2. Kubelet runs `PreStop` hook (if configured).
3. Kubelet sends `SIGTERM` to container PID 1.
4. After grace period, sends `SIGKILL` to remaining processes.
5. Runtime teardown and volume/network cleanup follow.

If process ignores `SIGTERM`, pod remains terminating until grace expires, then forced kill.

## Operational Relevance
- Most incident response depends on mapping symptoms to the control stage that is failing.
- etcd and API server health dominate cluster control latency.
- Controller lag causes drift between desired and actual replicas/endpoints.
- Kubelet/runtime/CNI/CSI lag causes node-local start failures even when scheduling succeeded.

Practical triage pattern:

1. Confirm object exists and accepted by API server.
2. Confirm owner controllers created expected subordinate objects.
3. Confirm scheduler bound pod.
4. Confirm kubelet received pod and progressed runtime stages.
5. Confirm probes/readiness and service endpoint publication.

## Debugging / Failure Scenarios
### Scenario: Deployment applied, no containers start
1. `kubectl get deploy,rs,pod -o wide` to find where chain stopped.
2. If no Pod objects: Deployment/ReplicaSet reconciliation issue.
3. If Pod unscheduled: scheduler fit/taint/affinity/resource issue.
4. If scheduled but not running: inspect kubelet events for pull, CNI, CSI, CRI errors.

### Scenario: Pod stuck in Pending with free capacity
Likely causes:

- Node selectors/affinity reduce eligible nodes to zero.
- Taints without tolerations.
- Extended resource (GPU) scarcity despite CPU/memory availability.
- Volume topology constraints.

### Scenario: etcd quorum loss
Expected behavior:

- New writes fail broadly.
- Controllers stop converging desired state.
- Scheduler cannot persist bindings.
- Existing containers may keep running on nodes temporarily.

### Scenario: Pod termination hangs
Likely causes:

- Long `terminationGracePeriodSeconds` and uncooperative process.
- Blocking `PreStop` hook.
- Runtime teardown issues.

### Scenario: kubelet appears healthy but pods not updating
Likely causes:

- PLEG unhealthy.
- Runtime event path issues.
- API server watch disruptions.

## Observability
Track each stage separately.

- API layer:
  - API server request latency by verb/resource.
  - 4xx/5xx rate by authn/authz/admission stage.
  - APF queue length and dispatch latency.
- State layer:
  - etcd fsync latency, leader changes, quorum status, watch progress.
- Controller layer:
  - Workqueue depth, reconcile latency, error/retry rates.
- Scheduler layer:
  - Scheduling latency percentiles, unschedulable backlog, plugin failure counts.
- Node layer:
  - Kubelet sync loop latency, PLEG health, runtime operation latency.
- Pod lifecycle:
  - Time from creation -> scheduled -> running -> ready.
  - Termination duration percentiles and forced kill count.

## References
- Kubernetes Architecture: https://kubernetes.io/docs/concepts/architecture/
- API Concepts (resourceVersion, watch, consistency): https://kubernetes.io/docs/reference/using-api/api-concepts/
- kubelet design and node status docs: https://kubernetes.io/docs/reference/command-line-tools-reference/kubelet/
- API Priority and Fairness docs: https://kubernetes.io/docs/concepts/cluster-administration/flow-control/
- Kubernetes SIG API Machinery design proposals and notes.
- Hightower, Burns, Beda. "Kubernetes: Up and Running" (internals chapters).
- Tim Hockin Kubernetes internals talks.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Foundations on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Foundations is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Foundations is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
