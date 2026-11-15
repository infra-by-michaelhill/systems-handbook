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

# Lab: Expand-and-Contract Migration Planning

**Type**: Hands-on Lab
**Section**: release-engineering/schema-and-data-migrations.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor

## Objective

Turn one schema change into an explicit expand, backfill, cutover, and contract plan.

## Setup

```bash
mkdir -p ~/labs/release-engineering/expand-contract
cd ~/labs/release-engineering/expand-contract
cat > change.txt <<'EOF'
Current schema: orders(id, paid boolean)
Target schema: orders(id, payment_state text)
EOF
```

## Exercises

### Exercise 1: Write the expand step
Describe how you would add `payment_state` without breaking old readers.

### Exercise 2: Write the compatibility step
Describe how application code would read and write both forms safely.

### Exercise 3: Write the contract step
Describe the exact signal that tells you it is safe to remove `paid`.

## Validation
- your plan should have separate expand and contract phases
- rollback after the expand phase should still be safe

## Teardown

```bash
rm -rf ~/labs/release-engineering/expand-contract
```

## Discussion
This is intentionally a planning lab. The core skill is sequencing, not SQL syntax.
