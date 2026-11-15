---
type: lab
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/slurm-control-plane-and-ha.md
---

# Lab: Slurm Controller Failover Drill

**Type**: Incident Drill
**Section**: compute-platforms/slurm-control-plane-and-ha.md
**Difficulty**: Advanced
**Time**: 45–75 min
**Requirements**: Slurm admin access in a non-production environment or a tabletop exercise using real commands and saved outputs

## Objective

Practice the first 15 minutes of a Slurm controller incident. The scenario is that running jobs still exist, but new scheduling has stopped and operators need to determine whether failover happened correctly, whether state is intact, and whether the safest next action is failover, rollback, or state investigation.

## Scenario

At 10:14, users report that new jobs are no longer starting. Existing jobs continue to run. Queue depth starts rising. Some admins suspect `slurmdbd`; others suspect the primary controller. A backup controller exists.

Your task is to:

- identify the active failure domain
- prove whether the backup took over cleanly
- check for stale or missing controller state
- recommend the least-risk recovery action

## Prerequisites

### Prior Reading

- [Slurm](../slurm.md)
- [Slurm Control Plane and High Availability](../slurm-control-plane-and-ha.md)

## Drill Steps

### Step 1: Confirm the symptom

```bash
squeue | head
sinfo
scontrol ping
```

Questions:

- are jobs running?
- are submissions or queue updates failing?
- which controllers answer `scontrol ping`?

### Step 2: Check controller identity and health

Run on the controller hosts:

```bash
systemctl status slurmctld
journalctl -u slurmctld -n 100 --no-pager
```

Check for:

- active versus standby controller role
- takeover log messages
- state read or write failures
- lockups, RPC overload, or authentication failures

### Step 3: Check state and database dependencies

```bash
ls -lah <StateSaveLocation>
systemctl status slurmdbd
journalctl -u slurmdbd -n 50 --no-pager
```

Questions:

- is shared controller state present and fresh?
- does `slurmdbd` look degraded separately from `slurmctld`?
- is the incident really database-first, controller-first, or shared-storage-first?

### Step 4: Make the recovery recommendation

Pick one:

- allow backup to continue as active controller
- promote backup manually
- restore primary and hand control back
- stop and investigate state divergence before any promotion

Your recommendation must explicitly justify why it is lower risk than the alternatives.

## Validation

You are done when you can produce a short incident memo with:

```text
Observed impact:
Primary failure domain:
Evidence:
Running-job risk:
Recommended action:
Why the other obvious action is riskier:
```

## Discussion

Questions to answer:

1. What evidence differentiated `slurmctld` failure from `slurmdbd` failure?
2. How would bad `StateSaveLocation` access have changed the recommendation?
3. What metric or alert should have fired earlier?
4. What exact rehearsal would reduce risk in the next real failover?
