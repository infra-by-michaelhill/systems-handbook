---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - debugging/methodology.md
---

# Incident Drill: API Latency, Kernel Root Cause

**Type**: Incident Drill
**Section**: debugging/methodology.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A user-facing API shows rising p99 latency and intermittent timeouts. Application CPU is moderate and error logs are sparse. The real root cause is later found in kernel-level packet processing on one host class. Your task is to get there without wasting time on false leads.

## Setup

```bash
mkdir -p ~/labs/debugging/cross-stack-latency
cd ~/labs/debugging/cross-stack-latency
cat > evidence.txt <<'EOF'
ingress qps steady
api p99: 180ms -> 2.4s
api error rate: 0.4% -> 2.1%
app cpu: 42%
db latency unchanged
trace waterfall: request time mostly before first downstream span
/proc/net/softnet_stat shows dropped packets increasing on affected nodes
one CPU core per node near 100% softirq
NIC rx_dropped low
recent change: irq affinity tuning script rolled out to this node group
EOF
```

## Exercises

### Exercise 1: Narrow the layer
State which branch you would deprioritize first:
- database slowdown
- application hot path
- network/kernel receive path

### Exercise 2: Explain the key evidence
Why do these two clues matter together?
- trace time spent before downstream spans
- one core pegged in softirq on affected nodes

### Exercise 3: Choose the first mitigation
Pick one:
- roll back the IRQ affinity change
- scale the API deployment
- add database replicas
- tune request timeouts higher

### Exercise 4: Define the confirmation signals
Name the first three metrics or commands you would watch after mitigation.

## Validation
You should conclude:
- the symptom starts at the API layer
- the decisive evidence points into host receive-path imbalance
- rolling back or correcting IRQ affinity is the best first mitigation

## Discussion
This is an explicit cross-stack drill: user-visible latency originates in the application, but the causal bottleneck is below the application entirely.
