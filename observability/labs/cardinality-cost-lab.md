---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - observability/metrics.md
---

# Lab: Metrics Cardinality Pressure

**Type**: Hands-on Lab
**Section**: observability/metrics.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Python 3.10+

## Objective

Generate a small synthetic metrics stream and observe how one high-cardinality label explodes the number of time series compared with a bounded label set.

## Setup

```bash
mkdir -p ~/labs/observability/cardinality
cd ~/labs/observability/cardinality
cat > cardinality_demo.py <<'EOF'
services = ["api", "worker", "ingest"]
statuses = ["200", "500"]
users = [f"user{i}" for i in range(10000)]

bounded = {(svc, code) for svc in services for code in statuses}
unbounded = {(svc, code, user) for svc in services for code in statuses for user in users}

print("bounded series:", len(bounded))
print("unbounded series:", len(unbounded))
print("multiplier:", len(unbounded) // len(bounded))
EOF
python3 cardinality_demo.py
```

Expected output shape:

```text
bounded series: 6
unbounded series: 60000
multiplier: 10000
```

## Exercises

### Exercise 1: Run the script
Confirm the cardinality multiplier created by one per-user label.

### Exercise 2: Change the label design
Replace `user` with a bounded dimension such as `tier = ["free", "paid", "enterprise"]` and rerun.

### Exercise 3: Explain the operational consequence
Write down how this would affect:
- TSDB memory
- query cost
- alert rule fanout

## Validation
- one unbounded label should explode the series count
- bounded labels should keep the multiplier small and explainable

## Teardown

```bash
rm -rf ~/labs/observability/cardinality
```

## Discussion
This is a deliberately small lab, but it captures one of the most expensive observability failure modes: telemetry that scales with identity instead of workload class.
