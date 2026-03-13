---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - orchestration/kubernetes-reliability.md
---

# Incident Drill: Node Drain and Eviction

**Type**: Incident Drill
**Section**: orchestration/kubernetes-reliability.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

An operator starts draining a node pool before a maintenance window. The rollout stalls, PDB violations appear, and one GPU workload is terminated without checkpointing. You need to identify what was missing in the workload and platform policy.

## Setup

```bash
mkdir -p ~/labs/orchestration/node-drain
cd ~/labs/orchestration/node-drain
cat > evidence.txt <<'EOF'
kubectl drain node-a blocked on pdb/api
deployment api replicas=2, pdb minAvailable=2
gpu-trainer pod has no preStop hook and no checkpoint sidecar
maintenance window spare capacity minimal
EOF
```

## Exercises

### Exercise 1: Separate the two failure modes
Explain the difference between:
- drain blocked by PDB
- drain causing wasted GPU work

### Exercise 2: Pick the first platform correction
Choose one:
- force drain immediately everywhere
- remove all PDBs
- stage spare capacity and fix workload eviction semantics before repeating
- only increase node count permanently

## Validation
You should conclude the platform lacked both disruption-safe service budgets and workload-specific drain behavior for expensive GPU jobs.

## Discussion
This is the operational core of node lifecycle work: a drain is a workload contract test, not just a cluster command.
