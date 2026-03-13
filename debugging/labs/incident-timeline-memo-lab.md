---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - debugging/methodology.md
---

# Lab: Incident Timeline Memo

**Type**: Hands-on Lab
**Section**: debugging/methodology.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor

## Objective

Turn a small evidence set into a clean incident timeline memo that distinguishes observed facts from inferences.

## Setup

```bash
mkdir -p ~/labs/debugging/incident-timeline-memo
cd ~/labs/debugging/incident-timeline-memo
cat > scenario.txt <<'EOF'
12:02 deploy starts
12:06 p99 rises
12:07 alert fires
12:10 rollback initiated
12:12 rollback complete
12:19 p99 returns to baseline
deploy included API and sidecar config change
EOF
```

## Exercises

### Exercise 1: Write the timeline
Produce a short memo with:
- UTC timeline bullets
- one-paragraph impact summary
- one-paragraph “facts vs inferences” section

### Exercise 2: Keep causal claims honest
State clearly what the timeline proves and what it does not.

## Validation
- the memo should distinguish observed sequence from root-cause claim
- timestamps should be explicit and easy to scan

## Teardown

```bash
rm -rf ~/labs/debugging/incident-timeline-memo
```

## Discussion
Timeline quality is a force multiplier. Good timelines reduce wasted debate in live incidents and post-incident review.
