---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - release-engineering/deployment-strategies.md
---

# Lab: Rollback Recommendation Memo

**Type**: Hands-on Lab
**Section**: release-engineering/deployment-strategies.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor

## Objective

Write a short rollback recommendation memo that makes a clear operational decision under incomplete information.

## Setup

```bash
mkdir -p ~/labs/release-engineering/rollback-memo
cd ~/labs/release-engineering/rollback-memo
cat > scenario.txt <<'EOF'
Release type: canary at 15%
Change: new API worker build with serializer rewrite
Impact: canary p99 +220%, canary error rate 3.8%, stable fleet normal
Business pressure: launch tied to partner deadline today
Unknowns: exact hot path not isolated yet
Knowns: regression isolated to new build and started within 10 minutes of rollout
EOF
```

## Exercises

### Exercise 1: Write the memo
Use four short sections:
- current state
- evidence
- recommendation
- next actions after rollback

### Exercise 2: Keep it decision-oriented
Limit yourself to 250 words.

### Exercise 3: Include one uncertainty
State one thing you do not know yet without weakening the decision.

## Validation
- the memo should make a crisp rollback or continue recommendation
- the reasoning should prioritize user impact and reversibility over curiosity

## Teardown

```bash
rm -rf ~/labs/release-engineering/rollback-memo
```

## Discussion
Good rollback memos are short because the decision path is already prioritized. They are not mini-postmortems.
