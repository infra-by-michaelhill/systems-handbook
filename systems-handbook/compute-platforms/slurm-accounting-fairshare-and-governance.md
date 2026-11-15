---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/slurm.md
  - compute-platforms/resource-scheduling.md
---

# Slurm Accounting, Fairshare, and Governance

## Key Questions
1. Why is a job pending on `Priority` even when nodes are free?
2. How do associations, accounts, users, and QOS interact?
3. What does fairshare actually measure, and why does it surprise users?
4. When should governance rely on partition policy versus QOS or association limits?
5. How do reservations and preemption reshape visible queue behavior?
6. Which commands explain a pending job fastest: `sprio`, `sshare`, or `scontrol`?
7. How can well-intended priority weights create starvation or priority inversion?
8. What cluster behaviors indicate policy debt rather than capacity shortage?

## Mental Model
Slurm governance is layered policy over a shared pool.

The main policy layers are:

- associations and limits
- multifactor priority
- QOS and reservations
- partition-specific rules

Users experience this as "the queue." Operators need to reason about it as a set of interacting limiters and weights. A cluster with healthy hardware can still feel broken if these controls produce unintuitive scheduling outcomes.

## Control Flow / Architecture
### Governance path for a submitted job
1. Job is submitted under a user, account, and partition context.
2. Slurm validates association and limit eligibility.
3. Priority plugin computes multifactor score.
4. Scheduler attempts to fit the job under current reservations, QOS rules, and partition policy.
5. Job remains pending with a reason, starts, or is preempted/requeued later based on policy.

### Main policy objects
- association tree: cluster, account, user
- fairshare state and historical usage
- QOS objects with limits and priority effects
- reservations for carve-outs and protected windows

## Internal Mechanics
### Associations and accounting
Associations define who can use what, and under which account hierarchy. This is where limits such as jobs-per-user, resource caps, or account permissions become enforceable.

`slurmdbd` and the accounting database hold the state needed for:

- historical usage
- fairshare inputs
- association membership
- reporting and auditability

### Multifactor priority
The multifactor plugin composes terms such as:

- fairshare
- age
- job size
- partition
- QOS
- site factor

The useful operator habit is not memorizing every formula. It is learning to ask which term dominates today. `sprio` is often the fastest answer.

### Fairshare
Fairshare compares recent consumed resources against entitlement. In practical terms:

- heavy recent usage reduces near-term priority
- lighter recent usage improves position
- decay settings determine how quickly old usage stops mattering

Fairshare is a governance tool, not a promise of immediate fairness at every instant.

### QOS, reservations, and governance boundaries
QOS is where many sites encode exceptions:

- urgent jobs
- premium or debug lanes
- burst access
- caps and throttles
- preemption eligibility

Reservations override normal shared-pool behavior for protected windows, maintenance, or committed capacity. Users often read this as "free nodes doing nothing." Operators need to be able to prove when that is intentional.

### Priority inversion and policy debt
Priority inversion in Slurm is usually a policy-shape problem:

- too much weight on one factor
- QOS priorities masking fairshare intent
- reservations or partition fences creating fragmented islands
- inaccurate walltimes reducing backfill usefulness

When the queue feels irrational, the answer is often in accumulated policy complexity rather than one bad job.

## Operational Relevance
- Governance policy determines whether a shared AI or HPC cluster feels fair, legible, and efficient.
- The fastest way to reduce queue friction is often policy cleanup, not hardware spend.
- Fairshare and QOS tuning are part of platform operations because they change delivered GPU-hours and user trust.
- Explaining a pending job clearly is itself an operator skill.

## Debugging / Failure Scenarios
### Scenario: job is pending on `Priority`
Check:

- `sprio -j <jobid>`
- `sshare -u <user>`
- QOS priority and caps
- whether age is being drowned out by other weights

### Scenario: users report free nodes but no starts
Check:

- reservations
- partition boundaries
- node feature or topology constraints
- QOS or association caps

### Scenario: one team never seems to recover priority
Check:

- fairshare decay horizon
- account hierarchy
- whether the team is pinned to a partition with worse effective policy

### Scenario: urgent jobs keep bypassing normal work and causing resentment
Check whether your QOS and reservation model is intentionally governed or just a growing collection of exceptions.

## Observability
- pending jobs by reason code
- priority term contribution distributions
- fairshare debt by account and user
- reservation occupancy versus idle protected capacity
- preemptions and requeues by QOS
- wait time percentiles by partition, account, and job size

## References
- Slurm accounting and resource limits: https://slurm.schedmd.com/accounting.html
- Slurm multifactor priority: https://slurm.schedmd.com/priority_multifactor.html
- Slurm fair tree fairshare: https://slurm.schedmd.com/fair_tree.html
- Slurm QOS guide: https://slurm.schedmd.com/qos.html
- Slurm reservations guide: https://slurm.schedmd.com/reservations.html
- `sprio` documentation: https://slurm.schedmd.com/sprio.html
- `sshare` documentation: https://slurm.schedmd.com/sshare.html

## Labs
- [slurm-pending-job-lab.md](./labs/slurm-pending-job-lab.md)
- [slurm-controller-failover-drill.md](./labs/slurm-controller-failover-drill.md)
