---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/data-loading-and-input-pipeline-bottlenecks.md
---

# Incident Drill: Data-Loader Starvation

**Type**: Incident Drill
**Section**: ml-systems/data-loading-and-input-pipeline-bottlenecks.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A distributed training run is 28% slower than forecast. NCCL error counters are clean, GPUs are healthy, and no node has failed. GPU utilization hovers around 62%, and the job spends significant time between steps with no kernels running.

## Setup

```bash
mkdir -p ~/labs/ml-systems/data-loader-starvation
cd ~/labs/ml-systems/data-loader-starvation
cat > evidence.txt <<'EOF'
step_time_ms: 1880
expected_step_time_ms: 1450
gpu_utilization_pct: 62
nccl_errors: 0
allreduce_fraction_of_step: 0.11
dataloader_next_ms_p95: 310
host_to_device_copy_ms_p95: 74
num_workers: 2
prefetch_factor: 2
pin_memory: false
dataset_format: jsonl + on-the-fly tokenization
storage_read_bandwidth: normal
one worker timeout event last hour: true
EOF
```

## Exercises

### Exercise 1: Classify the dominant bottleneck

State whether the strongest evidence points to:

- communication bottleneck
- GPU compute bottleneck
- input-pipeline starvation
- checkpoint overhead

### Exercise 2: Explain the decisive clues

Explain why these facts matter together:

- `dataloader_next_ms_p95` is high
- `pin_memory` is false
- `num_workers` is low
- storage bandwidth looks normal

### Exercise 3: Choose the first two mitigations

Pick the two safest first changes:

- increase `num_workers`
- enable pinned memory
- reduce global batch size
- investigate worker timeout and move tokenization offline if possible
- restart the NIC driver

Explain why the wrong answer wastes time.

### Exercise 4: Define the next two measurements

List the next two metrics or traces you would gather to confirm the diagnosis.

## Validation

You should conclude:

- the run is primarily input-starved, not communication-bound
- worker-side processing and host-to-device staging are more suspicious than fabric health
- online tokenization plus low worker count is a likely hot path
- pinned memory and better worker configuration are safer first moves than cluster-level changes

## Discussion

This drill is about avoiding the reflex to blame distributed training whenever throughput drops. Many runs lose more time in the input supply chain than in collectives or kernels.
