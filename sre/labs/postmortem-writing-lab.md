---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
time-to-read: 45m
prereqs:
  - sre/postmortems.md
---

# Lab: Postmortem Writing — Training Cluster Storage Loss

**Type**: Hands-on Lab
**Section**: sre/postmortems.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Text editor; no software required

## Objective

Given a fictional incident scenario, write a complete blameless postmortem following a structured template. The output is a postmortem document that demonstrates: accurate timeline reconstruction, blameless root cause attribution, systemic contributing factors, and specific/actionable action items. This exercise builds the muscle memory of writing postmortems under real conditions — the skills transfer directly.

## Prerequisites

### Prior Reading

- [Postmortems](../postmortems.md) — blameless culture, timeline reconstruction, contributing factors, action item quality
- [Incident Management](../incident-management.md) — incident timeline format, roles

## Setup

```bash
mkdir -p ~/labs/postmortem && cd ~/labs/postmortem
```

## The Incident Scenario

Read the following incident narrative carefully. It contains all the information you need to write the postmortem.

---

**Background**: A 64-GPU distributed training run for a large language model was in progress on the ML training cluster. The job began at 09:00 UTC on a Tuesday and was expected to complete at 09:00 UTC Wednesday (24-hour run). Checkpoints were configured to save every 2 hours to a Lustre parallel filesystem.

**What happened**:

At 03:22 UTC Wednesday (hour 18 of the run), the Lustre metadata server (MDS) for the `/checkpoint` filesystem ran out of memory and was OOM-killed by the Linux kernel. The MDS process died without a graceful shutdown. This caused all 64 client nodes to lose their mount to `/checkpoint`. The NFS-over-POSIX fallback was not configured for this filesystem (Lustre does not have one).

At 03:23 UTC, all 64 training processes attempted to write a scheduled checkpoint. The writes failed with `OSError: [Errno 5] Input/output error`. The training script's error handler was written to treat checkpoint write failures as fatal — it called `sys.exit(1)` on any IO error. All 64 pods crashed simultaneously within 30 seconds.

The PagerDuty alert "Training Job Failure Rate > 50%" fired at 03:25 UTC, 3 minutes after the MDS failure. The on-call engineer was paged and acknowledged at 03:31 UTC.

The engineer identified the filesystem failure at 03:48 UTC by running `df -h` on one of the training nodes and seeing the `/checkpoint` mount was stale. They attempted to remount but the MDS was still down.

The storage on-call was paged at 03:52 UTC. The storage engineer identified the MDS OOM-kill in `dmesg` at 04:05 UTC and began the MDS restart procedure.

The MDS was restarted and the filesystem became available at 05:17 UTC, approximately 2 hours after the original failure.

The training job was restarted from the last successful checkpoint at 05:35 UTC. The last successful checkpoint was from hour 12 (21:00 UTC Tuesday), not hour 18, because the hour-16 checkpoint had written partial data before the crash and was corrupted.

Training completed at approximately 17:35 UTC Wednesday — approximately 8.5 hours behind the original schedule.

**People involved**: On-call ML engineer (Alex), storage on-call engineer (Jordan), team lead (Sam) who was notified at 05:00 UTC when the incident had not resolved in 90 minutes.

---

## Exercises

### Exercise 1: Write the incident summary

The summary is 3 sentences: what happened, what the impact was, how it was resolved.

Write it now before reading the example. Try to avoid blame language and stick to system events.

**Example summary** (compare to yours after writing):

> At 03:22 UTC, the Lustre metadata server for the training checkpoint filesystem was OOM-killed, causing all 64 training nodes to lose filesystem access simultaneously. The training job crashed on all nodes, losing 6 hours of compute progress (the last good checkpoint was at hour 12 of an 18-hour run). The filesystem was restored at 05:17 UTC and training was restarted from the last valid checkpoint, completing 8.5 hours behind schedule.

### Exercise 2: Reconstruct the timeline

Complete the timeline table. Use UTC timestamps. Include: the first symptom in the data (not the first alert), each key event, and the resolution.

Fill in the gaps marked with `???`:

| Time (UTC) | Event | Source | Actor |
|---|---|---|---|
| 03:22:XX | ??? | kernel dmesg on MDS | OS |
| 03:23:XX | 64 training processes fail checkpoint write with EIO | Training logs | Training script |
| 03:23:XX | All 64 training pods call `sys.exit(1)` | Training logs | Training script |
| 03:25:00 | Alert "Training Job Failure Rate > 50%" fires | PagerDuty | Monitoring |
| 03:31:XX | On-call acknowledged | PagerDuty | Alex |
| 03:48:XX | `/checkpoint` mount identified as stale on training nodes | Manual check | Alex |
| 03:52:XX | Storage on-call paged | PagerDuty | Alex |
| 04:05:XX | MDS OOM-kill identified in dmesg | MDS investigation | Jordan |
| 04:05:XX → 05:17:XX | MDS restart procedure | Storage runbook | Jordan |
| 05:17:XX | `/checkpoint` filesystem available; mounts restored | Verification | Jordan |
| 05:35:XX | Training job restarted from hour-12 checkpoint | Job scheduler | Alex |
| 05:35:XX | Hour-16 checkpoint confirmed corrupted; discarded | Checkpoint validation | Alex |
| 17:35:XX | Training job completed | Training logs | Automated |

**Completed timeline notes**:
- 03:22: The MDS was OOM-killed. Fill in: `Lustre MDS process killed by OOM killer (dmesg: "Killed process <PID> (lsfs.mgmdsvc), total-vm: Xkb, anon-rss: Ykb")`.
- The MTTD (time from symptom to alert) = 3 minutes (03:22 → 03:25). Good.
- The MTTD (time from alert to acknowledgment) = 6 minutes (03:25 → 03:31). Acceptable for 3am.
- Time from acknowledgment to storage on-call paged = 21 minutes (03:31 → 03:52). This is long — investigate in contributing factors.

### Exercise 3: Calculate impact

```python
python3 - << 'PYEOF'
# Impact calculation

# Training compute lost
gpus = 64
a100_cost_per_hour = 3.00  # USD per A100-hour (representative cost)

# Hours of compute progress lost
# The job was at hour 18. Last good checkpoint was at hour 12.
# Hours to re-run: 18 - 12 = 6 hours, plus the 2 hours for filesystem restoration
# Total job delay: time from failure (03:22) to completed restart (17:35) minus original completion (09:00 Wed)
# = (17:35 - 09:00) = 8h35min ≈ 8.5 hours

compute_progress_lost_hours = 6   # hours of training progress re-run
filesystem_restoration_hours = 2  # filesystem down time

total_wall_clock_delay_hours = 8.5  # job finished 8.5 hours late

# Cost of lost compute progress (re-running 6 hours on 64 GPUs)
recompute_cost = compute_progress_lost_hours * gpus * a100_cost_per_hour
print(f"Compute progress re-run: {compute_progress_lost_hours} hours × {gpus} GPUs × ${a100_cost_per_hour}/hr")
print(f"  = ${recompute_cost:,.0f}")
print()

# Cost of filesystem restoration idle time (64 GPUs idle for ~2 hours)
idle_cost = filesystem_restoration_hours * gpus * a100_cost_per_hour
print(f"GPU idle time during restoration: {filesystem_restoration_hours} hours × {gpus} GPUs × ${a100_cost_per_hour}/hr")
print(f"  = ${idle_cost:,.0f}")
print()

total_cost = recompute_cost + idle_cost
print(f"Total estimated cost of incident: ${total_cost:,.0f}")
print()

# Schedule impact
print(f"Schedule delay: {total_wall_clock_delay_hours} hours")
print(f"  Job completed: Wednesday 17:35 UTC (original: Wednesday 09:00 UTC)")
PYEOF
```

### Exercise 4: Write the root cause

The root cause is a single sentence that describes the technical condition that caused the incident. It should be specific enough to point toward a fix.

**Bad root cause**: "The Lustre filesystem failed."
- Not specific enough to point toward a fix.

**Worse root cause**: "The storage engineer did not correctly configure the MDS memory limits."
- Blame language; attributes to a person, not a system.

**Write your root cause** then compare:

**Example root cause**:
> The Lustre metadata server ran out of memory and was OOM-killed because the MDS process had no memory limit configured, allowing it to grow unboundedly under write pressure from 64 concurrent training processes, and no alerting existed for MDS memory pressure before the OOM event.

This root cause points toward three specific fixes: memory limits, memory alerting, and graceful handling of MDS unavailability.

### Exercise 5: Write contributing factors

For each category, write at least one contributing factor from the incident. Aim for 5 total.

**Detection**:
> The monitoring alert fired 3 minutes after the MDS failure (good), but no alert existed for MDS memory approaching OOM. The first indication was the job failure alert, not a storage health alert.

**Response — delay in escalating to storage on-call**:
> The ML on-call engineer spent 21 minutes diagnosing the issue before paging the storage team. The ML runbook for job failures did not include a step to check filesystem health, leading to time spent on application-level diagnosis before the infrastructure cause was identified.

**Prevention — no memory limits on MDS**:
> The MDS had no memory limit (`cgroup` or `ulimit`). Under write pressure from 64 concurrent flushing processes, the MDS consumed all available RAM. A memory limit would have caused controlled MDS behavior rather than an OOM kill.

**Prevention — fatal error handling for checkpoint IO**:
> The training script treated `EIO` on checkpoint write as a fatal error and called `sys.exit(1)`. Best practice is to retry checkpoint writes 3 times with exponential backoff before failing, and to continue training (skipping the checkpoint) rather than crashing if retries are exhausted.

**Blast radius — last valid checkpoint was 6 hours old**:
> The last valid checkpoint was at hour 12, not hour 18. The hour-16 checkpoint was partially written and corrupted when all processes exited simultaneously. If the training script had used atomic checkpoint writes (write to a temp file, rename on completion), the hour-16 checkpoint would have been valid or absent but not corrupted.

### Exercise 6: Write what went well and what went poorly

**What went well** (2–3 items):

1. The failure alert fired within 3 minutes of the MDS outage — MTTD was low for an infrastructure failure.
2. The storage engineer correctly identified the root cause (OOM kill) within 13 minutes of being paged.
3. The team validated checkpoint integrity before restarting — this prevented starting from a corrupted checkpoint and discovering it mid-run.

**What went poorly** (2–3 items):

1. 21 minutes elapsed between ML on-call acknowledgment and storage on-call page. The runbook did not guide the ML engineer to check filesystem health first.
2. No alerting existed for MDS memory pressure, so the team had no warning before the OOM kill.
3. The checkpoint write failure was fatal and immediate — a more resilient training script would have continued or safely degraded rather than crashing all 64 processes simultaneously.

### Exercise 7: Write three action items

Each action item must have: description, owner role, due date (30/60/90 days from incident), and success metric.

**Write your three action items then compare to the examples below.**

**Example action items**:

**Action Item 1 (30-day)**:
- **Description**: Add memory limit to the Lustre MDS process. Set `MemoryMax=80%` in the MDS systemd unit file to prevent OOM kills. Add a Prometheus alert `lustre_mds_memory_percent > 75` routing to storage on-call.
- **Owner**: Storage infrastructure team lead (Jordan)
- **Due date**: 2026-04-11 (30 days from incident 2026-03-12)
- **Success metric**: MDS systemd unit has `MemoryMax` set; Prometheus alert exists and has been tested by injecting artificial memory pressure in staging; alert routes to storage on-call channel.

**Action Item 2 (30-day)**:
- **Description**: Update the ML on-call runbook for "Training Job Failure Rate > 50%" to include filesystem health check as step 1: `df -h /checkpoint` on any training node. If the mount is stale, page storage on-call immediately rather than pursuing application-level debugging.
- **Owner**: ML platform on-call rotation lead (Alex)
- **Due date**: 2026-04-11 (30 days)
- **Success metric**: Runbook updated; reviewed by two on-call engineers who were not involved in this incident; change merged to runbook repo.

**Action Item 3 (60-day)**:
- **Description**: Implement atomic checkpoint writes in the distributed training script. Checkpoint to a `.tmp` file, then `os.rename()` to the final path on completion. This ensures the previous checkpoint remains valid if a write is interrupted. Also change `EIO` handling from `sys.exit(1)` to: 3 retries with 5-second backoff; if retries fail, log a warning and continue training (skipping the checkpoint); alert if checkpoints have been skipped for more than 1 hour.
- **Owner**: ML training framework team (to be assigned to specific engineer)
- **Due date**: 2026-05-12 (60 days)
- **Success metric**: Atomic checkpoint implementation merged; unit tests verify that killing the process mid-checkpoint leaves the previous checkpoint intact; integration test verifies that training continues when `EIO` is injected.

## Validation

Review your postmortem against this rubric:

```python
python3 - << 'PYEOF'
rubric = {
    "Summary is 3 sentences and blameless": True,
    "Timeline starts at the first symptom, not the first alert": True,
    "Timeline has UTC timestamps": True,
    "MTTD and MTTA are identifiable from the timeline": True,
    "Root cause is a single sentence describing a system condition (not human error)": True,
    "Root cause is specific enough to point toward fixes": True,
    "At least 3 contributing factors across different categories": True,
    "Each action item has: description, owner, due date, success metric": True,
    "Action items are specific (not 'improve monitoring')": True,
    "No blame language ('should have', 'failed to', 'forgot to')": True,
    "Impact is quantified (GPU-hours, cost, schedule delay)": True,
}

print("Postmortem Quality Rubric:")
print()
for criterion, expected in rubric.items():
    print(f"  [ ] {criterion}")

print()
print("Self-assess each checkbox against your written postmortem.")
print("A complete postmortem scores 10/11 or higher.")
print()
print("Common gaps:")
print("  - Root cause that ends at a human decision (not systemic)")
print("  - Action items without measurable success criteria")
print("  - Timeline that starts at the alert rather than the first anomaly")
print("  - Impact section with only qualitative description (no numbers)")
PYEOF
```

Pass criteria:
- Postmortem uses blameless language throughout (no "should have done X")
- Root cause identifies a system condition, not a person's mistake
- Three action items each have: owner, due date within 90 days, and a specific success metric
- Impact section quantifies compute lost and schedule delay

## Teardown

```bash
cd ~
rm -rf ~/labs/postmortem
```

## Discussion

**What this exercise demonstrates**:

1. **The difference between a chronicle and a postmortem.** A chronicle records what happened. A postmortem asks why the system permitted it to happen and what changes prevent recurrence. The three action items in this postmortem target three different system properties: MDS memory management, runbook completeness, and checkpoint resilience. None of them are "the engineer should be more careful."

2. **Contributing factors are where the real learning lives.** The root cause (MDS OOM-killed) is a fact about what happened. The contributing factors explain the conditions that made this incident as bad as it was: the 21-minute escalation delay (which extended the outage), the missing memory alerting (which gave no warning), and the fatal error handling (which crashed all 64 processes instead of just pausing). Each contributing factor maps to a different action item.

3. **Action item quality determines postmortem value.** "Improve monitoring" would have been an easy action item to write. It produces no change. "Add a Prometheus alert for `lustre_mds_memory_percent > 75` routing to storage on-call" produces a specific artifact that can be reviewed, tested, and verified. The success metric is what makes it verifiable.

4. **Atomic writes are a universal pattern for fault tolerance.** The training script's non-atomic checkpoint writes caused a corrupted checkpoint. Atomic rename (`write to .tmp; rename to final`) is the standard pattern for any write that must not leave partial state. This applies to configuration files, database dumps, and training checkpoints equally.

**Reference postmortem template for your team**:

```markdown
## Incident: [Title]
**Date**: YYYY-MM-DD
**Severity**: S1/S2/S3
**Duration**: N hours N minutes
**Author**: [Name]
**Reviewers**: [Names]

### Summary
[3 sentences: what happened, impact, resolution]

### Timeline
| Time (UTC) | Event | Source | Actor |
|---|---|---|---|

### Impact
- Users/jobs affected: N
- Duration: N hours
- Quantified cost: $N or N GPU-hours
- Error budget consumed: N minutes (N% of monthly budget)

### Root Cause
[Single sentence describing the system condition]

### Contributing Factors
1. [Factor 1: category — description]
2. ...

### What Went Well
1. ...

### What Went Poorly
1. ...

### Action Items
| # | Description | Owner | Due | Success Metric |
|---|---|---|---|---|
| 1 | ... | @name | YYYY-MM-DD | ... |
```
