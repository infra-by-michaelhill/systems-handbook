---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - data-systems/spark-and-cluster-execution.md
---

# Incident Drill: Spark Shuffle Skew

**Type**: Incident Drill
**Section**: data-systems/spark-and-cluster-execution.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A daily Spark job that usually finishes in 18 minutes is now taking more than an hour. Cluster CPU is moderate, executors are alive, and object-store throughput is normal. The Spark UI shows one stage with nearly all tasks complete while one task runs for a very long time.

## Setup

```bash
mkdir -p ~/labs/data-systems/spark-skew
cd ~/labs/data-systems/spark-skew
cat > evidence.txt <<'EOF'
app: sales-aggregation
input_rows: 3.2B
stage_14_tasks_total: 400
stage_14_tasks_completed: 399
stage_14_median_task_time_s: 48
stage_14_max_task_time_s: 2147
stage_14_shuffle_read_gb_total: 860
largest_task_shuffle_read_gb: 318
executor_spill_disk_gb_total: 420
failed_tasks: 0
executor_lost: 0
object_store_error_rate: normal
downstream_sink_latency: normal
key_distribution_note: customer_id=0 appears in 18% of source rows
EOF
```

## Exercises

### Exercise 1: Classify the dominant problem

State whether the strongest evidence points to:

- cluster-manager starvation
- object-store throttling
- partition skew and shuffle imbalance
- sink-side write slowdown

### Exercise 2: Explain the clues

Explain why these facts matter:

- one task is much slower than the median
- the largest task reads a disproportionate share of shuffle data
- spill is high but executor loss is zero
- one key dominates the input

### Exercise 3: Pick the safest first mitigation

Choose one:

- add more executors immediately
- restart the application
- rewrite or salt the skewed key path and reduce shuffle concentration
- increase sink parallelism

Explain why the wrong answer can add cost without fixing the tail.

### Exercise 4: Define the next two observations

List the next two Spark UI or metrics views you would inspect to confirm the diagnosis.

## Validation

You should conclude:

- the dominant issue is skewed shuffle work, not cluster death or sink pressure
- the long tail comes from a hot partition or hot key, not a globally slow stage
- spill is a consequence amplifier, not the primary root cause
- adding generic parallelism does not reliably fix one oversized partition

## Discussion

This drill is about resisting the reflex to blame Spark in the abstract. The cluster may be healthy while one bad key distribution dominates the stage tail and wastes the rest of the cluster.
