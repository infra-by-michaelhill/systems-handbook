---
type: lab
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/slurm-accounting-fairshare-and-governance.md
---

# Lab: Explain a Pending Slurm Job

**Type**: Hands-on Lab
**Section**: compute-platforms/slurm.md
**Difficulty**: Intermediate
**Time**: 45–60 min
**Requirements**: a Slurm environment with `squeue`, `sprio`, `sshare`, and `scontrol`; a login node is enough

## Objective

Use Slurm’s operator-facing commands to explain exactly why a pending job is not starting. The goal is not "look at one reason string." It is to correlate queue reason, priority terms, fairshare state, and allocation constraints until the explanation is mechanically defensible.

## Prerequisites

### Prior Reading

- [Slurm](../slurm.md)
- [Slurm Accounting, Fairshare, and Governance](../slurm-accounting-fairshare-and-governance.md)
- [Slurm Partitions, QOS, and Preemption](../slurm-partitions-qos-and-preemption.md)

## Setup

Pick one real pending job:

```bash
squeue -t PD -o "%.18i %.9P %.12u %.8T %.10M %.20R" | head -20
export JOBID=<pending_job_id>
```

If there are no pending jobs, submit a harmless placeholder job shaped to wait behind current demand:

```bash
cat > /tmp/slurm-pending-demo.sh <<'EOF'
#!/bin/bash
sleep 600
EOF
sbatch -p <partition> -N 1 --time=01:00:00 /tmp/slurm-pending-demo.sh
export JOBID=$(squeue -u "$USER" -t PD -h -o "%i" | head -1)
```

## Exercises

### Exercise 1: Read the first visible reason

```bash
squeue -j "$JOBID" -o "%.18i %.9P %.12u %.8T %.10M %.20R"
squeue -j "$JOBID" --start
```

Write down:

- pending reason
- estimated start time
- partition

This is the first clue, not the full explanation.

### Exercise 2: Inspect the job’s exact shape

```bash
scontrol show job "$JOBID"
```

Extract:

- requested nodes
- CPUs, memory, GPUs, and walltime
- account
- QOS
- constraints or features
- reservation if any

The point is to compare requested shape to what the queue and partitions can actually satisfy.

### Exercise 3: Break down priority

```bash
sprio -j "$JOBID"
```

Record which term dominates:

- age
- fairshare
- job size
- partition
- QOS

If the reason says `Priority`, `sprio` should explain why. If it does not, your mental model is incomplete.

### Exercise 4: Check fairshare and governance state

```bash
sshare -u "$USER"
sshare -A $(scontrol show job "$JOBID" | awk -F= '/Account=/{print $2}' | awk '{print $1}')
```

Look for:

- low normalized shares
- recent heavy usage
- account-level debt

If fairshare is bad, the job is not "mysteriously stuck." It is paying governance debt.

### Exercise 5: Reconcile with cluster state

```bash
scontrol show job "$JOBID" | sed -n '1,12p'
scontrol show partition
scontrol show nodes | sed -n '1,80p'
```

Answer:

- are free nodes in the wrong partition?
- are they the wrong hardware type?
- are nodes drained, reserved, or otherwise excluded?
- is the job too large or too long for current backfill windows?

## Validation

You are done when you can write a short explanation in this format:

```text
Job <JOBID> is pending because <primary reason>. The visible reason is <reason code>, but the governing mechanism is <priority/fairshare/reservation/constraint>. Evidence: <one squeue fact>, <one sprio or sshare fact>, <one scontrol fact>. The least-invasive operator action would be <policy explanation / no action / specific correction>.
```

## Teardown

If you submitted a demo job:

```bash
scancel "$JOBID"
rm -f /tmp/slurm-pending-demo.sh
```

## Discussion

Questions to answer:

1. Did the reason string by itself explain the queue state correctly?
2. Was the real blocker policy, fit, or reservation?
3. Which command produced the highest-signal evidence fastest?
4. If this were a user ticket, what would you tell them in one paragraph?
