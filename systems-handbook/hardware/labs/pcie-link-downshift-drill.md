---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - hardware/pcie-and-interconnects.md
---

# Incident Drill: PCIe Link Downshift

**Type**: Incident Drill
**Section**: hardware/pcie-and-interconnects.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A GPU node delivers half the expected throughput in collective-heavy training. GPU utilization looks normal, no XID errors appear, and NCCL does not hang. The root cause is a PCIe link training below its expected width.

## Setup

```bash
mkdir -p ~/labs/hardware/pcie-downshift
cd ~/labs/hardware/pcie-downshift
cat > evidence.txt <<'EOF'
nvidia-smi topo -m shows GPU0 <-> mlx5_0 = PIX
all_reduce_perf bus bandwidth on node17 is 48% of peers
lspci -vv for NIC: LnkSta: Speed 16GT/s, Width x8
expected NIC slot capability: Gen4 x16
GPU thermals normal
IB symbol errors zero
EOF
```

## Exercises

### Exercise 1: Rule out the obvious false leads
Explain why this evidence deprioritizes:
- thermal throttling
- fabric packet loss
- wrong root complex placement

### Exercise 2: Identify the hardware bottleneck
State what `Speed 16GT/s, Width x8` implies relative to expected `x16`.

### Exercise 3: Choose the first operational action
Pick one:
- retune NCCL
- drain and inspect the node for slot/cable/firmware issues
- raise application batch size
- move traffic to a different subnet

## Validation
You should conclude the node is topology-correct but bandwidth-limited by a downshifted PCIe link and should be drained for hardware remediation.

## Discussion
This is a classic hardware-performance incident: no obvious “fault” alarm fires, but the node silently underdelivers because one physical link is below expected capacity.
