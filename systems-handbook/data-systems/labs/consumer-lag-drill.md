---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - data-systems/kafka.md
---

# Incident Drill: Consumer Lag and Backpressure

**Type**: Incident Drill
**Section**: data-systems/kafka.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

Order-processing latency jumps from seconds to minutes. The Kafka cluster is healthy, broker CPU is moderate, and producers continue writing successfully. A single consumer group lags badly. You need to determine whether the incident is broker-side, partition-skew, or downstream processing slowdown.

## Setup

```bash
mkdir -p ~/labs/data-systems/consumer-lag
cd ~/labs/data-systems/consumer-lag
cat > evidence.txt <<'EOF'
topic: orders
partitions: 12
producer rate steady: 18k msg/s
consumer group lag total: 4.2M
largest lag partition: 9 => 3.7M
consumer pod count: 12
consumer CPU: 28%
consumer logs: timeout writing to postgres on shard_09
broker under-replicated partitions: 0
broker network throughput normal
rebalance count: 0
EOF
```

## Exercises

### Exercise 1: Classify the symptom
State whether the strongest evidence points to:
- broker-wide failure
- consumer-group instability
- partition-local downstream slowdown

### Exercise 2: Identify the bottleneck
Explain why these facts matter:
- lag is concentrated in one partition
- rebalance count is zero
- producers are steady
- consumer CPU is not saturated

### Exercise 3: Pick the safest first mitigation
Choose one:
- add more consumers immediately
- restart brokers
- isolate or bypass the slow downstream shard
- increase producer retries

Explain why the wrong answer can make the incident noisier without reducing lag.

### Exercise 4: Define the next two metrics
List the next two metrics you would query to confirm the diagnosis.

## Validation
You should conclude:
- the cluster itself is not the dominant problem
- the lag is partition-skewed, not group-wide
- the slow path is the downstream Postgres shard tied to one partition
- adding consumers alone does not solve a hot or blocked partition

## Discussion
This drill is about avoiding the reflex to blame Kafka for any lag spike. Often the queue is only preserving evidence of a downstream bottleneck.
