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

# Progressive Delivery

## Key Questions
Questions this page equips you to answer:

1. An Argo Rollouts AnalysisRun returns `Inconclusive` on every canary. What are the three most common causes and how do you diagnose each?
2. You configure a canary with `weight: 10` in Argo Rollouts but traffic metrics show 50% going to the canary. What is the likely cause?
3. Design a progressive delivery pipeline for an ML model serving endpoint. What metrics replace error rate and latency? How do you baseline a model that has never served production traffic?
4. A canary promotion runs automatically at 2am, promotes to 100%, and causes an incident. How do you prevent automated promotion during off-hours without slowing normal release velocity?

## Mental Model

Progressive delivery is the operationalization of canary releases: a framework that automates the decision to promote or roll back based on real-time metric analysis, eliminating the human in the loop for routine releases while preserving the ability to abort.

The key distinction from basic canary: **progressive delivery is declarative**. You specify desired behavior (promote when error rate is within 1% of baseline for 10 minutes), and the system executes that policy autonomously. The engineer's job shifts from watching dashboards during deploys to writing and validating the analysis policy.

The risk: automated promotion can promote broken code if the analysis policy is wrong. A policy that checks p50 latency instead of p99, or that uses an absolute threshold instead of a baseline-relative threshold, will pass canaries that should fail. **The analysis template is as important as the code being deployed.**

## Control Flow / Architecture

### Argo Rollouts component model

```
Rollout CRD
  ├── spec.strategy.canary
  │     ├── steps[]           # sequence of pause/setWeight/analysis steps
  │     ├── trafficRouting    # Istio / ALB / NGINX integration
  │     └── analysis          # inline or template reference
  │
AnalysisTemplate CRD          # reusable metric analysis definition
  └── spec.metrics[]
        ├── provider: prometheus / datadog / wavefront / web
        ├── successCondition / failureCondition (CEL expressions)
        └── consecutiveErrorLimit / inconclusiveLimit

AnalysisRun CRD               # instantiation of AnalysisTemplate for a specific rollout
  └── status.phase: Running | Successful | Failed | Inconclusive | Error

Experiment CRD                # run two versions simultaneously for A/B comparison
```

Traffic flow with Istio integration:
```
Ingress
  └── Istio VirtualService (weight: 90/10)
        ├── stable-service  →  stable pods (ReplicaSet v1)
        └── canary-service  →  canary pods (ReplicaSet v2)
```

### Step progression

```yaml
steps:
  - setWeight: 5            # 5% to canary
  - pause: {duration: 5m}  # bake time
  - analysis:               # AnalysisRun: must pass to continue
      templates:
        - templateName: success-rate
  - setWeight: 20
  - pause: {duration: 10m}
  - analysis:
      templates:
        - templateName: success-rate
        - templateName: latency-p99
  - setWeight: 50
  - pause: {}               # indefinite pause: human approval required
  - setWeight: 100          # full promotion
```

In practice, rollout controllers usually evaluate analysis on `30-60s` cadences, but user-facing services often still need `15-60m` of total bake time across steps before full confidence is justified.

## Internal Mechanics

### 1. AnalysisTemplate design

An AnalysisTemplate defines what to measure and what counts as pass/fail. The most common mistake is using absolute thresholds when baseline-relative thresholds are needed.

**Absolute threshold (fragile)**:
```yaml
metrics:
  - name: error-rate
    successCondition: result[0] < 0.01   # fails on high-traffic days when baseline is 0.5%
    provider:
      prometheus:
        address: http://prometheus:9090
        query: |
          sum(rate(http_requests_total{status=~"5..",version="{{args.canary-hash}}"}[5m]))
          /
          sum(rate(http_requests_total{version="{{args.canary-hash}}"}[5m]))
```

**Baseline-relative threshold (robust)**:
```yaml
metrics:
  - name: error-rate-vs-baseline
    successCondition: result[0] <= 1.1   # canary error rate ≤ 110% of stable
    interval: 1m
    count: 5                              # must pass 5 consecutive 1-minute windows
    provider:
      prometheus:
        address: http://prometheus:9090
        query: |
          (
            sum(rate(http_requests_total{status=~"5..",version="{{args.canary-hash}}"}[5m]))
            /
            sum(rate(http_requests_total{version="{{args.canary-hash}}"}[5m]))
          )
          /
          (
            sum(rate(http_requests_total{status=~"5..",version="{{args.stable-hash}}"}[5m]))
            /
            sum(rate(http_requests_total{version="{{args.stable-hash}}"}[5m]))
          )
```

Args are passed from the Rollout:
```yaml
analysis:
  templates:
    - templateName: error-rate-vs-baseline
  args:
    - name: canary-hash
      valueFrom:
        podTemplateHashValue: Latest
    - name: stable-hash
      valueFrom:
        podTemplateHashValue: Stable
```

### 2. Traffic splitting mechanisms

**Istio VirtualService** (weight-based, per-request):
```yaml
apiVersion: networking.istio.io/v1alpha3
kind: VirtualService
metadata:
  name: my-service
spec:
  http:
    - route:
        - destination:
            host: my-service-stable
          weight: 90
        - destination:
            host: my-service-canary
          weight: 10
```

Argo Rollouts updates the `weight` field automatically as steps progress. The Istio control plane propagates this to Envoy sidecars within seconds.

**Header-based routing** (sticky canary for internal testing):
```yaml
http:
  - match:
      - headers:
          x-canary:
            exact: "true"
    route:
      - destination:
          host: my-service-canary
  - route:
      - destination:
          host: my-service-stable
```

**AWS ALB** (Argo Rollouts `aws-load-balancer-controller` integration):
```yaml
spec:
  strategy:
    canary:
      trafficRouting:
        alb:
          ingress: my-ingress
          servicePort: 80
```
Argo Rollouts updates the ALB TargetGroup weights via the Ingress annotation `alb.ingress.kubernetes.io/conditions`.

**Common traffic splitting misconfiguration**: `weight: 10` in Argo Rollouts but 50% reaching canary pods. Cause: the VirtualService is not being managed by Argo Rollouts — it was created manually and Argo Rollouts does not own it. Check: `kubectl get virtualservice -o jsonpath='{.metadata.annotations}'` and confirm `argo-rollouts.argoproj.io/managed-by-rollouts: true`.

### 3. AnalysisRun failure modes

**`Inconclusive` result**:
1. **Not enough data**: canary traffic is too low to produce non-`NaN` query results. At `weight: 5` on 100 req/s total, canary gets 5 req/s. A 5-minute PromQL window produces 1,500 requests — sufficient for error rate but borderline for p99 latency histograms with many buckets. Fix: increase `weight` to at least 10% before running latency analysis, or extend the measurement window.
2. **NaN from division by zero**: canary has no traffic yet when the AnalysisRun starts. The rate query returns 0/0. Fix: add `or vector(0)` to denominator, or add a `pause: {duration: 2m}` step before the analysis step to let traffic warm up.
3. **Prometheus query error**: wrong label names (version vs app_version vs pod_template_hash). Fix: query Prometheus directly to validate label names before writing the template.

**`Error` result**: the AnalysisRun could not contact the metrics provider. Check: network policy blocking AnalysisRun pod → Prometheus pod, Prometheus service DNS resolution, authentication.

**False positive pass (dangerous)**: analysis passes but canary is bad. Cause: checking the wrong metric (p50 instead of p99), wrong label selector (measuring stable traffic instead of canary traffic), or analysis window too short to see the failure mode.

### 4. Promotion timing controls

**Time-of-day gate** (prevent 2am automated promotions):
```yaml
steps:
  - setWeight: 50
  - pause: {}   # indefinite pause — requires manual approval
```

For scheduled analysis with business hours gating, use an AnalysisTemplate with a Prometheus query that fails outside business hours:
```yaml
- name: business-hours-gate
  successCondition: result[0] == 1
  provider:
    web:
      url: https://internal.api/deployment-gate
      jsonPath: "{$.allowed}"
```

The deployment gate API returns `{"allowed": 1}` only during approved deployment windows.

**Alternative**: use Argo CD ApplicationSet with a generator that only syncs during approved windows, separate from the Rollout progression.

### 5. Progressive delivery for ML model serving

Standard error rate and latency metrics are insufficient for model serving. The model might return HTTP 200 with a low-quality prediction.

**Metrics for ML canary analysis**:

| Metric | PromQL / source | Threshold |
|---|---|---|
| Prediction latency p99 | `histogram_quantile(0.99, rate(model_inference_seconds_bucket[5m]))` | ≤ 1.1× baseline |
| Request error rate | `rate(model_requests_total{status="error"}[5m]) / rate(model_requests_total[5m])` | ≤ 1.05× baseline |
| Output token rate | `rate(tokens_generated_total[5m])` | ≥ 0.9× baseline (drop indicates hang/truncation) |
| Confidence score mean | Custom metric from model code | ≥ 0.95× baseline |
| Downstream business metric | Conversion rate, engagement rate | ≥ 0.98× baseline (needs longer window) |

**Baseline problem for a new model**: if the model has never served production traffic, there is no stable baseline to compare against. Options:
1. **Shadow scoring phase**: run the new model in shadow mode (receiving mirrored traffic, not serving responses) for 24–48 hours to establish baseline distributions.
2. **Offline evaluation gate**: evaluate both models on a holdout dataset before deployment; the canary must not regress by > N% on offline metrics.
3. **Historical stable baseline**: if the new model is a new version of an existing model, use the existing model's metrics as the baseline (same query, different pod label).

**A/B model comparison with Argo Rollouts Experiment**:
```yaml
apiVersion: argoproj.io/v1alpha1
kind: Experiment
spec:
  templates:
    - name: model-v1
      selector:
        matchLabels:
          version: v1
      replicas: 2
    - name: model-v2
      selector:
        matchLabels:
          version: v2
      replicas: 2
  analyses:
    - name: compare-quality
      templateName: ab-model-quality
      args:
        - name: model-a-version
          value: v1
        - name: model-b-version
          value: v2
```

### 6. Rollout kubectl operations

```bash
# Watch rollout progress
kubectl argo rollouts get rollout my-app --watch

# Check AnalysisRun status and metric results
kubectl get analysisrun -l rollouts-pod-template-hash=<hash>
kubectl describe analysisrun <name>   # shows per-metric pass/fail and raw values

# Manual abort (blocks promotion, starts rollback)
kubectl argo rollouts abort my-app

# Manual promotion (skip remaining analysis, promote immediately)
kubectl argo rollouts promote my-app

# Promote one step at a time (respects indefinite pauses)
kubectl argo rollouts promote --full=false my-app
```

## Operational Relevance

- **Ship the analysis template before shipping the feature.** Run the analysis template against stable-vs-stable traffic first; it should always pass. If the template is wrong, you want to know before a canary, not during one.
- **Separate the rollout spec from the analysis spec.** AnalysisTemplates should be owned by the platform team and shared across services. Service teams reference them. This prevents per-service drift where each team writes their own flawed analysis.
- **Progressive delivery does not replace staging.** Staging catches crashes and integration failures before any production traffic. Progressive delivery catches performance regressions and subtle logic errors with real traffic. Both are needed.
- **Track analysis false negative rate.** If canaries promote and later cause incidents, count how many AnalysisRuns passed for those releases. A nonzero false negative rate means your analysis templates need revision.
- **Rollback speed should be measured, not assumed.** Once a canary clearly breaches error or latency policy, automated rollback should typically complete in the low-minute range, ideally around `~2 minutes`, not after another long bake window.

## Debugging / Failure Scenarios

### Scenario: AnalysisRun is Inconclusive, blocking promotion

1. `kubectl describe analysisrun <name>` — find the metric that is inconclusive.
2. Run the PromQL query directly in Prometheus UI: substitute the `{{args.*}}` values manually.
3. Check if the query returns `NaN` or no data. If `NaN`: division by zero — canary has no traffic or metric labels are wrong.
4. Check canary pod count and traffic weight: `kubectl argo rollouts get rollout my-app`.
5. If the issue is insufficient traffic volume, increase the analysis step weight or add a pause before the AnalysisRun to let traffic accumulate.
6. Temporary mitigation: `kubectl argo rollouts promote my-app` with manual sign-off, then fix the template.

### Scenario: Canary promoted but caused an incident

1. Check which AnalysisRun passed: `kubectl get analysisrun -l app=my-app --sort-by=.metadata.creationTimestamp`.
2. `kubectl describe analysisrun <passing-run>` — look at what metric values were measured.
3. Compare the metric values to the incident's error rate / latency. If the measured values do not match the incident's symptoms: wrong pod selector (measured stable traffic, not canary traffic).
4. Check if the analysis window was too short to capture the failure (e.g., failure started 10 minutes after promotion but analysis only ran for 5 minutes).
5. Update the AnalysisTemplate: fix label selectors, extend window, switch to baseline-relative thresholds.

## Observability

- **AnalysisRun result rate**: track Successful / Failed / Inconclusive / Error counts per template. High Inconclusive rate → template reliability issue.
- **Rollback rate per service**: `kubectl argo rollouts get rollout --all-namespaces` — frequent rollbacks indicate test coverage gaps or aggressive release cadence.
- **Canary traffic weight vs actual traffic split**: compare `spec.strategy.canary.weight` to actual Prometheus metrics split. Divergence indicates traffic routing misconfiguration.
- **Time-to-promotion per rollout**: measure from first step to full promotion. Sustained increase → analysis is taking longer, possibly due to metrics lag or step count increase.

## References
- Argo Rollouts documentation (argoproj.github.io/argo-rollouts).
- Argo Rollouts AnalysisTemplate reference (argoproj.github.io/argo-rollouts/features/analysis).
- Istio traffic management documentation (istio.io/docs/tasks/traffic-management).
- Kim et al. "Canary Analysis Service" (Google SRE Workbook chapter 16).

## Labs
- [argo-canary-lab.md](labs/argo-canary-lab.md)
- [expand-contract-lab.md](labs/expand-contract-lab.md)
- [rollback-recommendation-memo-lab.md](labs/rollback-recommendation-memo-lab.md)
