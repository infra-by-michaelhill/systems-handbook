---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - linux/network-stack-internals.md
---

# Incident Drill: Softirq Hotspot

**Type**: Incident Drill
**Section**: linux/network-stack-internals.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

One service tier shows elevated p99 latency even though total host CPU is only 35-40%. The bottleneck is eventually traced to one CPU doing most of the packet receive work.

## Setup

```bash
mkdir -p ~/labs/linux/softirq-hotspot
cd ~/labs/linux/softirq-hotspot
cat > evidence.txt <<'EOF'
host cpu total: 38%
cpu7 softirq: 96%
/proc/softirqs NET_RX increasing mostly on cpu7
ss -s shows many established connections but no retransmit spike
app cpu moderate
recent change: NIC queues reduced from 8 to 1 for troubleshooting and left in place
EOF
```

## Exercises

### Exercise 1: Classify the bottleneck
State why aggregate CPU is misleading here.

### Exercise 2: Name the likely mechanism
Explain how reducing queue count can create one-core packet-processing saturation.

### Exercise 3: Pick the first mitigation
Choose one:
- scale the service
- restore multi-queue and sane IRQ affinity
- increase TCP retransmit timeout
- add more application threads

## Validation
You should conclude the dominant problem is receive-path concentration on one CPU, not application parallelism or downstream latency.

## Discussion
This drill is the Linux-side version of many “the app is slow” incidents where the real choke point is packet-processing placement.
