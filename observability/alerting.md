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
1. Why is "CPU > 80%" usually a poor paging alert, and what user-impact signal should replace it?
2. How do you design burn-rate alerts that catch both fast outages and slow degradation without creating noise?
3. During host failure storms, how do Alertmanager grouping/inhibition prevent paging floods?
4. How do you detect when inhibition or silence rules are suppressing critical alerts incorrectly?
5. What routing-label model scales for multi-team ownership without misrouting pages?
6. How do you alert on telemetry pipeline failure itself (dead man's switch) rather than only service metrics?
7. Which measurable signals quantify alert fatigue and prove improvements after policy changes?
8. How do you enforce that every page has a required runbook and clear actionability?

## Mental Model
An alert is a decision to interrupt humans.

- Page alerts: immediate user-impact and immediate action required.
- Ticket alerts: degraded state requiring planned response.
- Informational signals: no interrupt path.

Alert quality is a systems property of:

1. Signal correctness.
2. Rule semantics.
3. Routing and suppression logic.
4. Human response capability.

If an alert fires repeatedly without action, the alert is defective.

## Control Flow / Architecture
### Alert pipeline
1. Metrics/rules evaluated in alert engine (Prometheus rule groups).
2. Firing alerts sent to Alertmanager.
3. Alertmanager applies grouping, inhibition, silence, and routing tree.
4. Notifications delivered to pager/chat/ticket endpoints.
5. Incident response and runbook execution.

### Alertmanager core controls
- Routing tree:
  - Match labels and choose receiver.
- Grouping:
  - Coalesce related alerts to reduce notification storms.
- Inhibition:
  - Suppress dependent alerts when parent/root-cause alert is active.
- Silences:
  - Temporary operator-controlled suppression with expiry.

## Internal Mechanics
### Symptom-first design
Prefer direct user-impact symptoms:

- Availability SLI violations.
- High error-budget burn.
- Significant latency SLO breach.

Cause metrics (CPU, memory, queue) are supporting diagnostics, not page triggers by default.

### Alert taxonomy and routing
- `severity=page`:
  - On-call pager path.
- `severity=ticket`:
  - Issue tracker + business-hours queue.
- `severity=info`:
  - Dashboard/log-only.

Multi-team routing requires stable ownership labels (`team`, `service`, `tier`, `environment`).

### Burn-rate alert math
Given SLO target and window, burn rate is:

- `burn_rate = observed_error_rate / allowed_error_rate`

**Deriving the threshold multiplier:**

For a 99.9% SLO over 30 days, the total allowed error budget is `0.1% × 30d = 43.2 minutes`. If you want an alert to fire when the budget will be exhausted in under 1 hour at the current burn rate:

```
1h / (30d × 24h/d) = 1 / 720 = ~0.14% of budget per hour consumed
Required burn rate = 1h / (allowed budget in hours)
Allowed budget in hours = 30 × 24 × 0.001 = 0.72h
Threshold = 1h / 0.72h ≈ 1.4× → but this fires only when 1h of budget remains
```

The Google SRE approach targets alerting when **2% of 30-day budget is consumed in 1 hour** (implying exhaustion in ~50 hours at current rate):

```
budget_fraction_per_hour = 0.001 / (30 × 24) ≈ 1.39e-6
burn_rate_threshold = 0.02 / 1 hour × (30d / 0.001) = 14.4
```

So **14.4×** means: the service is burning errors 14.4 times faster than allowed. At that rate, a full 30-day budget exhausts in `30d / 14.4 ≈ 2.1 days`. This is the fast-burn alert threshold; it catches outages that would exhaust the budget within ~50 hours.

For slow-burn (catch gradual degradation), a common second tier uses **6×** burn rate over a 6-hour window — fires when budget will be gone in ~5 days.

To adapt for a different SLO or window:
```
threshold = (alert_coverage_fraction) / (window_hours × allowed_error_rate / total_hours)
```

Multiwindow strategy:

- Short window catches fast burns (high sensitivity, higher noise).
- Longer window catches sustained slower burns (lower noise, slower detection).
- Require **both** windows to fire simultaneously to reduce false positives.

Example pairings:

- Fast burn: 5m + 1h windows at 14.4× threshold.
- Slow burn: 30m + 6h windows at 6× threshold.

### Dead man's switch
Alert on absence of expected signals:

- Missing heartbeat metric.
- Missing scrape target.
- Missing rule-evaluation output.

PromQL pattern:

```promql
absent(up{job="critical-service"} == 1)
```

This detects pipeline blindness where threshold alerts cannot fire because data stopped arriving.

### Alert testing and governance
- Rule unit tests (`promtool test rules`).
- Mandatory runbook annotation.
- Ownership label enforcement.
- Post-incident alert review: signal quality and response outcome.

### Alert fatigue mechanics
Common causes:

- Threshold alerts without context windows.
- Missing grouping/inhibition.
- Duplicate alerts across layered systems.
- Ambiguous ownership and no runbook.

Track:

- Alerts per shift.
- Page-to-action ratio.
- Acknowledgement latency.
- Suppression/silence volume.

## Operational Relevance
- Alerting is part of reliability budget: noisy systems consume engineer attention and reduce incident response quality.
- Burn-rate based paging aligns alerts with SLO economics.
- Proper routing and suppression prevents incident storms during correlated failures.

Example alert rule sketch (burn-rate style):

```promql
# fast burn example expression skeleton
(
  rate(request_errors_total[5m]) / rate(request_total[5m])
) > (14.4 * allowed_error_rate)
and
(
  rate(request_errors_total[1h]) / rate(request_total[1h])
) > (14.4 * allowed_error_rate)
```

## Debugging / Failure Scenarios
### Scenario: noisy 3am CPU pages with no action
Fix path:

1. Reclassify as ticket or remove.
2. Replace with user-impact symptom alert.
3. Attach runbook and escalation policy.

### Scenario: notification storm after infra failure
Actions:

- Verify grouping keys include failure domain (cluster/region/service).
- Add inhibition from root-cause alerts to child symptom alerts.
- Tune repeat intervals and grouping delays.

### Scenario: critical alert suppressed unexpectedly
Actions:

1. Inspect active silences and inhibition matches.
2. Validate label overlap logic.
3. Add meta-alert for high-value alert suppression conditions.

### Scenario: alerts stop entirely
Likely cause:

- Rule engine or pipeline outage.

Actions:

- Dead man's switch should page.
- Verify alert evaluation timestamps and Alertmanager health.

## Observability
Observe alerting system health:

- Rule evaluation duration/error rate.
- Number of firing alerts by severity/team.
- Alertmanager notification success/failure by receiver.
- Grouping and inhibition hit rates.
- Silence count and age distribution.
- Page-to-action ratio and ack latency.

Example checks:

```promql
rate(alertmanager_notifications_failed_total[5m])
rate(prometheus_rule_evaluation_failures_total[5m])
```

## References
- Prometheus alerting and rule docs.
- Alertmanager documentation.
- Google SRE book (alerting and incident response chapters).
- Rob Ewaschuk, "My Philosophy on Alerting".
- Turnbull, "The Art of Monitoring".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from fast burn example expression skeleton on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where fast burn example expression skeleton is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where fast burn example expression skeleton is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
