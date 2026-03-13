---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/checkpointing-at-scale.md
---

# Incident Drill: Failed Training Recovery

**Type**: Incident Drill
**Section**: ml-systems/checkpointing-at-scale.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A long-running training job restarts after node loss, but loss immediately diverges and step counters no longer line up. The team insists “checkpoint restore worked.” You need to determine whether the restart was actually state-complete.

## Setup

```bash
mkdir -p ~/labs/ml-systems/checkpoint-recovery
cd ~/labs/ml-systems/checkpoint-recovery
cat > evidence.txt <<'EOF'
checkpoint files present: model.pt optimizer.pt
rng_state missing
dataloader position missing
resumed job step counter restored to 18420
loss before failure: 2.31
loss after restore first step: 9.88
throughput normal
cluster/fabric health normal
EOF
```

## Exercises

### Exercise 1: Classify the failure
Decide whether this is more likely:
- infrastructure instability
- numerical instability already in progress
- incomplete checkpoint state

### Exercise 2: Explain the decisive clues
Why do normal throughput and missing RNG/data-loader state matter together?

### Exercise 3: Choose the next action
Pick one:
- keep training and hope it stabilizes
- quarantine hardware
- stop and fix checkpoint completeness before resuming again
- only increase checkpoint frequency

## Validation
You should conclude the restore path is incomplete and the run should not be treated as successfully recoverable until non-model state is captured and validated.

## Discussion
The expensive mistake here is confusing “files existed” with “recovery semantics were correct.”
