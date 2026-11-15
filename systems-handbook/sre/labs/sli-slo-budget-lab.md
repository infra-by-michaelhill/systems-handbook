---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
time-to-read: 45m
prereqs:
  - sre/foundations.md
---

# Lab: SLI/SLO Definition and Error Budget Calculation

**Type**: Hands-on Lab
**Section**: sre/foundations.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Text editor; optional: Prometheus/Grafana for PromQL validation

## Objective

Define SLIs and SLOs for an AI inference API, write Prometheus recording and alerting rules for each SLI, and calculate error budget consumption from a simulated incident log. This exercise makes concrete the abstract SLI/SLO/error budget model and gives you the exact PromQL and YAML artifacts used in real SRE practice.

## Prerequisites

### Prior Reading

- [SRE Foundations](../foundations.md) — SLA/SLO/SLI hierarchy, error budget derivation, burn rate

### Optional: Prometheus setup for query validation

```bash
# Docker Compose with Prometheus + fake metrics generator
cat > docker-compose.yml << 'EOF'
version: "3"
services:
  prometheus:
    image: prom/prometheus:latest
    ports:
      - "9090:9090"
    volumes:
      - ./prometheus.yml:/etc/prometheus/prometheus.yml
      - ./rules:/etc/prometheus/rules
EOF

mkdir -p rules
cat > prometheus.yml << 'EOF'
global:
  scrape_interval: 15s
  evaluation_interval: 15s
rule_files:
  - "rules/*.yml"
EOF

docker-compose up -d prometheus
```

## Exercises

### Exercise 1: Define SLIs for an AI inference API

The service: a REST API that serves LLM inference requests. Endpoint: `POST /v1/completions`.

**SLI 1 — Availability**: fraction of requests that succeed (HTTP 2xx response).

Write the PromQL expression:
```
# Instantaneous success ratio over a 5-minute window
sum(rate(http_requests_total{job="inference-api", status=~"2.."}[5m]))
/
sum(rate(http_requests_total{job="inference-api"}[5m]))
```

**SLI 2 — Latency**: fraction of requests that complete within 500ms (95th percentile threshold).

```
# Fraction of requests completing within 500ms
sum(rate(http_request_duration_seconds_bucket{job="inference-api", le="0.5"}[5m]))
/
sum(rate(http_request_duration_seconds_count{job="inference-api"}[5m]))
```

Note: this measures the fraction of requests within the threshold, which is more directly comparable to an SLO than `histogram_quantile`. A latency SLO of "95% of requests < 500ms" means this ratio should be ≥ 0.95.

**Write the recording rules** that pre-compute these SLIs efficiently:

```bash
cat > rules/sli-rules.yml << 'EOF'
groups:
  - name: inference_api_sli
    interval: 30s
    rules:
      # Availability SLI: 5-minute success rate
      - record: job:inference_api_availability:rate5m
        expr: |
          sum(rate(http_requests_total{job="inference-api", status=~"2.."}[5m]))
          /
          sum(rate(http_requests_total{job="inference-api"}[5m]))

      # Availability SLI: 1-hour success rate (for burn rate calculation)
      - record: job:inference_api_availability:rate1h
        expr: |
          sum(rate(http_requests_total{job="inference-api", status=~"2.."}[1h]))
          /
          sum(rate(http_requests_total{job="inference-api"}[1h]))

      # Availability SLI: 6-hour success rate
      - record: job:inference_api_availability:rate6h
        expr: |
          sum(rate(http_requests_total{job="inference-api", status=~"2.."}[6h]))
          /
          sum(rate(http_requests_total{job="inference-api"}[6h]))

      # Latency SLI: fraction of requests within 500ms threshold
      - record: job:inference_api_latency_slo:rate5m
        expr: |
          sum(rate(http_request_duration_seconds_bucket{job="inference-api", le="0.5"}[5m]))
          /
          sum(rate(http_request_duration_seconds_count{job="inference-api"}[5m]))

      # Latency SLI: 1-hour window
      - record: job:inference_api_latency_slo:rate1h
        expr: |
          sum(rate(http_request_duration_seconds_bucket{job="inference-api", le="0.5"}[1h]))
          /
          sum(rate(http_request_duration_seconds_count{job="inference-api"}[1h]))
EOF
```

### Exercise 2: Define SLOs and error budgets

**SLOs**:
- Availability SLO: 99.9% of requests succeed over a 30-day rolling window.
- Latency SLO: 95% of requests complete in < 500ms over a 30-day rolling window.

**Error budget calculation**:

```python
python3 - << 'PYEOF'
# 30-day error budget math
DAYS_PER_MONTH = 30
HOURS_PER_MONTH = DAYS_PER_MONTH * 24
MINUTES_PER_MONTH = HOURS_PER_MONTH * 60
SECONDS_PER_MONTH = MINUTES_PER_MONTH * 60

print("=== Availability SLO: 99.9% ===")
availability_slo = 0.999
allowed_error_fraction = 1 - availability_slo
print(f"Allowed error fraction: {allowed_error_fraction:.4%}")
print(f"  = {allowed_error_fraction * MINUTES_PER_MONTH:.1f} minutes of 100% downtime per month")
print(f"  = {allowed_error_fraction * HOURS_PER_MONTH:.2f} hours")
print(f"  = {allowed_error_fraction * SECONDS_PER_MONTH:.0f} seconds")
print()

print("=== Latency SLO: 95% requests < 500ms ===")
latency_slo = 0.95
allowed_slow_fraction = 1 - latency_slo
print(f"Allowed slow request fraction: {allowed_slow_fraction:.2%}")
# At 1,000 req/s, how many slow requests are allowed?
rps = 1000
allowed_slow_rps = rps * allowed_slow_fraction
print(f"At {rps} req/s: {allowed_slow_rps:.0f} slow requests/second allowed")
# Per month:
allowed_slow_total = rps * SECONDS_PER_MONTH * allowed_slow_fraction
print(f"Per 30 days at {rps} req/s: {allowed_slow_total:,.0f} slow requests allowed")
PYEOF
```

Expected output:
```
=== Availability SLO: 99.9% ===
Allowed error fraction: 0.1000%
  = 43.2 minutes of 100% downtime per month
  = 0.72 hours
  = 2592 seconds

=== Latency SLO: 95% requests < 500ms ===
Allowed slow request fraction: 5.00%
At 1,000 req/s: 50.0 slow requests/second allowed
Per 30 days at 1,000 req/s: 129,600,000 slow requests allowed
```

### Exercise 3: Write burn rate alerting rules

**Burn rate concept**: normal budget consumption rate = 1× (consume 100% of budget in 30 days). A 14.4× burn rate means the budget is consumed in 30/14.4 = 2.08 days.

```
Burn rate = (1 - current_success_rate) / (1 - SLO)
          = error_rate / allowed_error_rate

At 99.9% SLO, allowed error rate = 0.1%
If current error rate = 1.44%:
  burn rate = 1.44% / 0.1% = 14.4×
```

**Multi-window, multi-burn-rate alerting** (Google's recommended approach):

```bash
cat > rules/slo-alerts.yml << 'EOF'
groups:
  - name: inference_api_slo_alerts
    rules:

      # Fast burn: 1h burn rate > 14.4× AND 5m burn rate > 14.4×
      # At 14.4× burn rate: budget exhausted in 2 days
      # This alert catches severe, ongoing outages.
      - alert: InferenceAPIAvailabilitySLOFastBurn
        expr: |
          (
            (1 - job:inference_api_availability:rate1h) / (1 - 0.999) > 14.4
          ) and (
            (1 - job:inference_api_availability:rate5m) / (1 - 0.999) > 14.4
          )
        for: 2m
        labels:
          severity: critical
          slo: availability
        annotations:
          summary: "Inference API availability SLO fast burn"
          description: |
            Error rate is {{ $value | humanizePercentage }} of the SLO burn rate.
            At this rate, the 30-day error budget will be exhausted in
            {{ printf "%.1f" (div 720.0 $value) }} hours.
          runbook: "https://runbooks.internal/inference-api/slo-burn"

      # Slow burn: 6h burn rate > 6× AND 1h burn rate > 6×
      # At 6× burn rate: budget exhausted in 5 days
      # This alert catches elevated error rates that don't trigger the fast-burn alert.
      - alert: InferenceAPIAvailabilitySLOSlowBurn
        expr: |
          (
            (1 - job:inference_api_availability:rate6h) / (1 - 0.999) > 6
          ) and (
            (1 - job:inference_api_availability:rate1h) / (1 - 0.999) > 6
          )
        for: 15m
        labels:
          severity: warning
          slo: availability
        annotations:
          summary: "Inference API availability SLO slow burn"
          description: |
            Error rate is {{ $value | humanizePercentage }} of the SLO burn rate.
            At this rate, the 30-day error budget will be exhausted in
            {{ printf "%.1f" (div 720.0 $value) }} hours.
          runbook: "https://runbooks.internal/inference-api/slo-burn"

      # Latency SLO burn: 1h latency SLI < 94.5% (5% below 95% SLO)
      - alert: InferenceAPILatencySLOBurn
        expr: |
          job:inference_api_latency_slo:rate1h < 0.945
        for: 10m
        labels:
          severity: warning
          slo: latency
        annotations:
          summary: "Inference API latency SLO burn"
          description: "{{ $value | humanizePercentage }} of requests completed within 500ms (SLO: 95%)"
EOF
```

**Why multi-window alerting**: a single short window (5m) has high sensitivity but low precision (false positives on brief spikes). A single long window (1h) misses fast-burning outages. Requiring both short and long windows to exceed the threshold reduces false positives while maintaining responsiveness.

| Alert type | Short window | Long window | Burn rate | Budget exhausted in |
|---|---|---|---|---|
| Fast burn (critical) | 5m | 1h | 14.4× | 2 days |
| Slow burn (warning) | 1h | 6h | 6× | 5 days |
| Very slow burn (info) | 24h | 72h | 1× | 30 days |

### Exercise 4: Calculate error budget consumption from an incident log

Three incidents occurred in the last 30 days:

```python
python3 - << 'PYEOF'
# Availability SLO: 99.9% over 30 days
# Monthly error budget: 43.2 minutes

availability_slo = 0.999
monthly_budget_minutes = (1 - availability_slo) * 30 * 24 * 60
print(f"Monthly availability error budget: {monthly_budget_minutes:.1f} minutes")
print()

# Incidents:
# (a) 45 minutes at 100% error rate
# (b) 2 hours (120 min) at 50% error rate
# (c) 20 minutes at 0% error rate but p95 latency > 2s (latency SLO violation)

incidents = [
    {
        "name": "Incident A: 45 min total outage",
        "duration_min": 45,
        "error_rate": 1.00,
    },
    {
        "name": "Incident B: 2hr partial degradation (50% error rate)",
        "duration_min": 120,
        "error_rate": 0.50,
    },
    {
        "name": "Incident C: 20 min slow responses (p95 > 2s)",
        "duration_min": 20,
        "error_rate": 0.00,  # availability SLO not violated
        "note": "latency SLO violated: affects latency budget, not availability budget"
    },
]

# Bad minutes = duration × error_rate (partial outages consume partial budget)
# This is a simplification; the actual Prometheus recording rule uses
# the fraction of total requests that failed over the SLI window.

print("=== Availability Budget Consumption ===")
total_bad_minutes = 0
for inc in incidents:
    bad_minutes = inc["duration_min"] * inc["error_rate"]
    total_bad_minutes += bad_minutes
    note = inc.get("note", "")
    print(f"{inc['name']}")
    print(f"  Bad minutes: {inc['duration_min']} × {inc['error_rate']:.0%} = {bad_minutes:.1f} min")
    if note:
        print(f"  Note: {note}")
    print()

print(f"Total bad minutes consumed: {total_bad_minutes:.1f}")
print(f"Monthly budget: {monthly_budget_minutes:.1f} minutes")
budget_consumed_pct = (total_bad_minutes / monthly_budget_minutes) * 100
remaining_minutes = monthly_budget_minutes - total_bad_minutes
print(f"Budget consumed: {budget_consumed_pct:.1f}%")
print(f"Remaining: {remaining_minutes:.1f} minutes")
print()

if total_bad_minutes > monthly_budget_minutes:
    print("STATUS: ERROR BUDGET EXHAUSTED")
    overage = total_bad_minutes - monthly_budget_minutes
    print(f"  Overage: {overage:.1f} minutes beyond budget")
    print("  Action: review change freeze policy; prioritize reliability work")
elif budget_consumed_pct > 70:
    print("STATUS: BUDGET CAUTION (>70% consumed)")
    print("  Action: review pending risky changes; increase monitoring on remaining deployments")
else:
    print("STATUS: BUDGET HEALTHY")
    print(f"  {100 - budget_consumed_pct:.1f}% of budget remains")

print()
print("=== Latency Budget Impact ===")
print("Incident C: 20 min of p95 > 2s (latency SLO: 95% < 500ms)")
# At 1,000 req/s, how many requests were slow during 20 minutes?
rps = 1000
# Assume 100% of requests were slow (p95 > 2s means at least 5% are certainly > 2s,
# but the SLI measures fraction within 500ms — if p95 is 2s, then <95% are within 500ms)
# Conservatively: assume 20% of requests exceeded 500ms during the incident
slow_fraction_during_incident = 0.20
bad_requests = rps * 20 * 60 * slow_fraction_during_incident
allowed_slow_fraction = 1 - 0.95  # 5% allowed slow
allowed_slow_requests = rps * 30 * 24 * 3600 * allowed_slow_fraction
budget_consumed = bad_requests / allowed_slow_requests * 100
print(f"Estimated slow requests during incident C: {bad_requests:,.0f}")
print(f"Monthly latency budget (allowed slow requests): {allowed_slow_requests:,.0f}")
print(f"Latency budget consumed by incident C: {budget_consumed:.1f}%")
PYEOF
```

Expected output:
```
Monthly availability error budget: 43.2 minutes

=== Availability Budget Consumption ===
Incident A: 45 min total outage
  Bad minutes: 45 × 100% = 45.0 min

Incident B: 2hr partial degradation (50% error rate)
  Bad minutes: 120 × 50% = 60.0 min

Incident C: 20 min slow responses (p95 > 2s)
  Bad minutes: 20 × 0% = 0.0 min
  Note: latency SLO violated: affects latency budget, not availability budget

Total bad minutes consumed: 105.0
Monthly budget: 43.2 minutes
Budget consumed: 243.1%
Remaining: -61.8 minutes

STATUS: ERROR BUDGET EXHAUSTED
  Overage: 61.8 minutes beyond budget
  Action: review change freeze policy; prioritize reliability work

=== Latency Budget Impact ===
...
```

### Exercise 5: Interpret burn rate at different points during the month

```python
python3 - << 'PYEOF'
# Suppose we are at day 15 of the 30-day window
# and have consumed 105 bad minutes out of a 43.2-minute budget.

day = 15
total_bad_minutes = 105.0
monthly_budget = 43.2

# Burn rate over the first 15 days
actual_error_fraction = total_bad_minutes / (day * 24 * 60)
allowed_error_fraction = 1 - 0.999  # 0.001

burn_rate = actual_error_fraction / allowed_error_fraction
print(f"=== Day {day} of 30 ===")
print(f"Budget consumed: {total_bad_minutes:.1f} min / {monthly_budget:.1f} min = {total_bad_minutes/monthly_budget:.1%}")
print(f"Burn rate: {burn_rate:.1f}× (1× = normal, depletes in 30 days)")
print()
print(f"At {burn_rate:.1f}× burn rate: budget exhausted in {30/burn_rate:.1f} days")
print(f"That was {day - 30/burn_rate:.1f} days ago. Budget is already exhausted.")
print()
print("For the rest of the month to recover:")
remaining_days = 30 - day
print(f"  Remaining days: {remaining_days}")
print(f"  Current overage: {total_bad_minutes - monthly_budget:.1f} minutes")
print(f"  Required: zero additional bad minutes for the remaining {remaining_days} days")
print(f"  → Change freeze recommended")
PYEOF
```

### Exercise 6: Write the complete SLO compliance query

This PromQL query computes the 30-day rolling availability SLO compliance — the number you compare to 99.9%:

```promql
# 30-day rolling availability
sum(
  rate(http_requests_total{job="inference-api", status=~"2.."}[30d])
)
/
sum(
  rate(http_requests_total{job="inference-api"}[30d])
)
```

For the remaining error budget in requests (not time):
```promql
# Error budget remaining as a fraction of total requests
(
  (1 - 0.999)
  -
  (
    1 -
    sum(rate(http_requests_total{job="inference-api", status=~"2.."}[30d]))
    /
    sum(rate(http_requests_total{job="inference-api"}[30d]))
  )
)
/
(1 - 0.999)
```

A result of 1.0 = full budget remaining; 0.0 = budget exactly exhausted; negative = overrun.

## Validation

```python
python3 - << 'PYEOF'
# Verify the error budget math

monthly_budget_min = (1 - 0.999) * 30 * 24 * 60

# Verify incident A consumption
assert abs((45 * 1.0)) - 45.0 < 0.01, "Incident A math wrong"

# Verify incident B consumption
assert abs((120 * 0.5)) - 60.0 < 0.01, "Incident B math wrong"

# Verify total
total = 45.0 + 60.0 + 0.0
assert abs(total - 105.0) < 0.01, "Total consumption wrong"

# Verify budget exhausted
assert total > monthly_budget_min, "Should be exhausted"

# Verify the budget amount itself
assert abs(monthly_budget_min - 43.2) < 0.1, f"Budget should be ~43.2 min, got {monthly_budget_min:.1f}"

print("PASS: All error budget calculations correct")
print(f"  Monthly budget: {monthly_budget_min:.1f} minutes")
print(f"  Consumed: {total:.1f} minutes ({total/monthly_budget_min:.1%} of budget)")
print(f"  Status: EXHAUSTED by {total - monthly_budget_min:.1f} minutes")

# Verify burn rate for a fast-burn scenario
# 1% error rate on 99.9% SLO = 10× burn rate
allowed_error = 0.001
current_error = 0.01
burn_rate = current_error / allowed_error
assert abs(burn_rate - 10.0) < 0.01, f"Burn rate should be 10×, got {burn_rate}"
print(f"\nPASS: Burn rate calculation: {current_error:.1%} error rate = {burn_rate:.0f}× burn rate")

# Verify alerting threshold: 14.4× burn rate exhausts budget in 2 days
exhaustion_hours = 720 / 14.4  # 720 hours in 30 days
assert abs(exhaustion_hours - 50.0) < 0.1, f"Should exhaust in 50 hours, got {exhaustion_hours:.1f}"
print(f"PASS: 14.4× burn rate exhausts 30-day budget in {exhaustion_hours:.0f} hours ≈ 2 days")
PYEOF
```

Pass criteria:
- Error budget math correct within 5%: monthly budget ≈ 43.2 minutes for 99.9% SLO
- Incident log totals: 45 + 60 + 0 = 105 bad minutes (budget exhausted; 99.9% SLO violated)
- Burn rate formula: (current_error_rate) / (1 - SLO)
- Alerting rules: syntactically valid YAML with multi-window burn rate

## Teardown

```bash
docker-compose down 2>/dev/null || true
rm -rf rules/ prometheus.yml docker-compose.yml
```

## Discussion

**What you should have observed**:

1. **The error budget converts abstract reliability into a concrete monthly allowance.** 43.2 minutes doesn't feel like much — one half-hour outage exhausts it. This is intentional: 99.9% is a high bar, and the quantification makes that concrete.

2. **Partial outages consume proportional budget.** Incident B (2 hours at 50% error rate) consumed 60 bad minutes — more than a 45-minute complete outage. This models how users actually experience the service: half your users having a bad experience for 2 hours is worse than all users having a bad experience for 45 minutes.

3. **Multi-window burn rate alerting catches both fast and slow failures.** A 1-minute 100% outage triggers the fast-burn alert immediately. A 24-hour 2% error rate (which would exhaust the budget in 1.5 days) triggers the slow-burn alert after 15 minutes. Neither misses the other.

4. **The latency SLO and availability SLO have separate budgets.** Incident C violated the latency SLO but not the availability SLO. In production, you need recording rules and burn rate alerts for both, and they consume budget independently.

**Production extension**: connect these recording rules to a Grafana dashboard with a burn rate panel, a remaining budget panel (time series over the month), and a projected exhaustion date. Make this dashboard the team's primary reliability KPI display in weekly reviews.
