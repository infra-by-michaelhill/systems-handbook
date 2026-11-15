---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - service-architecture/timeouts-retries-idempotency.md
  - service-architecture/caching-queues-and-backpressure.md
---

# Incident Drill: Cascading Timeout Synthesis

**Type**: Incident Drill
**Section**: service-architecture/timeouts-retries-idempotency.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

An API tier times out broadly after a downstream cache maintenance event. CPU is not saturated, but thread pools are full and retry counts explode. The visible outage is user-facing, but the right mitigation depends on understanding deadline budgets, queueing, and retry amplification together.

## Setup

```bash
mkdir -p ~/labs/service-architecture/cascading-timeout
cd ~/labs/service-architecture/cascading-timeout
cat > evidence.txt <<'EOF'
ingress qps steady
api p99: 140ms -> 4.2s
api worker threads: saturated
cache maintenance started 6 minutes before incident
cache miss rate: 5% -> 68%
db qps: 2x baseline
api retry count: 0 -> 3.1k/s
cpu moderate on api and db
EOF
```

## Exercises

### Exercise 1: Classify the failure loop
State the most likely dominant loop:
- local compute saturation
- retry amplification after cache miss burst
- network partition

### Exercise 2: Choose the first mitigation
Pick one:
- disable or sharply reduce retries and shed optional work
- raise API timeout to 10s
- add more app threads
- increase database connection pool first

### Exercise 3: Write the one-paragraph operator summary
Explain the chain from cache event to user-visible timeout in six sentences or fewer.

## Validation
- you should conclude the incident is a cascading timeout and retry-amplification problem triggered by cache-path disruption
- raising timeouts first should be recognized as likely harmful

## Discussion
This drill is about synthesis under pressure: deadline budgets, queueing, cache misses, and retries are one system whether teams organize around them that way or not.
