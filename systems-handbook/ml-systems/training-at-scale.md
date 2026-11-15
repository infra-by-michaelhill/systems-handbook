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

# Training at Scale

## Key Questions
Questions this page equips you to answer:

1. A training run with FP8 enabled produces NaN losses at step 8000. What are the three most likely causes and how do you diagnose each?
2. Gradient clipping fires on 80% of steps with threshold 1.0. What does this indicate and should you raise the threshold?
3. A 128K-token training job OOMs despite FlashAttention. What causes that FlashAttention doesn't address?
4. Straggler detection shows one rank 40% slower than others at the step barrier. Node shows normal GPU utilization, no XID errors. What do you check next?
5. A training run is fully reproducible on 8 GPUs but not on 64. What sources of non-determinism only appear at scale?
6. How do you measure communication/compute overlap and what does good overlap look like in a profiler trace?

## Mental Model
Production-scale training is an exercise in controlled numerical instability. The training loop operates near the edge of representable precision ranges, and every component — optimizer, gradient synchronization, data pipeline, hardware — is a potential failure point.

Key principle: **stability diagnostics are production telemetry**. Gradient norm, loss curve shape, and activation statistics are monitoring signals — not academic exercises. Alert on them.

Scale anchor:

- a "large" contemporary training job is often in the `~1k GPU` class
- once jobs are in that range, single-rank inefficiency and fabric jitter become fleet-level economics, not local nuisances

## Control Flow / Architecture
### Training step (AMP BF16 path)
1. DataLoader workers fetch and tokenize data; batches are prefetched to GPU pinned memory.
2. Forward pass executes in BF16; activations accumulated.
3. Loss computed; backward pass accumulates gradients in BF16 (or FP32 for stability).
4. If gradient accumulation: N micro-batches accumulate without optimizer step; only final step triggers sync.
5. Distributed sync: AllReduce (DDP) or ReduceScatter (FSDP) across ranks.
6. Gradient norm computed globally; clip if above threshold.
7. Optimizer step updates FP32 master weights; BF16 params cast from master.
8. LR scheduler step.
9. Log metrics; checkpoint if at checkpoint interval.

### FP8 path (Transformer Engine on H100)
1. Forward: weights and activations quantized to FP8 with per-tensor or per-block scaling factors.
2. Attention: FlashAttention handles FP8 quantization internally.
3. Backward: gradients computed in BF16; weights updated in FP32.
4. Scaling factors updated each step based on activation statistics.

## Internal Mechanics
### 1. Optimizer memory

Adam memory per parameter at BF16 training with FP32 optimizer state:
```
2 bytes (BF16 param) + 4 bytes (FP32 master) + 4 bytes (momentum) + 4 bytes (variance) = 14 bytes/param
```

For a 70B model: `70e9 × 14 = 980 GB` total state. Impossible on one GPU — requires ZeRO or FSDP.

**Optimizer alternatives for memory-constrained runs**:
- **AdaFactor**: factors the second moment (row × column approximation). Memory ~4 bytes/param. Slightly slower convergence.
- **Lion**: sign-based update. ~8 bytes/param. No second moment.
- **ZeRO-Offload**: offload optimizer state to CPU DRAM, freeing GPU HBM for activations and weights.

### 2. Mixed precision and numerical stability

**BF16 over FP16 for large models**:
- BF16 has the same 8-bit exponent as FP32 → large dynamic range, resistant to underflow.
- FP16 has a 5-bit exponent → gradient underflow is common without loss scaling for large models.
- BF16 mantissa is only 7 bits (vs FP16's 10 bits) → slightly lower precision, rarely the bottleneck.

**FP8 stability**: FP8 has very limited representable range. Correct scaling per-tensor or per-block is critical:
- Symptoms of misconfigured FP8 scaling: NaN/Inf gradients at specific layers, sudden activation norm collapse, loss spikes without recovery.
- Diagnosis: check Transformer Engine amax history (`te.float8_tensor.get_amax_history()`); look for per-layer scaling factors hitting the minimum floor.

**Attention instability**: at long sequence lengths, Q×K dot products can produce very large pre-softmax logits (values scale with `sqrt(d_k) × seq_len`). Softmax of very large numbers can produce NaN in FP16; BF16 is more resistant.

### 3. Communication/compute overlap

**DDP gradient bucketing**:
PyTorch DDP fires AllReduce on each bucket as its gradients fill during the backward pass (last layer first). With default 25 MB buckets, AllReduce of early layers overlaps with backward computation of later layers.

**FSDP prefetching**:
- Forward: FSDP prefetches the next unit's AllGather while executing the current unit.
- Backward: ReduceScatter for the current unit fires while computing the previous unit's backward.

**Measuring overlap with PyTorch Profiler**:
- Good overlap: NCCL kernel timeline runs concurrently with CUDA compute kernels.
- Bad overlap: NCCL wait events appear as gaps (CPU thread blocked waiting for AllReduce to complete before launching next compute kernel).
- Quantify: `allreduce_time / step_time` should be < 0.15 on well-tuned runs; > 0.3 indicates communication bottleneck.

Communication budget anchor:

- a `1 GB` collective can complete in low-single-digit milliseconds inside an NVLink/NVSwitch node
- the same order of magnitude payload across nodes is often an order of magnitude slower, commonly low tens of milliseconds

That intra-node vs inter-node gap is why topology mistakes show up as sudden step-time regressions with no model-code change.

### 4. Gradient accumulation

Accumulate gradients over N micro-batches, then run the optimizer step. Effective batch size = `per_device_batch × world_size × accumulation_steps`.

**Correct clipping with accumulation**: clip after accumulation, not per micro-batch. Clipping per micro-batch produces an incorrect global norm — accumulated gradients together may be in range even if each individual micro-batch gradient appears large.

**FSDP + accumulation**: use `model.no_sync()` context manager during accumulation steps to disable ReduceScatter. Forgetting this causes N redundant synchronizations instead of 1.

**BF16 accumulation error**: at high micro-batch counts, small gradient contributions from early steps can round to zero in BF16. Accumulate in FP32 when using many micro-batches: `gradient_accumulation_dtype=torch.float32`.

### 5. FlashAttention operational behavior

FlashAttention computes exact attention using tiled SRAM computation, avoiding materializing the full NxN attention matrix in HBM:
- **Memory**: O(N) instead of O(N²) for attention weights.
- **Speed**: 2–4× faster than standard attention due to IO reduction.
- **Constraints**: requires BF16/FP16/FP8 dtypes; head dimension must be a multiple of 16 (typically 64 or 128); requires CUDA SM80+.

**What FlashAttention does not address**:
- **Non-attention activations**: MLP activations scale with batch × seq_len × hidden_dim. At 128K tokens with batch=4 and hidden_dim=8192: `4 × 128000 × 8192 × 2 bytes = 8 GB` per MLP layer, per micro-batch. With 80 layers, this is the dominant memory consumer, not attention.
- **KV cache at inference**: FA reduces compute memory, not serving KV cache size.
- **Gradient buffers**: all parameter gradients still held in memory.

If a 128K training run OOMs despite FA: first profile the memory breakdown by layer type. Usually MLP activations or embedding layers are the actual culprit — address with activation checkpointing at non-attention layers.

### 6. Gradient clipping

Global gradient norm clipping scales the entire gradient vector if its L2 norm exceeds the threshold:
```python
torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
```

**Interpreting clip event rate**:
| Clip rate | Interpretation |
|---|---|
| < 20% | Normal, especially early in training |
| 20–60% | Elevated; check LR and weight initialization |
| > 60% | Numerical instability developing; investigate |
| Growing over time | Gradient norms trending up → potential divergence |

**Raising the threshold** vs fixing the instability: raising to 5.0 may suppress symptoms while the underlying instability grows. First determine whether gradients are genuinely large (hard problem) or exhibiting pathological growth (numerical issue).

**ZeRO interaction**: with ZeRO-3, gradients are sharded. Correct clipping AllReduces the per-shard norms first, then clips globally. Incorrect implementations clip per-shard independently, producing an effective threshold that's `max_norm × sqrt(world_size)` too aggressive.

### 7. Loss scaling (FP16)

GradScaler multiplies loss by a large scale factor before backward to keep FP16 gradients in representable range. If Inf/NaN detected: skip optimizer step; reduce scale factor. If no overflow for many steps: increase scale factor.

**Not needed for BF16**: BF16 dynamic range is large enough for typical gradient magnitudes. BF16 training does not require GradScaler.

**FP8 uses different scaling**: Transformer Engine manages per-tensor scaling factors independently of GradScaler.

### 8. Straggler detection and mitigation

In synchronous training, every rank waits at the AllReduce/ReduceScatter barrier for the slowest rank. A 40% slower GPU makes the entire job 40% slower.

**Sources of stragglers not visible as high GPU utilization**:
- **NIC issues**: RDMA retransmits or packet loss cause NIC to stall without using GPU. Check `ethtool -S <nic> | grep err` and InfiniBand port counters (`perfquery`).
- **PCIe topology**: GPU and NIC on different PCIe root complexes causes copy overhead for GPUDirect RDMA. Check `nvidia-smi topo -m`.
- **OS jitter**: kernel page faults or scheduler preemption cause multi-millisecond delays. Check `dmesg` for memory pressure; enable CPU isolation for training processes.
- **Data loader**: one rank processing longer sequences due to poor shuffling or bucket imbalance.

**Detection**: per-rank time at barrier histogram. The slow rank is consistently the outlier. Log with:
```python
dist.barrier()
step_end = time.time()
# allreduce the step_end values and compute std dev
```

Useful diagnostics:

```bash
NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH
```

and a per-rank step-time histogram exported to metrics or logs. If one rank is even `~10%` slower than the median on every step, the whole synchronous job pays that tax.

### 9. Reproducibility

**Full bit-identical determinism**: expensive and rarely necessary. Requires deterministic CUDA ops (`torch.use_deterministic_algorithms(True)`), fixed data order, fixed seeds at all ranks, and same exact hardware.

**Statistical reproducibility** (similar loss curves, same final quality): the practical goal.

**Sources of non-determinism at 64 GPUs not seen at 8**:
- **NCCL algorithm selection**: NCCL may select different ring topologies for different world sizes, changing floating-point reduction order.
- **FP32 AllReduce reduction order**: sum of 64 values vs sum of 8 values in different tree configurations produces different rounding.
- **Data shuffling**: without checkpointing data loader position, different world sizes see different shard assignments.
- **cuBLAS TF32**: enabled by default on Ampere+; reduction ordering differs per GEMM shape.

### 10. Loss curve diagnostics

| Loss pattern | Most likely cause |
|---|---|
| Spike then recovery | Hard batch or transient gradient spike — tolerable if rare |
| Spike with no recovery | Numerical divergence; checkpoint to pre-spike |
| Plateau followed by spike | Learning rate warmup too slow; or instability accumulating |
| Loss higher immediately after restart | Missing checkpoint state: RNG, data position, or optimizer |
| Loss worse than step 0 after restart | Wrong checkpoint loaded; verify step counter matches |

## Operational Relevance
- **Alert on gradient norm** exceeding 5× rolling mean — this predicts loss spikes 50–200 steps before they occur.
- **Alert on loss scale factor** (FP16 only) dropping below 256 — indicates persistent gradient overflow.
- **Set NCCL_TIMEOUT**: default NCCL hangs indefinitely on rank failure. Set `NCCL_TIMEOUT=1800` (30 minutes). Treat hung collectives as a failure mode, not just a slow run.
- **Log per-step checkpoint overhead**: if checkpoint time > 10% of step time, move to async offload.
- **Global batch sizes in the low millions of tokens** are normal for large pretraining runs. Treat batch-size changes as systems changes: they alter memory pressure, communication cadence, and optimization behavior together.

## Debugging / Failure Scenarios

### Scenario: NaN loss at step 8000 with FP8
1. Check FP8 amax history in Transformer Engine logs for the layer that first produced NaN.
2. Check gradient norm at steps 7990–8000 for rising trend preceding the NaN.
3. Check activation statistics (residual stream norm) for outlier growth.
4. Roll back to the last checkpoint before step 8000 and resume with BF16 to confirm FP8 is the cause.

### Scenario: 128K OOM despite FlashAttention
1. Use `torch.cuda.memory_stats()` to profile memory by tensor category.
2. Check if non-attention activations (MLP, LayerNorm) are checkpointed.
3. Check gradient accumulation count: each micro-batch retains some activations.
4. Reduce per-GPU micro-batch size by 1 and check headroom.

### Scenario: Straggler with normal GPU utilization
1. Check NIC error counters: `ethtool -S <nic> | grep -E "err|drop|retran"`.
2. Check IB port counters: `perfquery -x 0 <port>` for symbol errors.
3. Run a point-to-point bandwidth test between suspect node and others: `ib_write_bw -d mlx5_0`.
4. Check PCIe topology: `nvidia-smi topo -m` — GPU and NIC should share a PCIe root complex.
5. Enable CPU isolation for training ranks to eliminate OS jitter.

## Observability
- **Per-step gradient norm**: log every step; alert on 5× rolling mean threshold.
- **Per-step loss**: alert on NaN, on 3× step-over-step spike.
- **Per-rank barrier timing**: histogram of time at barrier vs mean; flag rank > 20% above mean.
- **Communication fraction**: `allreduce_ms / step_ms` via PyTorch Profiler NCCL trace.
- **FP8 scale factors**: track per-layer amax history for scaling floor violations (Transformer Engine).

## References
- Dao et al. "FlashAttention: Fast and Memory-Efficient Exact Attention with IO-Awareness". 2022.
- Dao et al. "FlashAttention-2". 2023.
- Rajbhandari et al. "ZeRO: Memory Optimizations Toward Training Trillion Parameter Models". 2020.
- Micikevicius et al. "Mixed Precision Training". ICLR 2018.
- NVIDIA Transformer Engine documentation (FP8 training).
- PyTorch AMP documentation.

## Labs
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)
- [checkpoint-recovery-drill.md](labs/checkpoint-recovery-drill.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
