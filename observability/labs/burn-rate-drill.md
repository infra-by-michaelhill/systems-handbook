---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - observability/slo-and-error-budgets.md
---

# Incident Drill: Burn Rate Triage

**Type**: Incident Drill
**Section**: observability/slo-and-error-budgets.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

An alert fires for fast-burn error budget consumption on a customer API. Engineers argue that the absolute error rate is “still low.” You need to determine whether this is a real paging event and what the next question should be.

## Setup

```bash
mkdir -p ~/labs/observability/burn-rate
cd ~/labs/observability/burn-rate
cat > evidence.txt <<'EOF'
service monthly availability objective: 99.9%
5m error rate: 2.4%
1h error rate: 1.8%
traffic steady
two regions affected, one region healthy
latency also elevated in affected regions
EOF
```

## Exercises

### Exercise 1: Decide whether the alert is justified
State whether this is fast-burn, slow-burn, or noise.

### Exercise 2: Explain why absolute error rate is the wrong argument
Relate 99.9% objective to the observed error rates.

### Exercise 3: Pick the next operational question
Choose one:
- are dashboards visually red enough
- which dependency or region boundary explains the asymmetry
- should we lower the SLO
- should we disable alerts

## Validation
You should conclude the alert is real, the burn is severe relative to a 99.9% objective, and regional asymmetry is the next high-signal branch.

## Discussion
This drill focuses on using SLOs as an operational decision tool rather than as a reporting artifact.
