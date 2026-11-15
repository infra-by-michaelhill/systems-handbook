---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - sre/production-readiness.md
---

# Lab: Production Readiness Review

**Type**: Hands-on Lab
**Section**: sre/production-readiness.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor

## Objective

Write a concise production-readiness review for a service or training platform change using real operational criteria: dependencies, rollback, observability, capacity, and recovery behavior.

## Setup

```bash
mkdir -p ~/labs/sre/production-readiness-review
cd ~/labs/sre/production-readiness-review
cat > scenario.txt <<'EOF'
Change: launch a new internal embedding service on GPU-backed nodes
Traffic target: 3k req/s peak
Hard dependencies: Redis feature cache, object store for model weights
Soft dependency: recommendation service for optional reranking
Rollback exists but has never been timed
Alerting exists for 5xx and p99 but has never been test-fired
Checkpoint/weight reload after node restart takes 7 minutes
EOF
```

## Exercises

### Exercise 1: Write the PRR summary
Write:
- one-paragraph system summary
- one-paragraph risk summary

### Exercise 2: Classify findings
Create two short lists:
- blockers before launch
- observations acceptable for a follow-up window

### Exercise 3: Write the decision
End with one of:
- approve
- approve with follow-up actions
- block pending fixes

and explain why in three sentences.

## Validation
- the review should identify at least one blocker tied to tested rollback or unverified alerting
- the output should read like an operating decision, not a feature review

## Teardown

```bash
rm -rf ~/labs/sre/production-readiness-review
```

## Discussion
The point of this lab is judgment compression. A good PRR artifact makes the risk and the decision obvious to people who did not build the service.
