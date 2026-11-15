---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - release-engineering/foundations.md
---

# Deployment Strategies

## Key Questions
Questions this page equips you to answer:

1. A rolling deployment is at 30% when you detect increased error rates. What do you do? How does the rollback work and how long does it take?
2. Blue/green deployment switches traffic to green. 2 minutes later you discover a bug. You roll back to blue. What state is lost?
3. Design a canary analysis for a service with 10k req/s. What metrics do you analyze, what thresholds trigger rollback, and what sample size do you need for statistical confidence?
4. A database migration added a non-nullable column. The old version of the code doesn't populate it. A deployment failed halfway through. What is the state of the database and how do you recover?

## Mental Model

Every deployment strategy is a mechanism for controlling three variables: **blast radius** (how many users are affected if this version is bad), **detection time** (how quickly you know it's bad), and **rollback time** (how quickly you can revert). Different strategies make different tradeoffs across these three axes.

No strategy eliminates risk — all of them expose some users to the new version before you have full confidence in it. The goal is to expose the minimum necessary users to build confidence, with fast rollback if confidence fails.

## Control Flow / Architecture

### Strategy comparison

| Strategy | Blast radius control | Detection time | Rollback time | Cost |
|---|---|---|---|---|
| Rolling | Proportional to `maxSurge` | Slow (gradual rollout) | Minutes (re-rollout) | 1× fleet |
| Blue/green | Zero during rollout; all-or-nothing at switch | Fast (test before switch) | Seconds (redirect traffic) | 2× fleet |
| Canary | % of traffic (configurable) | Fast (metrics on real traffic) | Seconds (shift traffic) | ~1× fleet + canary overhead |
| Shadow | Zero (no user traffic to new version) | N/A (synthetic traffic) | N/A | 2× fleet during test |
| Feature flag | Per-user segment | Seconds to minutes | Seconds (toggle flag) | 1× fleet |

## Internal Mechanics

### 1. Rolling deployment

Kubernetes rolling update replaces pods one batch at a time. Controlled by two parameters:

```yaml
spec:
  strategy:
    type: RollingUpdate
    rollingUpdate:
      maxSurge: 1        # Max extra pods above desired count during rollout
      maxUnavailable: 0  # Max pods below desired count during rollout
```

Common starting points:

- Many teams use `maxSurge: 25%` and `maxUnavailable: 25%` for ordinary stateless services.
- More conservative services often start closer to `maxSurge: 1`, `maxUnavailable: 0` to protect capacity during rollout.

**Rollout sequence** with 10 replicas, `maxSurge: 2`, `maxUnavailable: 0`:
1. Start 2 new pods (v2). Total: 10 old + 2 new = 12 pods.
2. When new pods pass readiness probe, terminate 2 old pods. Total: 8 old + 2 new = 10 pods.
3. Repeat until 10 new pods, 0 old pods.

**Readiness probe as a safety mechanism**: if new pods fail the readiness probe, they are never added to the service endpoint list. The rollout stalls but does not take down healthy old pods. A stalled rollout is recoverable; a rollout that marks bad pods as ready and removes healthy old pods is not.

**Scenario: error rate increases at 30%**:
- New pods are serving 30% of traffic (3 of 10 replicas).
- Rollback command: `kubectl rollout undo deployment/my-app`.
- Kubernetes reverses the rolling update: starts old pods, removes new pods.
- Rollback completes when all new pods are replaced by old pods.
- Time: typically 2–10 minutes depending on fleet size, `maxSurge`, and pod startup time.
- During rollback, error rate may spike briefly as remaining new pods continue serving.

### 2. Blue/green deployment

Two complete, identical environments run simultaneously. Traffic is directed entirely to one (blue = stable) while the other (green = new version) is staged.

**Traffic switch**: implemented at the load balancer or ingress layer:
- Kubernetes: swap the `Service` selector from `version: blue` to `version: green`.
- AWS ALB: shift listener rules to the green target group.
- Istio VirtualService: change the route weights from `100% blue` to `100% green`.

**Rollback = switch traffic back**: the blue environment is still running. Rollback is instant — redirect traffic back to blue. No new pods to start, no rollout to wait for.

**What state is lost on rollback**: any writes that went to green after the traffic switch and before rollback. If the application writes to a database, those writes remain. The database is not rolled back with the deployment. This is the primary hazard of blue/green with stateful applications.

**Stateful application considerations**:
- If blue and green share a database: schema changes must be backward-compatible with both versions.
- If blue and green have separate databases: rollback requires reverting writes to the green database — a data reconciliation problem, not a deployment problem.
- For most web services: session data, user-created content, and financial transactions written during the green window are real user actions; they should not be silently discarded on rollback. Design for this.

**Cost**: maintaining two full environments simultaneously. For GPU inference clusters, this doubles GPU cost during the switch window. Acceptable for stateless services; expensive for large model deployments.

### 3. Canary deployment

Route a small, controlled percentage of traffic to the new version while the majority continues on the stable version. Observe metrics on the canary. Promote or rollback based on analysis.

Common operating pattern:

- Start with `1-5%` of traffic and bake for `15-60 minutes`, then widen only if latency, error rate, and business metrics remain within policy.

**Traffic splitting mechanisms**:
- **Istio VirtualService weight**: `weight: 10` on the canary subset → 10% of requests routed to canary pods. Stateless, per-request split.
- **Header-based routing**: route requests with `X-Canary: true` to the canary; useful for internal testing before percentage rollout.
- **Argo Rollouts**: manages traffic shifting automatically via integration with service meshes or ingress controllers.

**Canary analysis design for 10k req/s**:

*Metrics to analyze*:
- **Error rate**: `sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))` — compare canary vs baseline. Target: canary error rate ≤ baseline + 0.1%.
- **p99 latency**: `histogram_quantile(0.99, rate(http_request_duration_seconds_bucket[5m]))` — compare canary vs baseline. Target: canary p99 ≤ baseline × 1.1 (within 10%).
- **Business metric**: conversion rate, add-to-cart rate, checkout completion — only relevant if the change affects these flows.

*Statistical confidence*:
- At 10k req/s with 10% canary: 1,000 req/s to the canary.
- In a 5-minute window: 1,000 × 300 = 300,000 requests.
- For a 1% baseline error rate and detecting a 0.1% absolute increase (to 1.1%): two-proportion z-test requires ~120,000 samples per group. 300,000 samples → sufficient.
- **Practical rule**: at ≥ 100 req/s to the canary, a 5-minute observation window provides sufficient sample size for detecting a 2× increase in error rate.

*Rollback thresholds*:
- Error rate > 2× baseline for 2 consecutive measurement windows.
- p99 latency > 1.5× baseline for 2 consecutive windows.
- Any p99 latency > absolute SLO (e.g., > 500ms regardless of baseline).

### 4. Shadow / mirror deployment

Production traffic is duplicated and sent to the shadow (new version) in addition to the stable version. Users receive responses only from the stable version. Shadow responses are discarded.

**What shadow validates**: whether the new version can handle production traffic patterns without crashing, memory leaking, or producing wildly different responses. Shadow testing at 2× production traffic is effective load testing.

**What shadow does NOT validate**:
- Response correctness at the user level (shadow responses are not served).
- Side effects (if the new version writes to a database, those shadow writes are real and may corrupt production data if not isolated).
- Stateful interactions (shadow does not maintain user session state).

**Infrastructure cost**: 2× fleet during shadow testing window. Typically run for 1–2 hours before a major release.

### 5. Stateful workload deployment and database migrations

Stateless services roll back cleanly. Stateful services (anything with a database) require forward-compatible schema migrations.

**Two-phase migration pattern** for adding a non-nullable column:

Phase 1 (backward-compatible deployment):
```sql
-- Add column as nullable with a default
ALTER TABLE orders ADD COLUMN shipping_provider VARCHAR(50) DEFAULT NULL;
```
Deploy application code that writes the new column when present, reads it if present, and handles NULL gracefully.

Phase 2 (after all old pods are gone):
```sql
-- Backfill existing rows
UPDATE orders SET shipping_provider = 'unknown' WHERE shipping_provider IS NULL;
-- Add NOT NULL constraint
ALTER TABLE orders ALTER COLUMN shipping_provider SET NOT NULL;
```
Deploy application code that requires the column to be non-null.

**The failed mid-deployment scenario**: old code (phase 0) is running on 50% of pods; new code (phase 2, with non-nullable column constraint) is on 50%. Old code inserts rows with `shipping_provider = NULL`. The NOT NULL constraint causes those inserts to fail. Half the fleet is throwing 500s on inserts.

**Recovery**:
1. Immediately roll back to phase 1 code (handles NULL gracefully).
2. Revert the NOT NULL constraint: `ALTER TABLE orders ALTER COLUMN shipping_provider DROP NOT NULL`.
3. Identify and remediate any rows that failed to insert during the broken window.
4. Restart the deployment sequence from phase 1.

**Rule**: never add a NOT NULL constraint to a column in the same deployment as the code that writes it. Always a two-phase migration with a full fleet rollout between phases.

### 6. Blast radius framework

For any deployment, assess before releasing:

| Factor | Questions |
|---|---|
| **Scope** | Is this a critical path? Is this the payment flow, auth flow, or a peripheral feature? |
| **User population** | Does this affect all users or a segment? Is the segment big or small? |
| **Reversibility** | Is this schema change reversible? Is the feature flag togglable in < 30 seconds? |
| **Detection** | Is there an alert that fires within 2 minutes if this breaks? |
| **Rollback speed** | How long does rollback take? Has it been practiced? |

Low blast radius = broad audience, fast detection, fast rollback, reversible change. High blast radius = payment flow, slow detection, 45-minute rollback, irreversible migration. High blast radius deployments require canary analysis before promotion.

## Operational Relevance

- **Kubernetes `rollout undo` is not the same as rollback for stateful apps**: it restores the pod spec, not the database state. Always know whether a deployment's impact is in code alone or in data as well.
- **Test rollback quarterly**: run a rollback drill on a non-critical service. Rollback paths that are never exercised fail when needed.
- **Readiness probe timeout is a rollout speed knob**: a 30-second `initialDelaySeconds` on a 10-replica deployment means the full rollout takes at least 5 minutes. Tune probes to be as fast as correctness allows.
- **Blue/green is expensive for GPU inference**: 2× GPU fleet cost. Prefer canary (which uses ~1.05× fleet) or rolling for cost-sensitive workloads.

## Debugging / Failure Scenarios

### Scenario: Canary at 10% has elevated p99, analysis template is checking p50

This is a metric selection error. p99 latency can be elevated (affecting the slowest 10% of requests) while p50 (median) remains unchanged.

1. Check Argo Rollouts AnalysisRun: `kubectl get analysisrun -l rollouts-pod-template-hash=<canary-hash>`.
2. Query p99 directly: `histogram_quantile(0.99, sum(rate(http_request_duration_seconds_bucket{version="canary"}[5m])) by (le))`.
3. Manually abort the rollout: `kubectl argo rollouts abort <rollout-name>`.
4. Fix the AnalysisTemplate to check both p50 and p99.

### Scenario: Database migration, column constraint failure mid-deployment

See two-phase migration pattern above. Immediate steps:
1. Pause the rollout: `kubectl rollout pause deployment/my-app`.
2. Revert the schema constraint (requires DBA or privileged DB access).
3. Resume with phase 1 code.

## Observability

- **Per-pod error rate during rollout**: alert if any pod subset shows error rate > 2× baseline.
- **Rollout progress duration**: alert if a rolling deployment takes > 3× expected time (may indicate readiness probe failures that are stalling the rollout).
- **Database migration duration**: alert if a migration runs > 30 minutes (may be locking tables and impacting production queries).
- **Traffic weight vs actual traffic split**: verify that Istio/Argo Rollouts weight settings match actual request distribution in metrics. Misconfigured traffic splitting is a silent failure.

## References
- Kubernetes rolling update documentation (kubernetes.io/docs).
- Argo Rollouts documentation (argoproj.github.io/argo-rollouts).
- Humble, Farley. "Continuous Delivery". Chapter 10: Deploying and Releasing Applications.
- "Expand/contract pattern" for database migrations (martinfowler.com/bliki/ParallelChange.html).

## Labs
- Hands-on lab: [rollback-recommendation-memo-lab.md](labs/rollback-recommendation-memo-lab.md)
- Incident drill: [schema-migration-drill.md](labs/schema-migration-drill.md)
- Hands-on lab: [expand-contract-lab.md](labs/expand-contract-lab.md)
