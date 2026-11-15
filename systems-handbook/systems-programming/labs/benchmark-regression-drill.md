---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
  - site-reliability-engineering
time-to-read: 45m
prereqs:
  - systems-programming/benchmarking-and-latency-measurement.md
---

# Incident Drill: Misleading Benchmark Win

**Type**: Incident Drill
**Section**: systems-programming/benchmarking-and-latency-measurement.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

An optimization shows a 5x microbenchmark win and is shipped. Production improves only 3%, while p99 gets slightly worse under load. You need to identify which benchmark assumption was invalid.

## Setup

```bash
mkdir -p ~/labs/systems-programming/benchmark-regression
cd ~/labs/systems-programming/benchmark-regression
cat > evidence.txt <<'EOF'
benchmark model: single-threaded closed loop
production workload: 16 threads with shared queue
benchmark data set fits in LLC
production data set exceeds LLC
p50 improved
p99 worsened under burst load
EOF
```

## Exercises

### Exercise 1: Name two benchmark mismatches
Pick the two strongest reasons the benchmark overstated real benefit.

### Exercise 2: Explain the tail regression
Why can p50 improve while p99 worsens here?

### Exercise 3: Choose the next measurement
Pick one:
- rerun the same microbenchmark more times
- add a production-like contention and working-set benchmark
- ship to more users first
- disable percentile reporting

## Validation
You should conclude the benchmark question was too narrow: it ignored contention, queueing, and cache working-set effects that dominate production tail behavior.

## Discussion
This drill is about discipline, not pessimism. Good benchmarking narrows unknowns; bad benchmarking manufactures certainty.
