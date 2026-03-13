---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - sre/change-management.md
---

# Incident Drill: Fast Burn During Rollout

**Type**: Incident Drill
**Section**: sre/change-management.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A canary rollout is live at 10% traffic. Error rate is elevated only on the canary subset, and a multi-window burn-rate alert has fired. Product wants to keep rolling because the aggregate fleet still looks “mostly fine.” You are the on-call SRE.

## Setup

```bash
mkdir -p ~/labs/sre/fast-burn-rollout
cd ~/labs/sre/fast-burn-rollout
cat > evidence.txt <<'EOF'
overall fleet error rate: 0.35%
canary error rate: 4.8%
latency on canary also elevated
traffic on stable version normal
release started 12 minutes ago
slo objective 99.9%
EOF
```

## Exercises

### Exercise 1: Decide whether to continue or stop
State the safest decision and why aggregate error rate is misleading.

### Exercise 2: Identify the governing signal
Choose one:
- average fleet CPU
- canary-local SLO impact and burn
- desire to finish rollout quickly
- number of engineers watching the dashboard

### Exercise 3: Define the next handoff artifact
Write down the one-paragraph rollback recommendation you would send.

## Validation
You should conclude the rollout should pause or roll back based on canary-local degradation and burn, not on aggregate fleet smoothing.

## Discussion
This is the operational point of guarded rollout: isolate bad change before fleet-wide blast radius hides inside averages.
