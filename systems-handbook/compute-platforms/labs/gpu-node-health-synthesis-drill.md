---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/gpu-node-bringup-and-health.md
  - hardware/gpu-reliability-and-failure-modes.md
---

# Incident Drill: GPU Node Health Synthesis

**Type**: Incident Drill
**Section**: compute-platforms/gpu-node-bringup-and-health.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A subset of training jobs slows down only on one GPU node cohort. Application code, model config, and data pipeline are unchanged. The real answer requires combining scheduler outcomes, GPU reliability signals, and node bring-up context.

## Setup

```bash
mkdir -p ~/labs/compute-platforms/gpu-node-health
cd ~/labs/compute-platforms/gpu-node-health
cat > evidence.txt <<'EOF'
affected cohort: 12 newly imaged nodes
MFU on affected nodes: 36% vs 49% baseline
no fatal XIDs
NVLink replay counters elevated on 4 of 12 nodes
one node shows PCIe NIC link width x8 instead of x16
all nodes passed simple nvidia-smi presence check
new image cohort skipped nccl-tests admission step due to rollout pressure
EOF
```

## Exercises

### Exercise 1: Explain why application-level debugging is low priority
Use the evidence to justify a platform-first branch.

### Exercise 2: Identify the admission failure
State which validation steps should have blocked these nodes from entering production.

### Exercise 3: Choose the first corrective action
Pick one:
- retune the model
- drain the cohort and restore admission validation before re-entry
- only raise job retries
- ignore replay errors until a hard failure appears

## Validation
- you should conclude the issue is a node-health and bring-up quality failure, not a model regression
- the skipped admission validation should be identified as a key operational miss

## Discussion
This is a synthesis drill because no single signal is decisive alone. The answer emerges only when lifecycle, topology, and GPU health evidence are read together.
