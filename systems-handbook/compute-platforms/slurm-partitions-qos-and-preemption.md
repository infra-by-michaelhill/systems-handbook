---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 20m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/resource-scheduling.md
---

# Slurm Partitions, QOS, and Preemption

## Key Questions
1. When should policy live in a partition versus a QOS?
2. Why do overlapping partitions create confusing user-visible behavior?
3. Which preemption mode fits AI training, debug work, or classic batch jobs?
4. How do reservations and partition fences interact with backfill?
5. Why can kill-and-requeue be operationally correct but politically expensive?
6. How do operators prevent urgent capacity from degrading the whole cluster into chaos?
7. What patterns indicate too many policy exceptions have accumulated?
8. Which signals prove that preemption is improving utilization instead of just moving pain around?

## Mental Model
Partitions define broad resource lanes. QOS defines more targeted policy overlays. Preemption is the escape hatch for urgency, but it only works well if the underlying partitions and QOS rules are still legible.

## Control Flow / Architecture
1. Job targets one or more partitions.
2. Slurm applies partition rules and available QOS assignments.
3. Scheduler evaluates fit, priority, reservations, and preemption eligibility.
4. Job runs, waits, or preempts another job according to the configured mechanism.

## Internal Mechanics
### Partition versus QOS
Use partitions for:

- node set boundaries
- hardware classes
- broad access domains
- large time or size fences

Use QOS for:

- priority adjustments
- caps and throttles
- urgent lanes
- preemption eligibility
- special exceptions

If every exception becomes a partition, the cluster becomes hard to reason about.

### Preemption choices
Main patterns:

- cancel or kill and requeue
- checkpoint and restart
- suspend and resume

For large AI and HPC jobs, the right answer depends on:

- checkpoint cost
- memory footprint
- startup cost
- user tolerance for interruption

### Reservations and user-visible behavior
Reservations protect future capacity, but they also create the classic "why are nodes idle?" complaint. Operators need to know when that idle time is preserving a high-value commitment versus when the policy is simply too rigid.

## Operational Relevance
- Partition and QOS design determines whether the queue feels simple or arbitrary.
- Preemption policy should be rare, explicit, and observable.
- Overlapping partitions are powerful but easy to turn into governance debt.

## Debugging / Failure Scenarios
### Scenario: urgent jobs are not starting despite a premium QOS
Check partition eligibility, reservation conflicts, and whether preemption scope matches intent.

### Scenario: normal jobs are being requeued too often
Check whether preemption is masking capacity planning problems or badly targeted QOS rules.

### Scenario: users see many partitions but cannot tell which one matters
Treat that as a platform-design problem, not only a documentation problem.

## Observability
- queue wait by partition and QOS
- preemption and requeue rate
- reservation idle capacity
- repeated pending reasons caused by partition or QOS mismatch

## References
- Slurm QOS guide: https://slurm.schedmd.com/qos.html
- Slurm preemption guide: https://slurm.schedmd.com/preempt.html
- Slurm reservations guide: https://slurm.schedmd.com/reservations.html
- Slurm job reason codes: https://slurm.schedmd.com/job_reason_codes.html

## Labs
- [slurm-pending-job-lab.md](./labs/slurm-pending-job-lab.md)
- [slurm-controller-failover-drill.md](./labs/slurm-controller-failover-drill.md)
