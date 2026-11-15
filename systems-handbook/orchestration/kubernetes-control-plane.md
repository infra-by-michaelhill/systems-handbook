---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - orchestration/foundations.md
---

## Key Questions
1. What is the exact request path through API server from credential presentation to etcd write, and where can a request be rejected?
2. A mutating webhook times out during a deployment surge. How do `failurePolicy: Ignore` vs `Fail` change blast radius?
3. API latency spikes cluster-wide when operators run broad `LIST` queries. How does APF prevent control-plane starvation?
4. etcd p99 fsync rises to 50 ms. Which Kubernetes symptoms appear first: watch lag, scheduling delay, controller backlog, or kubelet failures?
5. How does service account token validation differ between legacy secret-backed tokens and projected bound tokens?
6. Controller-manager leader election flaps. What control loops are delayed, and what consistency risks exist?
7. During etcd restore, what data and identity caveats can create split-brain or stale-node behavior?
8. Which cloud-controller-manager functions are in the critical path for node readiness, service load balancers, and volume attach lifecycle?

## Mental Model
The control plane is a chain of independent but coupled subsystems.

- API server: policy-enforced state transition gateway.
- etcd: linearizable persistence and watch source.
- Scheduler/controller-manager: asynchronous reconcilers over observed state.
- cloud-controller-manager: cloud-specific reconciliation adapters.

Failures are usually queueing and latency failures before hard outages.

- Slow etcd disk -> slow API writes -> controller/scheduler backlog.
- Admission/webhook latency -> API queue growth -> watch lag.
- Leader-election instability -> reconcile gaps and delayed convergence.

Operate the control plane as a low-latency transactional system with strict SLOs on storage and request path.

## Control Flow / Architecture
### API request lifecycle
1. Authentication:
   - x509 client certs, bearer tokens (service account/JWT), OIDC, webhook authn.
2. Authorization:
   - RBAC and other authorizers evaluate requested verb/resource/scope.
3. Admission:
   - Mutating admission chain (built-ins + mutating webhooks).
   - Validating admission chain (built-ins + validating webhooks).
4. Persistence:
   - Object validation/defaulting/field management.
   - Storage operation via etcd-backed storage layer.
5. Fan-out:
   - Watch clients observe resulting object changes.

### Control-plane components and responsibilities
- kube-apiserver:
  - Stateless frontend; scales horizontally.
  - Centralizes authn/authz/admission and watch multiplexing.
  - In healthy production clusters, a single API server commonly sustains on the order of `~500-2000` requests/sec depending on watch mix, admission cost, and object size.
- etcd:
  - Raft-based consensus, MVCC KV storage.
- kube-controller-manager:
  - Runs core controllers; typically active-passive via leader election.
- kube-scheduler:
  - Reads pending pods, writes bindings.
- cloud-controller-manager:
  - Node cloud metadata, route/node CIDR integration, external LBs, cloud volumes.

## Internal Mechanics
### Authentication chain details
API server can enable multiple authenticators simultaneously.

- Evaluated in configured order until one succeeds.
- Failure to authenticate means request is anonymous or rejected depending config.

Common modes:

- Client cert auth:
  - Maps cert subject/group to Kubernetes user info.
- Service account bearer tokens:
  - JWT signed by cluster issuer key; validated issuer/audience/signature.
- OIDC:
  - External IdP JWT validation and claim mapping.
- Webhook:
  - Delegated authn decision to external service.

Legacy vs bound service account tokens:

- Legacy:
  - Long-lived secret-backed tokens, static unless rotated manually.
- Bound tokens:
  - Projected, audience-scoped, time-bounded, pod-bound identity semantics.

### Authorization and RBAC evaluation
RBAC authorizer checks whether subject has rule granting verb on resource/subresource/namespace.

- Default deny: no matching allow rule means forbidden.
- Aggregated ClusterRoles combine rules via labels into higher-level role definitions.

Operational trap: control-plane add-ons often fail silently after RBAC changes because they lose required list/watch/update verbs.

### Admission chain mechanics
Order matters:

1. Mutating admission plugins/webhooks run first.
2. Object is re-validated after mutation.
3. Validating admission plugins/webhooks run on final object.

Webhook failure behavior:

- `failurePolicy: Fail`:
  - API request rejected on timeout/error.
  - Safer for strict policy, riskier for availability.
- `failurePolicy: Ignore`:
  - Request continues when webhook unavailable.
  - Better availability, weaker policy guarantees during outage.
- Timeout budgets matter: the webhook timeout ceiling is `10s`, which is already long enough to stall deploys and controller loops if a popular webhook goes unhealthy.

Built-ins to reason about explicitly:

- `LimitRanger`
- `ResourceQuota`
- Pod security admission modes.

### API Priority and Fairness (APF)
APF classifies requests into flows using FlowSchema and PriorityLevelConfiguration.

- Concurrency shares allocate processing seats.
- Queues isolate traffic classes.
- Long-running and expensive requests can still consume seats and create tail latency.
- Watch traffic is a first-class workload: a `~1000`-node cluster often carries `10K+` active watches once kubelets, controllers, operators, and human tooling are included.

Operational tuning targets:

- Protect watch and control traffic from bulk admin queries.
- Separate system controllers from user batch API traffic.
- Limit abusive clients via APF + API server rate limiting.

### etcd internals for Kubernetes operators
Relevant storage layout pattern:

- `/registry/<resource>/<namespace>/<name>` for most namespaced resources.

Operationally critical mechanics:

- MVCC revisions drive `resourceVersion` and watches.
- Compaction removes old revisions; stale watchers must relist.
- Defragmentation reclaims backend space after heavy churn.
- Disk fsync latency directly impacts write path and watch freshness.
- Raft election sensitivity to network partitions and latency spikes.
- Treat etcd write latency as a hard control-plane SLO: sustained write or WAL fsync latency under `~10 ms` is a healthy target, while `>50 ms` is usually already visible as scheduling and reconciliation lag.

Failure pattern:

- High fsync latency -> write commit delay -> API latency increase -> controller queue growth.

### etcd backup and restore
Snapshot process:

1. Capture point-in-time snapshot from healthy member/API-compatible command path.
2. Verify snapshot integrity.
3. Restore into new data dirs with fresh cluster metadata/token where required.
4. Repoint control-plane components to restored cluster.

Caveats:

- Restored cluster identity and member config must be coherent.
- Stale node/controller state may require reconciliation churn after restore.
- Secrets and cert validity windows still apply; restore does not fix expired PKI.

### Controller manager leader election
Leader election uses Lease objects.

- One active leader runs reconcile loops.
- Followers observe and stand by.
- On leader loss or lease expiry, failover occurs.

Failure modes:

- Slow API server can cause false lease loss and leadership flapping.
- Prolonged no-leader windows delay deployment rollout, endpoint updates, node lifecycle handling.

### cloud-controller-manager mechanics
Key loops:

- Node initialization from cloud metadata/provider IDs.
- Route/node CIDR and networking integration depending cloud model.
- Service type `LoadBalancer` provisioning.
- Cloud volume attach/detach reconciliation.

If CCM is unhealthy:

- New load balancers remain pending.
- Node cloud-specific fields/taints may not resolve.
- Volume lifecycle operations can stall.

## Operational Relevance
- Control-plane performance is the upper bound on cluster convergence speed.
- API admission and APF policy choices determine whether the cluster fails closed or degrades gracefully under pressure.
- etcd disk and network quality are non-negotiable; control plane reliability cannot exceed etcd reliability.
- Leader-election stability is as important as binary process uptime.

Baseline operator commands:

```bash
kubectl get --raw /readyz?verbose
kubectl get --raw /metrics | head
kubectl auth can-i --as=system:serviceaccount:ns:sa get pods -n ns
kubectl get apf,flowschemas,prioritylevelconfigurations
ETCDCTL_API=3 etcdctl endpoint status -w table
ETCDCTL_API=3 etcdctl endpoint health
```

## Debugging / Failure Scenarios
### Scenario: admission path outage
Symptoms:

- API requests timing out or failing only for resources covered by webhooks.
- Mutating/validating webhook timeout events.

Actions:

1. Identify failing webhook configurations and timeout settings.
2. Decide temporary fail-open/fail-closed posture by risk class.
3. Isolate webhook service/network/DNS failures.
4. Reduce webhook latency and scope.

### Scenario: API starvation during large cluster events
Symptoms:

- Watch lag, controller reconcile delay, scheduler latency growth.
- Heavy `LIST`/`WATCH` consumers competing for seats.

Actions:

1. Inspect APF queue metrics and rejected/queued requests.
2. Reclassify noisy flows and adjust seat shares.
3. Limit bulk administrative query patterns.

### Scenario: etcd high latency and frequent leader changes
Actions:

1. Verify disk IOPS/fsync latency on all members.
2. Check inter-member RTT and packet loss.
3. Ensure members are odd-count quorum set and not overloaded.
4. Trigger compaction/defrag if backend bloat is significant.

### Scenario: controller-manager leader flapping
Actions:

1. Check Lease renewal timing and API server latency.
2. Confirm clock sync and network path stability.
3. Tune election timings cautiously after root cause understood.

### Scenario: LoadBalancer services pending indefinitely
Likely causes:

- cloud-controller-manager down or underprivileged.
- Cloud API quota/permission errors.
- Provider integration misconfiguration.

## Observability
Control-plane observability should be partitioned by request stage and reconciler stage.

- API server:
  - Request rate/latency/error by verb/resource/subresource.
  - Admission webhook latency/failure by webhook.
  - APF queue depth, seat utilization, dispatch latency.
- etcd:
  - Fsync latency, backend size, compaction/defrag cadence.
  - Leader changes and quorum health.
  - Watch progress and slow watcher counts.
- Controller manager:
  - Workqueue depth, retries, reconcile durations.
  - Leader election transitions.
- Cloud controller manager:
  - LB provision latency/error rates.
  - Volume attach/detach operation durations.
  - Node initialization loop lag.

SLI examples:

- P99 mutating request latency.
- Time from Deployment spec change to all new pods ready.
- Endpoint update propagation latency.

## References
- Kubernetes API access control docs: authn/authz/admission.
- Kubernetes APF docs and KEP-1040.
- etcd operations and disaster recovery docs: https://etcd.io/docs/
- Kubernetes controller manager and leader election docs.
- Kubernetes cloud-controller-manager docs.
- API Machinery SIG design discussions and KEPs.
- Hausenblas, Schimanski. "Programming Kubernetes".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Control Plane on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Control Plane is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Control Plane is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
