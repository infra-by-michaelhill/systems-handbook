---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - service-architecture/foundations.md
  - service-architecture/timeouts-retries-idempotency.md
---

# Lab: Retry Storm Incident Drill

**Type**: Incident Drill
**Section**: service-architecture/timeouts-retries-idempotency.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Shell, Python 3.10+, and a text editor

## Objective
Practice identifying a retry storm from a small evidence set and choosing the smallest safe mitigation before the downstream service collapses completely.

## Prerequisites

### Prior Reading
- [Service Architecture Foundations](../foundations.md)
- [Timeouts, Retries, and Idempotency](../timeouts-retries-idempotency.md)
- [Rate Limiting and Overload](../rate-limiting-and-overload.md)

## Setup

```bash
mkdir -p ~/labs/service-architecture/retry-storm
cd ~/labs/service-architecture/retry-storm
cat > timeline.txt <<'EOF'
12:00 deploy gateway-v214
12:03 checkout p99 rises from 180ms to 1.8s
12:04 checkout 5xx climbs from 0.2% to 2.5%
12:05 payments CPU 65% -> 92%
12:06 payments QPS 900 -> 2600
12:07 gateway incoming QPS steady at 900
12:08 payments timeout count 40/s -> 900/s
12:09 gateway retry count 0/s -> 1700/s
12:10 payments saturated, queue wait 2.3s
EOF
```

Create `queries.txt`:

```text
sum(rate(gateway_requests_total{route="/checkout"}[5m]))
sum(rate(gateway_retries_total{route="/checkout"}[5m]))
sum(rate(payments_requests_total[5m]))
histogram_quantile(0.99, sum by (le) (rate(payments_request_duration_seconds_bucket[5m])))
sum(rate(payments_timeouts_total[5m]))
```

Create `notes.md` and answer these questions during the drill:
- What changed first?
- Is the primary fault more likely upstream, downstream, or policy-induced?
- Which metric most strongly distinguishes original demand from amplified demand?
- What single mitigation would you try first?
- What evidence would tell you the mitigation worked?

## Exercises

### Exercise 1: Reconstruct the sequence
- Read `timeline.txt`.
- Write a four-line incident summary:
  - trigger
  - user impact
  - likely control loop failure
  - immediate risk if no mitigation happens

### Exercise 2: Identify the amplification point
- Compare incoming gateway QPS to payments QPS.
- Compare retry count to timeout count.
- State whether the downstream is the original fault or is now mostly carrying amplified traffic.

### Exercise 3: Choose the first mitigation
Pick one and justify it in `notes.md`:
- disable retries at the gateway
- raise payments worker concurrency
- increase gateway timeout
- scale payments blindly

Only one of those is the best first move given the evidence.

### Exercise 4: Define the confirmation signals
Write the exact signals you would watch for 5 minutes after mitigation:
- retry rate
- downstream request rate
- queue wait
- user-facing p99

Decide which two must improve first for you to keep the mitigation.

## Validation
You should conclude all of the following:
- original gateway demand stayed roughly flat
- downstream load was amplified by retries
- increasing timeouts first would likely worsen queueing
- the smallest safe first mitigation is to reduce or disable retries before changing capacity

## Teardown

```bash
rm -rf ~/labs/service-architecture/retry-storm
```

## Discussion
This drill is intentionally small. Real incidents provide more data, but the core reasoning is the same: compare original demand to attempted demand, find the control loop that is multiplying work, and cut amplification before you chase every downstream symptom.
