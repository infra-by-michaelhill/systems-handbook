---
type: handbook
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

# AI Systems Foundations

## Key Questions
Questions this page equips you to answer:

1. MFU is 38% on an H100 training run. What is the fastest way to rank likely causes: communication, memory bandwidth, kernel launch overhead, or load imbalance?
2. A training run finishes on schedule but costs 2× the forecast. Which infrastructure factors can double spend without changing final loss?
3. Why is attention memory-bandwidth-bound at inference but often compute-bound during training?
4. How do you estimate delivered FLOP/$ rather than nominal GPU FLOP/$?
5. What is the expected lost work from a given checkpoint interval and failure rate — and how do you compute the optimal interval?
6. A training cluster reports 90% GPU utilization. What fraction of that could still be wasted compute?
7. When does increasing cluster size reduce wall-clock time but worsen total cost per useful token?
8. How do scaling law targets translate into concrete cluster planning inputs: GPU count, run duration, reliability requirement?

## Mental Model
AI infrastructure is a constrained optimization problem across three coupled resources:

- **Compute throughput**: arithmetic ops on Tensor Cores.
- **Memory capacity and bandwidth**: HBM size and HBM-to-compute transfer rate.
- **Communication bandwidth/latency**: NVLink, PCIe, InfiniBand/Ethernet.

Training and inference are distinct operational regimes with different bottlenecks, failure modes, and cost structures. The infrastructure team's job differs in each:

- **Training**: maximize delivered FLOP/$ while minimizing expected failure loss.
- **Inference**: meet TTFT/TBT SLOs at minimum cost per served token.

The same model can be bottlenecked by different resources in each regime. A design choice that improves training MFU can degrade inference throughput.

## Control Flow / Architecture
### Training control loop
1. Input pipeline fetches and tokenizes data; DataLoader workers pre-stage batches into pinned host memory.
2. Host dispatches kernels: forward pass, backward pass, gradient synchronization via AllReduce or ReduceScatter+AllGather.
3. Optimizer step updates parameters; LR scheduler adjusts learning rate.
4. At checkpoint intervals: distributed state is saved to local NVMe, then async-copied to shared storage.
5. On failure: job restarts from last valid checkpoint, resumes from saved data-loader position.

Primary objective: maximize delivered useful compute per dollar while controlling failure loss.

### Inference control loop
1. Request admitted to scheduler, queued by priority and estimated length.
2. Prefill phase: entire prompt processed in one forward pass (compute-bound, short duration).
3. Decode phase: autoregressive generation one token per step (memory-bandwidth-bound, slow).
4. KV cache managed by scheduler (pages allocated, evicted, or prefix-shared across requests).
5. Response returned; request completes; KV pages freed.

Primary objective: satisfy TTFT and TBT SLOs at minimum cost per served token.

### Economic loop
```
CapEx/OpEx → nominal GPU-hours
GPU-hours × utilization × (1 - failure_loss) → delivered GPU-hours
Delivered GPU-hours × software_efficiency → useful tokens or model quality
```

## Internal Mechanics
### Training vs inference economics

Training cost (first-order):
```
training_cost ≈ gpu_count × hours × price_per_gpu_hour
```

Inference cost (first-order):
```
cost_per_million_tokens = (gpu_count × hours × price_per_gpu_hour) / (tokens_served / 1e6)
```

A throughput regression that keeps wall-clock time constant can still double cost if it forces a larger cluster or longer run.

### Compute/memory/communication trilemma
Every architectural choice in distributed training trades off against at least one resource:

| Optimization | Helps | Hurts |
|---|---|---|
| Increase parallelism | Lowers per-device memory | Raises communication overhead |
| Larger global batch | Improves compute efficiency | Increases memory footprint |
| Kernel fusion | Reduces memory traffic | Reduces flexibility |
| Gradient accumulation | Reduces communication frequency | Increases peak activation memory |

No single design point optimizes all three.

### MFU and HFU
**MFU (Model FLOP Utilization)**:
```
MFU = observed_model_flops_per_sec / theoretical_peak_flops_per_sec
```

Typical values: 40–60% on production runs. The gap from 100% comes from:
- Communication stalls (AllReduce, AllGather in distributed configs)
- Memory bandwidth saturation (especially at long sequence lengths)
- Kernel launch overhead (CPU dispatch latency between kernels)
- Load imbalance / stragglers (one slow rank stalls all others on synchronous barriers)

MFU is the primary training efficiency KPI — it measures how much of the expensive theoretical peak is converted into useful model work.

**HFU (Hardware FLOP Utilization)**:
```
HFU = MFU × (1 + recompute_overhead_fraction)
```
When activation checkpointing is enabled, each recomputed layer adds ~1/3 of a forward pass to compute cost. HFU is more accurate than MFU when comparing runs with different checkpointing configurations.

### Memory hierarchy for AI workloads

| Level | Capacity (H100) | Bandwidth | Used for |
|---|---|---|---|
| SRAM (L2 / shared memory) | ~50 MB | ~20 TB/s effective | FlashAttention tiles, fusion buffers |
| HBM (GPU DRAM) | 80 GB | ~3.35 TB/s | Weights, activations, KV cache, optimizer state |
| Host DRAM | 500+ GB/node | ~500 GB/s (PCIe 5) | Checkpoint offload, CPU-side optimizer (ZeRO-Offload) |
| NVMe SSD | TBs | ~10–20 GB/s | Checkpoint staging, ZeRO-Infinity offload |

**Operational implication**: FlashAttention's performance gain comes from keeping Q/K/V tiles in SRAM (high bandwidth, low latency) rather than materializing the full attention matrix in HBM. Understanding which level a workload is bound by is prerequisite to roofline reasoning.

### Roofline model applied to AI

The roofline model positions operations on two axes: arithmetic intensity (FLOPs/byte) vs hardware roof (compute peak or memory bandwidth peak).

- **Large batch matrix multiply (GEMM)**: high arithmetic intensity → compute-bound → runs near the Tensor Core roof.
- **Attention at long sequence length during inference**: low intensity (each token attends to many cached K/V entries, memory-bound) → bounded by HBM bandwidth.
- **Small batch inference**: even lower intensity → memory-bandwidth-bound regardless of sequence length.
- **AllReduce / collective communication**: network-bandwidth-bound → bounded by NVLink/IB throughput.

Practical implication: reducing compute time on a communication-bound run improves nothing. Diagnose which roof applies before optimizing.

### Scaling laws and infrastructure implications
Chinchilla scaling laws (Hoffmann et al. 2022) establish that compute-optimal training requires scaling model size and training tokens roughly equally. Infrastructure implications:

- A given FLOP budget translates to a specific GPU-hour target.
- The infrastructure team's job: maximize delivered FLOP/$ and minimize expected failure loss.
- Clusters with different reliability profiles (95% vs 99% job completion rate) can differ by 4× in effective throughput despite identical hardware.

### Expected failure loss model
When a distributed training job fails at time `t` after the last checkpoint at time `t - Δ`, the lost work is `Δ × gpu_count × price_per_gpu_hour`.

Expected lost work across a run:
```
E[lost_work] ≈ (checkpoint_interval / 2) × failure_rate × job_duration
```

Optimal checkpoint interval balances checkpoint I/O cost against expected recovery cost:
```
T_optimal ≈ sqrt(2 × T_checkpoint / λ)
```
where `T_checkpoint` is the time to write a checkpoint and `λ` is the per-unit-time failure probability.

### GPU cluster utilization economics
Nominal GPU-hours ≠ delivered useful GPU-hours. Loss channels:

- **Failed runs and restarts**: a 2% per-node per-hour failure rate on a 512-GPU cluster means ~10 nodes fail per hour on average.
- **Checkpoint overhead**: writing checkpoints every 15 minutes at 10 minutes each = 40% checkpoint time fraction. (This is why async offload is critical.)
- **Scheduler fragmentation**: jobs requiring 256 GPUs when only 200 consecutive slots are available sit queued.
- **Straggler overhead**: one slow GPU stalls all others at synchronization points.

A cluster reporting "90% utilization" may be delivering only 60–70% of useful compute after these factors.

## Operational Relevance
- **MFU and delivered GPU-hours are the primary ROI metrics** for infrastructure investment decisions.
- **SLOs differ by regime**:
  - Training: step-time stability, job completion reliability, checkpoint overhead fraction.
  - Inference: TTFT p95, TBT p95, tokens/sec/GPU, KV cache utilization.
- **Capacity planning must use reliability-adjusted throughput**, not peak specs. A cluster at 95% node reliability is not 95% as good as one at 99%.

Recommended KPI bundle:

| Regime | Primary KPIs |
|---|---|
| Training | MFU, step-time p95/p99, restart count, checkpoint overhead |
| Inference | TTFT p95, TBT p95, tokens/sec/GPU, queue depth |
| Economics | Cost/token, delivered FLOP/$, failure-adjusted throughput |

## Debugging / Failure Scenarios

### Scenario: MFU stuck at ~38%
Triage order:
1. Profile communication fraction of step time (NCCL spans in PyTorch Profiler trace).
2. Check memory bandwidth near saturation (DCGM `DRAM throughput` near 3.3 TB/s on H100 → memory-bound).
3. Measure kernel launch overhead (CPU dispatch latency visible as gaps in profiler trace).
4. Check straggler imbalance (per-rank barrier timing histogram — one rank consistently late).

### Scenario: Cost doubles but wall-clock unchanged
Common causes:
- Increased restart rate (more GPU-hours consumed per unit of useful work).
- Cluster size overprovisioned to hit a deadline despite low MFU.
- Inference serving over-replicated due to TTFT jitter requiring excess capacity.

### Scenario: Inference p99 TTFT spikes under load
Likely causes:
- Long prefill requests blocking decode batches (continuous batching scheduler behavior).
- KV cache evictions under memory pressure stalling new requests.
- Prefill queue depth growing faster than decode completion frees capacity.

## Observability
Key dashboards for this domain:

**Training:**
- MFU trend by job (per-step model FLOPs / theoretical peak).
- Step-time decomposition: compute / communication / data loading.
- Checkpoint overhead timeline.
- Restart rate and expected lost work.

**Inference:**
- TTFT and TBT percentile distributions (p50, p95, p99).
- Queue depth and admission latency.
- KV cache occupancy and eviction rate.
- Prefill vs decode phase time split.

**Economics:**
- Cost per delivered token by model and serving tier.
- Delivered vs nominal GPU-hours (utilization efficiency ratio).
- Failure-adjusted throughput vs theoretical max.

## References
- Hoffmann et al. "Training Compute-Optimal Large Language Models" (Chinchilla). 2022.
- Kaplan et al. "Scaling Laws for Neural Language Models". 2020.
- PaLM technical report (Chowdhery et al.). 2022.
- Williams et al. "Roofline: An Insightful Visual Performance Model for Multicore Architectures". 2009.
- Narayanan et al. "Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM". 2021.
- NVIDIA H100 Architecture whitepaper. 2022.

## Labs
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)
- [vllm-batching-lab.md](labs/vllm-batching-lab.md)
- [checkpoint-recovery-drill.md](labs/checkpoint-recovery-drill.md)
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)

Relevant lab: `mfu-roofline-lab.md` — run a microbenchmark showing the compute-bound vs memory-bound transition by varying batch size; measure achieved FLOP/s and plot against the roofline.
