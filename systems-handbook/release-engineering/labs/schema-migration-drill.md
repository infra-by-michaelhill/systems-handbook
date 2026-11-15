---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - release-engineering/schema-and-data-migrations.md
---

# Incident Drill: Schema Migration Rollback

**Type**: Incident Drill
**Section**: release-engineering/schema-and-data-migrations.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A service deployment was rolled back successfully, but errors continue because the migration already wrote incompatible rows. You need to determine whether the team skipped expand-and-contract sequencing.

## Setup

```bash
mkdir -p ~/labs/release-engineering/schema-migration
cd ~/labs/release-engineering/schema-migration
cat > evidence.txt <<'EOF'
release v220 added non-null column payment_state and wrote enum values NEW,PENDING,SETTLED
rollback to v219 completed
v219 expects boolean paid only
errors started after rollback, not before
DB migration marked complete before rollback
EOF
```

## Exercises

### Exercise 1: Explain why code rollback was insufficient
State the data-compatibility problem in one sentence.

### Exercise 2: Identify the migration mistake
Choose one:
- backfill too slow
- expand-and-contract skipped
- canary too small
- CPU limits too low

### Exercise 3: Choose the safest near-term mitigation
Pick one:
- redeploy v219 again
- patch readers to tolerate both schemas while planning a proper contract step
- drop the new column immediately
- fail open on every deserialization error

## Validation
You should conclude the rollback failed semantically because data had already moved beyond what the old code could read.

## Discussion
This is why schema work belongs in release engineering. Rollback safety is the real difficulty, not just migration syntax.
