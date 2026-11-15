---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
time-to-read: 30m
prereqs: []
---

# SRE Foundations

## Key Questions
Questions this page equips you to answer:

1. Your service SLO is 99.9%. Latency SLO is p99 < 200ms. Which metric is harder to achieve and why?
2. An engineer wants to push a risky change but the team has consumed 80% of the error budget for the month. How do you make the decision?
3. Toil is consuming 60% of on-call time. What is the right process for turning this into engineering work?
4. A new service has no historical data to set an SLO. What process do you use to set the initial SLO?

## Mental Model

SRE is a discipline for applying software engineering to operations problems. The core insight: reliability is not a property that you achieve once and maintain passively — it is a property you continuously negotiate against the cost of achieving it. **100% reliability is wrong**. It means you are not spending your risk budget on shipping features, which is the activity that creates the value that users are paying for.

The error budget operationalizes this trade-off. It converts the abstract tension between reliability and velocity into a concrete, shared, quantitative signal: "we have this much unreliability left this month." When the budget is ample, the right call is to ship. When the budget is depleted, the right call is to stabilize. This removes the purely social negotiation between product and platform.

## Control Flow / Architecture

### SLA / SLO / SLI hierarchy

```
SLA  (Service Level Agreement)
  └── contractual consequence of missing the SLO
      e.g., "if availability drops below 99.5%, customers receive a 10% credit"

SLO  (Service Level Objective)
  └── internal reliability target derived from user needs
      e.g., "99.9% of requests succeed over any 30-day rolling window"

SLI  (Service Level Indicator)
  └── the metric that measures the property being promised
      e.g., rate(http_requests_total{status=~"2.."}[5m]) / rate(http_requests_total[5m])
```

SLOs should be set **below** the service's actual technical capability. This creates a buffer between the SLO and the SLA. Running at the exact reliability limit of your infrastructure means every incident burns error budget; running at 99.95% against a 99.9% SLO gives room for planned maintenance and normal operational variance.

### Error budget derivation

```
SLO:  99.9% availability over 30 days
      ↓
Error budget = 100% - 99.9% = 0.1% of 30-day window
             = 0.001 × 30 days × 24 hr × 60 min
             = 43.8 minutes of downtime per 30 days
```

## Internal Mechanics

### 1. The 50% engineering cap

SREs should spend no more than 50% of their time on operational work (toil, on-call response, manual intervention). The other 50% is engineering work that eliminates or reduces future operational work.

Enforcement mechanism: if a team consistently exceeds 50% ops time, the SRE manager transfers excess tickets back to the product development team. This creates a structural incentive for product teams to invest in reliability — they absorb their own operational load when the system is not reliable enough.

This is not a suggestion; it is the mechanism by which SRE teams avoid becoming an ops team with a fancier name.

### 2. Toil: definition and measurement

Toil is operational work with all of these properties:
- **Manual**: requires human execution (vs automated execution).
- **Repetitive**: occurs regularly for the same type of event.
- **Automatable**: could be done by a computer given current technology.
- **Tactical**: no lasting value beyond executing the immediate task.
- **O(n) with growth**: work increases as the service or fleet grows.

Not all operational work is toil. Responding to a novel incident, designing a runbook, or mentoring a new on-call engineer is operational work but not toil.

**Measuring toil**:
```
Track per on-call shift: minutes spent on each page disposition
- Page category: alert type
- Action taken: manual fix / monitor / auto-resolved / escalated
- Time spent: minutes to acknowledge + minutes to resolve
- Recurrence: how many times this alert fired this month

Aggregate weekly: toil_hours_per_week = sum(manual_fix_minutes) / 60
Target: < 50% of on-call hours
Alert threshold: > 60% toil for two consecutive weeks → escalate to engineering project
```

**Turning toil into engineering work**:
1. Quantify: track hours/week for 4 weeks with specific categories.
2. Identify the highest-value target: the toil category consuming the most hours.
3. Frame as engineering project: estimated hours to automate vs weekly savings × remaining life of the system.
4. Prioritize in sprint planning against feature work. Toil that exceeds the 50% cap is not optional; it is a reliability tax that must be paid.

### 3. SLO setting process for new services

Without historical data, use this sequence:
1. **Define user need**: what reliability does the user require? "The training job scheduler must successfully launch jobs within 5 minutes of submission 99% of the time." This comes from product requirements, not from infrastructure capability.
2. **Map to SLI**: what metric measures this? `rate(job_launch_success[5m]) / rate(job_launch_attempts[5m])` for availability; `histogram_quantile(0.99, rate(job_launch_duration_seconds_bucket[5m]))` for latency.
3. **Set a conservative initial SLO**: start at what you can reliably achieve, not at what users would theoretically prefer. 99.0% is a better starting SLO than 99.9% if you don't have data.
4. **Validate against dependencies**: if you depend on a service with a 99.5% SLO, you cannot commit to 99.9%. Your SLO must account for dependency reliability.
5. **Tighten over time**: revisit after 3 months of production data. Move the SLO to the right level based on observed reliability and user feedback.

### 4. Error budget policy design

**Soft policy** (advisory):
- Track error budget consumption weekly.
- Present at monthly reliability review.
- Budget at > 70% consumed: "caution" — all non-essential changes require SRE sign-off.
- Budget exhausted: "freeze" — advisory recommendation to pause risky changes.

**Hard policy** (automated enforcement):
- At 100% budget consumed: automated feature flag rollbacks on services that were deployed in the current budget window.
- At > 90% consumed in first 10 days of month: automatic review gate on CI/CD pipeline for services touching the relevant SLO.

Hard policies require investment to implement and executive buy-in to enforce. They are worth it for high-stakes services where the social cost of enforcement conversations is high or where teams are too large for informal enforcement.

### 5. Latency SLO vs availability SLO

**Availability SLO (99.9%)**: requires 99.9% of all requests to succeed. With 1,000 req/s, this allows 1 failing request per second on average, or about 43.8 minutes of 100% downtime per month. The headroom at low traffic volumes is small in absolute terms but easy to reason about.

**Latency SLO (p99 < 200ms)**: requires 99% of requests to complete within 200ms. p99 is the 99th percentile — the slowest 1% of requests. This is harder to achieve for several reasons:
- **Tail latency is driven by rare events**: GC pauses, lock contention, cache misses, CPU scheduling hiccups. These are not present in every request and are hard to eliminate entirely.
- **p99 compounds across distributed calls**: if your service calls 5 downstream services, each with p99 of 200ms, your own p99 is not 200ms — it is higher, because tail events from any of the 5 services add latency.
- **p99 is sensitive to traffic composition**: a single slow request type can dominate the p99. A mixed workload (fast health checks + slow inference calls) will have misleadingly high p99 if not segmented by request type.

For most services, latency SLOs are harder to maintain reliably than availability SLOs at equivalent percentage targets.

### 6. Reliability for AI infrastructure

The cost of unreliability is quantifiable for training workloads:

```
95% job completion rate vs 99% job completion rate:
  95%: 5% of jobs fail and must restart. If average restart cost = 50% of job duration,
       effective GPU utilization = 95% × 100% + 5% × 50% = 97.5%.
  99%: 1% fail. Effective utilization = 99% × 100% + 1% × 50% = 99.5%.

At 1,000 A100s × $3/hr = $3,000/hr:
  95% completion: $73/hr lost to failures
  99% completion: $15/hr lost to failures
  Delta: $58/hr × 8,760 hr/yr = $508,080/yr on a 1,000-GPU cluster
```

This is the business case for investing in checkpointing, fault-tolerant training, and reliable scheduling — not reliability for its own sake.

## Operational Relevance

- **SLOs must be revisited as the service matures.** An SLO set at launch based on capability may be too loose or too tight after 6 months of production data. Stale SLOs lose team confidence.
- **Error budgets only work if they are shared with product teams.** An error budget that only SREs see cannot change product team behavior. Make it visible in team reviews.
- **Toil tracking requires a culture of honesty.** If on-call engineers under-report toil because they think it will reflect poorly on them, the measurement is useless. Toil measurement is a systems diagnosis tool, not a performance evaluation.

## Debugging / Failure Scenarios

### Scenario: Error budget exhausted, team wants to ship a high-priority feature

The hard policy answer: if the error budget is depleted, risky deployments are paused until budget recovers (i.e., until the window rolls forward and old bad minutes fall out of the 30-day window).

The soft policy process:
1. Calculate: how much budget remains? Is it zero or just very low?
2. Assess: what is the risk profile of the change? Can it be deployed with a canary at 1% and an automated rollback trigger?
3. Decide: if the feature has a hard deadline and the change can be de-risked to below the budget threshold, proceed with increased monitoring intensity. Document the decision.
4. Never: deplete the error budget below zero without a formal incident review.

## Observability

- **Error budget remaining as a dashboard**: burn rate (budget consumption per unit time vs budget allocation rate), remaining budget in hours, projected budget exhaustion date at current burn rate.
- **Toil hours per person per week**: tracked per category; alert when > 50% of any person's on-call time is toil.
- **SLI trend over time**: not just compliance (are we meeting the SLO?) but trend (is reliability improving or degrading quarter-over-quarter?).

## References
- Beyer, Jones, Petoff, Murphy. "Site Reliability Engineering". Google. Chapters 1–4.
- Beyer, Murphy, Rensin, Kawahara, Thorne. "The Site Reliability Workbook". Google. Chapter 2.
- Forsgren, Humble, Kim. "Accelerate". DORA metrics and their relation to reliability.
- Dekker. "The Field Guide to Understanding Human Error". Second edition.

## Labs
- [sli-slo-budget-lab.md](labs/sli-slo-budget-lab.md)
- [error-budget-review-lab.md](labs/error-budget-review-lab.md)
- [production-readiness-review-lab.md](labs/production-readiness-review-lab.md)
- [fast-burn-rollout-drill.md](labs/fast-burn-rollout-drill.md)
- [postmortem-writing-lab.md](labs/postmortem-writing-lab.md)
