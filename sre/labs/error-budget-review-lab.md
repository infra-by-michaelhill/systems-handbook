---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - sre/foundations.md
---

# Lab: Error Budget Review

**Type**: Hands-on Lab
**Section**: sre/foundations.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor

## Objective

Translate an SLO into an explicit monthly error budget and define what actions are allowed when the budget is healthy, at risk, or exhausted.

## Setup

```bash
mkdir -p ~/labs/sre/error-budget
cd ~/labs/sre/error-budget
cat > slo.txt <<'EOF'
Service objective: 99.9% monthly availability
EOF
```

## Exercises

### Exercise 1: Compute the monthly budget
Write down the allowed monthly downtime for 99.9%.

### Exercise 2: Define three policy states
Describe:
- healthy budget
- fast-burn / at-risk
- exhausted

### Exercise 3: Tie policy to change
State what rollout or launch policy changes at each state.

## Validation
- the policy should connect error budget state to operational decision, not only to reporting

## Teardown

```bash
rm -rf ~/labs/sre/error-budget
```

## Discussion
An error budget is only useful if it changes what the team does.
