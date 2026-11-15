---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - observability/foundations.md
---

## Key Questions
1. With a 99.9% monthly availability SLO, do two 10-minute outages violate the SLO, and how much budget remains?
2. How do you choose p99 vs p99.9 latency SLOs without creating statistically unstable measurements?
3. Burn-rate alert fires at 14x. What does that imply for time-to-budget-exhaustion?
4. What SLI should be used for batch systems where user requests are not continuous RPC traffic?
5. If 80% of budget is consumed by week 2, what release policy action should trigger immediately?
6. How do you define a first SLO for a new service with no historical baseline?
7. Why should internal platform services (DNS, auth, scheduler) have explicit SLOs even without direct external users?
8. How do toil and error budget policies interact when reliability debt is recurring?

## Mental Model
SLOs are risk budgets, not vanity uptime numbers.

- SLI: measured behavior.
- SLO: target threshold over window.
- SLA: contractual commitment with consequences.

Error budget translates reliability target into allowed failure capacity.

- Teams spend budget on change velocity and absorb incidents.
- Budget burn rate guides urgency and release controls.

Good SLO systems align product, engineering, and operations decisions under one quantitative policy.

## Control Flow / Architecture
### SLO control loop
1. Define SLI and windowed objective.
2. Compute real-time compliance and remaining budget.
3. Evaluate burn-rate alerts (fast and slow windows).
4. Trigger policy actions (freeze/review/escalation).
5. Review incidents and adjust instrumentation or objective as needed.

### Windows and reporting
- Rolling windows:
  - Better operational feedback and burn detection.
- Calendar windows:
  - Useful for external SLA/legal reporting.

Most teams need both views, with rolling as operational primary.

## Internal Mechanics
### Definitions and math
Example SLO:

- Availability SLO: 99.9% over 30 days.
- Error budget fraction: 0.1%.

Allowed downtime over 30 days:

- `30d * 24h * 60m * 0.001 = 43.2 minutes`.

Two 10-minute outages consume 20 minutes.

- Remaining budget: 23.2 minutes.
- SLO still met until budget exhausted.

### SLI selection
Good SLI characteristics:

- User-visible impact.
- Objective and measurable.
- Stable enough for action.

Common SLIs:

- Availability: successful requests / total valid requests.
- Latency: fraction of requests below threshold.
- Correctness: result validity/error class.
- Throughput/capacity: only when user impact depends directly.

Batch SLI examples:

- Job completion by deadline.
- Success ratio of scheduled batch runs.
- End-to-end data freshness lag.

### Error budget policy mechanics
Typical policy thresholds (organization-specific):

- Healthy burn: normal release velocity.
- Elevated burn (for example >50% consumed early window): mandatory reliability review, change risk reduction.
- Critical burn: feature freeze except reliability/security work.

Ownership should be joint:

- Product and engineering co-own tradeoff between delivery speed and reliability risk.

### Burn-rate interpretation
Burn rate formula:

- `burn_rate = observed_error_rate / allowed_error_rate`.

At burn rate `14.4x`, a 30-day budget is consumed in about:

- `30 days / 14.4 ~= 2.08 days` (about 50 hours).

Alert windows are often tuned to detect both severe fast incidents and sustained moderate degradation.

### Toil integration
Toil criteria:

- Manual, repetitive, automatable, low enduring value.

Sustained high budget burn often correlates with reliability toil debt.

Policy linkage:

- Budget burn can justify automation investment and temporary feature slowdown.
- Toil cap (for example ~50% engineering time) protects long-term reliability capacity.

### SLO lifecycle
- New service:
  - Start with provisional SLO from user expectations + architecture limits.
  - Tighten/adjust after baseline data and incident learning.
- Mature service:
  - Tighten only with demonstrated capability and instrumentation confidence.
  - Loosen only with explicit stakeholder agreement and business rationale.

## Operational Relevance
- SLOs provide objective incident priority and release governance.
- Burn-rate alerts reduce time-to-detection for meaningful reliability risk.
- Error budget policy prevents repeated "ship through outage" behavior.
- Internal service SLOs prevent hidden dependency fragility from degrading product SLOs.

Example availability SLI query skeleton:

```promql
1 - (
  sum(rate(http_requests_total{service="api",code=~"5.."}[5m]))
  /
  sum(rate(http_requests_total{service="api"}[5m]))
)
```

## Debugging / Failure Scenarios
### Scenario: team says SLO met but users complain
Likely causes:

- Wrong SLI definition (not user-visible).
- Aggregation hides tenant/region outliers.
- Measurement path excludes critical failure classes.

### Scenario: p99.9 SLO unstable
The core statistical reason: to estimate the Nth percentile with confidence, you need enough samples that the percentile falls in a populated region of the distribution. For p99, 1 in 100 requests is an outlier — at 1k req/s you get ~10 data points per second in the tail, which is enough. For p99.9, 1 in 1000 requests qualifies — at 1k req/s that is 1 data point per second. Any measurement window shorter than ~60 seconds contains fewer than 60 p99.9 candidates, making the estimate highly variable. At 100 req/s, a 5-minute window contains only 30 p99.9 candidates — statistically insufficient for a stable SLI.

Histogram bucket layout compounds this: if your buckets are `[0.1, 0.5, 1.0, 5.0]` but actual p99.9 latencies cluster between 0.5s and 1.0s, `histogram_quantile(0.999, ...)` interpolates linearly within that bucket and the estimate can move significantly with small changes in the distribution.

Likely causes:

- Insufficient request volume: p99.9 requires ~10× more traffic than p99 for equivalent estimation stability.
- Sparse buckets around the tail: bucket boundaries don't bracket the actual tail distribution tightly.
- Short measurement window amplifying variance.

Mitigations:

- Switch to p99 objective at lower traffic volumes; reserve p99.9 for high-volume services (>10k req/s).
- Add histogram buckets in the range where p99–p99.9 actually falls (instrument-then-tune bucket boundaries).
- Use longer measurement windows (10m or 30m) to accumulate enough tail samples, accepting slower SLO feedback latency.
- Split traffic by cohort (region, tier) and set SLOs per cohort where volume supports it.

### Scenario: budget consumed early but releases continue
Root issue:

- Policy not enforced or lacks clear ownership.

Actions:

- Trigger reliability freeze per policy.
- Require recovery plan with measurable milestones.

### Scenario: new service no historical data
Approach:

1. Define initial user-critical SLI and conservative target.
2. Instrument before GA.
3. Review after first incident cycle and adjust.

## Observability
Track SLO system health itself:

- SLI freshness and data completeness.
- Error budget remaining over time.
- Burn-rate by service and by objective.
- Alert trigger quality (precision/recall proxies: page-to-action ratio).
- Policy actions invoked (freeze count, waiver frequency).
- Toil indicators tied to recurring reliability causes.

Example burn-rate query pattern:

```promql
(
  rate(errors_total[1h]) / rate(requests_total[1h])
) / allowed_error_rate
```

## References
- "Site Reliability Engineering" (SLO and error budget chapters).
- "The Site Reliability Workbook" (practical SLO implementation).
- Google SRE "Embracing Risk" chapter.
- OpenSLO specification.
- Sloth SLO tooling documentation.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Slo And Error Budgets on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Slo And Error Budgets is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Slo And Error Budgets is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
