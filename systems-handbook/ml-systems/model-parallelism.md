---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
---

# Model Parallelism

## Key Questions
Questions this page equips you to answer:

1. A 7B model fits on one GPU. A 70B model doesn't. At what model size does tensor parallelism become necessary vs pipeline parallelism?
2. ZeRO Stage 3 vs Tensor Parallelism for a 140B model on 64 GPUs with 100 Gbps IB — which do you choose and why?
3. The 1F1B pipeline schedule has a bubble. How large is the bubble for PP=8, 16 micro-batches?
4. A 3D-parallel job has TP=8, PP=4, DP=8 on 256 GPUs. Map this to physical topology. What communication crosses node boundaries vs rack boundaries?
5. Full activation checkpointing drops MFU from 55% to 42%. How do you calculate HFU and determine whether the memory savings justified the compute cost?
6. A 128K-token training job uses Ring Attention across 8 TP ranks. What communication operations occur per attention layer?

## Mental Model
Large model training requires parallelism because:

1. **Memory doesn't fit**: a 70B parameter model in BF16 needs ~140 GB for weights alone — before activations, optimizer state, or gradients. No single GPU has this.
2. **Single-GPU compute is too slow**: even at peak FLOP/s, training 70B parameters for trillions of tokens would take years on one device.

The core tension: every parallelism strategy adds communication cost. The goal is to choose the strategy whose communication overhead is hidden by overlapping with computation, matching the available interconnect topology.

## Control Flow / Architecture
### Parallelism dimensions
Three independent axes can be composed:

- **Data Parallelism (DP)**: replicate model; each GPU processes a different data shard; gradients are aggregated.
- **Tensor Parallelism (TP)**: split individual matrix operations across GPUs; requires fast intra-node interconnect.
- **Pipeline Parallelism (PP)**: partition layers across GPUs in a sequential pipeline; requires only point-to-point activation sends.

3D parallelism combines all three: TP within a node (NVLink), PP across nodes in a rack (IB), DP across racks.

### Communication per strategy

| Strategy | Communication type | When it happens | Bandwidth requirement |
|---|---|---|---|
| DP (DDP) | AllReduce on gradients | End of backward | High (all weights) |
| FSDP (ZeRO-3) | AllGather + ReduceScatter | Per compute unit | High but incremental |
| TP | AllReduce per layer | Mid-forward/backward | Low latency critical |
| PP | Point-to-point activations | Between pipeline stages | Moderate |

## Internal Mechanics
### 1. Data Parallelism (DP)

Each GPU holds a full model replica and processes a different micro-batch. Gradients are synchronized via AllReduce after each backward pass.

**DDP gradient bucketing**: PyTorch DDP groups gradients into buckets (default 25 MB) and fires AllReduce on each bucket as it fills during the backward pass. This overlaps communication with backward computation — as gradients for the last layers are being computed, earlier layers' gradients are already being reduced.

**When DP alone is insufficient**:
- Model doesn't fit in GPU memory.
- AllReduce communication time exceeds compute time (rare for large models; more of a concern for small, wide models).

### 2. Fully Sharded Data Parallelism (FSDP / ZeRO)

ZeRO (Zero Redundancy Optimizer) eliminates replication of optimizer state, gradients, and parameters across data-parallel workers.

**ZeRO stages**:

| Stage | What is sharded | Per-GPU memory saving | Communication added vs DDP |
|---|---|---|---|
| Stage 1 | Optimizer state only | ~4× for Adam | None (AllReduce timing unchanged) |
| Stage 2 | + Gradients | ~8× for Adam | None (ReduceScatter instead of AllReduce) |
| Stage 3 | + Parameters | Up to 64× | AllGather before each compute unit |

**FSDP unit wrapping**: FSDP wraps the model at the granularity of "units" (typically one transformer layer). Before each unit's forward pass, FSDP issues an AllGather to reconstruct the full parameters on all ranks. After the backward pass, ReduceScatter sends gradient shards to their owning ranks.

**When FSDP > TP for memory**: FSDP can be applied to any model architecture without modification. TP requires parallelizable matrix multiplications (transformers fit well; irregular architectures may not). For models that barely don't fit on one GPU, FSDP Stage 1 may be sufficient without any TP overhead.

Memory anchor:

- even a single FP32 optimizer-state tensor for a `70B` model is on the order of `~280 GB`
- sharding that state across `8` GPUs drops the per-GPU share to roughly `~35 GB`

That is why FSDP is often the first memory lever before introducing more topology-sensitive forms of model parallelism.

### 3. Tensor Parallelism (TP)

Megatron-LM column/row parallel linear layers split matrix multiplications across GPUs within a node:

- **Column-parallel**: split the weight matrix by output dimension. Each GPU computes a partial output. Output is concatenated (AllGather on forward).
- **Row-parallel**: split the weight matrix by input dimension. Partial outputs are summed (AllReduce on forward).

**For a transformer layer (Megatron-style)**:
- Attention QKV projection: column-parallel → each GPU holds 1/TP of attention heads.
- Attention output projection: row-parallel.
- MLP FC1: column-parallel. MLP FC2: row-parallel.

Total: 2 AllReduce operations per transformer layer (one after attention, one after MLP).

**TP degree constraint**: TP degree must evenly divide the number of attention heads. A model with 32 heads supports TP=1,2,4,8,16,32. Typical production: TP=4 or TP=8 within a single 8-GPU node.

**TP requires NVLink**: TP AllReduces are latency-sensitive and happen mid-forward/backward. PCIe latency (~2 µs) is prohibitive; NVLink (~1 µs, 900 GB/s bidirectional for H100 NVSwitch) is required. Never span TP groups across nodes without NVSwitch-class bandwidth.

Bandwidth boundary:

- NVLink/NVSwitch class bandwidth is roughly `~900 GB/s` bidirectional on current H100-class systems
- PCIe Gen5 x16 is roughly `~64 GB/s`

That `~14x` gap is the real reason TP belongs inside a fast local domain.

### 4. Pipeline Parallelism (PP)

Partition model layers into stages — one stage per GPU or group of GPUs. Activations flow forward through the pipeline; gradients flow backward.

**GPipe (F-then-B) schedule**:
- Split batch into `m` micro-batches.
- Pipeline bubble fraction: `(PP - 1) / (PP - 1 + m)`.
- PP=8, m=16: bubble fraction = 7/23 ≈ 30%.
- Memory: all micro-batch activations must be stored simultaneously for the backward pass.

**1F1B (one forward, one backward) schedule**:
- Each stage alternates: process one forward micro-batch, then one backward micro-batch.
- Same bubble fraction as GPipe for equal `m`, but peak memory is only `PP` micro-batches worth of activations.

**Interleaved 1F1B**:
- Each stage owns `v` non-consecutive layer chunks. Bubble fraction: `(PP - 1) / (PP - 1 + v×m)`.
- Reduces bubble at the cost of more communication.

Operational rule:

- pipeline depth should be materially smaller than micro-batch count
- PP with only a handful of micro-batches wastes too much bubble
- for PP=4, many teams use `16+` micro-batches when memory allows so the bubble is no longer the first-order cost

**PP communication**: only adjacent pipeline stages communicate. Point-to-point activation send/recv. Works well over InfiniBand without requiring all-to-all bandwidth.

### 5. 3D Parallelism and Topology Mapping

For a 256-GPU job with TP=8, PP=4, DP=8:

```
Node structure:  8 GPUs per node → 1 TP group per node (NVLink)
Pipeline:        4 nodes = 1 PP group (inter-node IB point-to-point)
Data parallel:   8 PP groups (AllReduce/ReduceScatter across all 256 GPUs via IB)
```

Communication by tier:
- **Within-node (TP)**: AllReduce per transformer layer via NVLink. Latency-critical.
- **Cross-node within PP group**: send/recv activations between pipeline stages via IB.
- **Cross-rack (DP)**: AllReduce/ReduceScatter gradients across all 32 nodes via IB. Bandwidth-critical.

**Topology mismatch cost**: if TP groups are forced to span nodes (e.g., 16-GPU TP without NVSwitch), per-layer AllReduces go over IB instead of NVLink. This typically drops MFU 20–40%.

### 6. Activation Checkpointing

Discard intermediate activations during the forward pass; recompute them from layer boundaries during the backward pass instead of storing them.

**Compute cost**: each recomputed layer adds ~1/3 of a forward pass in FLOPs. Full recomputation: 1 forward + 1 recompute + 1 backward ≈ 4/3 additional forward FLOPs per backward step.

**HFU with checkpointing**:
```
HFU = MFU × (1 + recompute_overhead_fraction)
```
If full recomputation adds 1/3 of forward FLOPs: `HFU ≈ MFU × 1.33`.

Example: MFU=42% with full recompute → HFU ≈ 56%. The hardware is actually delivering 56% of peak; the 14-point MFU gap is the memory-compute tradeoff cost.

**Selective checkpointing**: checkpoint every N layers, storing activations for the rest. Trades fraction of memory savings for fraction of compute cost. Use when memory is tight but not extreme.

### 7. Sequence Parallelism and Ring Attention

**Sequence Parallelism (SP)**: non-attention ops that require the full sequence (LayerNorm, Dropout) are partitioned across TP ranks along the sequence dimension. Combined with TP to ensure the full sequence is never reconstructed on one GPU.

**Ring Attention**: for contexts >128K tokens, partition the sequence across ranks. Each rank computes attention for its slice of Q against a rolling window of K/V shared via ring communication.

Per attention layer with Ring Attention across 8 ranks:
- 1 AllGather of K/V shards (or ring-pass of K/V) per ring rotation.
- 7 ring rotations for 8 ranks.
- Communication volume per layer: `2 × seq_len × head_dim × num_kv_heads × 2 bytes` per rotation.

### 8. Expert Parallelism for MoE

AllToAll routing sends each token to its assigned expert GPU, expert computes, AllToAll returns results. Communication volume is independent of world size: `2 × tokens × hidden_dim × precision_bytes` per MoE layer.

**Load imbalance**: expert routing can be uneven. Auxiliary loss terms in training encourage balanced routing; at inference time imbalance causes straggler experts. Monitor per-expert utilization during training.

## Operational Relevance
- **TP=8 within a node** is the default for H100 DGX systems with NVSwitch. Never extend TP across nodes without equivalent bandwidth.
- **FSDP over TP** when: model barely doesn't fit, architecture lacks clean column/row structure, or IB bandwidth is limited.
- **PP requires deep micro-batching**: PP=8 needs m ≥ 4×(PP-1) = 28 micro-batches to keep bubble < 20%.
- **Activation checkpointing is almost always worth it** for large models where HBM capacity is the binding constraint.
- Decision boundary:
  - TP inside the fastest local interconnect domain
  - PP only when the model does not fit cleanly inside one such domain
  - FSDP/DP as the outer dimension for memory efficiency and throughput scaling

## Debugging / Failure Scenarios

### Scenario: AllReduce throughput lower than expected for TP
1. Confirm TP is using NVLink, not PCIe: `NCCL_DEBUG=INFO` — look for `NCCL_TOPO_DUMP` showing NVLink paths.
2. Check if TP groups are accidentally spanning nodes (misconfigured topology mapping).
3. Check if any NVLink links are degraded: `nvidia-smi nvlink -e`.

### Scenario: Pipeline bubble exceeds theoretical prediction
Likely causes:
- Micro-batch count too low.
- Load imbalance across stages — some layers are more expensive than others (MoE routing, long-context attention at early layers).
- Memory pressure causing recomputation on some stages but not others.

### Scenario: OOM despite FSDP Stage 3
FSDP Stage 3 must materialize the full compute unit during AllGather. Check:
- Unit wrapping granularity: is one unit = all layers? Should be one unit = one transformer layer.
- Activation checkpointing enabled inside FSDP units?
- Gradient accumulation count: each micro-batch still holds activations until backward.

## Observability
- **Per-rank step time breakdown**: compute, AllReduce/AllGather/ReduceScatter, pipeline bubbles. Profile with PyTorch Profiler + NCCL trace.
- **Activation memory watermark**: track peak per-step activation memory to validate checkpointing.
- **Pipeline stage utilization**: fraction of time each stage is actually computing vs waiting.
- **TP AllReduce bandwidth**: compare against NVLink peak (900 GB/s bidirectional for H100 NVSwitch).

## References
- Shoeybi et al. "Megatron-LM: Training Multi-Billion Parameter Language Models Using Model Parallelism". 2019.
- Narayanan et al. "Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM". 2021.
- Rajbhandari et al. "ZeRO: Memory Optimizations Toward Training Trillion Parameter Models". 2020.
- Huang et al. "GPipe: Efficient Training of Giant Neural Networks Using Pipeline Parallelism". 2019.
- Li et al. "PyTorch FSDP: Experiences on Scaling Fully Sharded Data Parallel". MLSys 2023.
- DeepSpeed documentation: deepspeed.ai/tutorials/zero.

## Labs
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)

Relevant lab: `ddp-fsdp-memory-lab.md` — run a DDP vs FSDP comparison on a small transformer on 2 GPUs; measure per-step memory usage and step time at ZeRO Stage 0, 1, 2, 3.
