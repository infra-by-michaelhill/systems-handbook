---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
  - ml-systems/training-at-scale.md
---

# Training Performance Engineering

## Key Questions
1. How do you break training step time into compute, communication, and input-pipeline components?
2. When does MFU mislead because the real bottleneck is outside model FLOPs?
3. Why does adding more GPUs often reduce efficiency faster than expected?
4. How do pipeline bubbles, stragglers, and overlap failures show up in traces?
5. What is the fastest way to distinguish memory-bound, communication-bound, and input-bound runs?
6. Why can good average step time still hide poor cluster economics?
7. Which metrics are most useful when a large training run "feels slow"?
8. When should you optimize batch shape instead of kernel config?

## Mental Model
Training performance is throughput of useful steps, not just high device activity.

The main budget is:

- compute time
- communication time
- input wait time
- restart or checkpoint overhead

Performance work starts by asking which fraction of the step belongs to which bucket. Everything else is tuning without a model.

Healthy first-pass decomposition for a large, well-tuned run is often roughly:

- compute: `~65%`
- communication: `~20%`
- input pipeline: `~10%`
- checkpointing and misc overhead: `~5%`

Treat that as a diagnostic anchor, not a law. The point is to notice when one bucket has become obviously too large.

## Control Flow / Architecture
### Step-time decomposition
1. Input pipeline prepares the batch.
2. Forward and backward kernels execute.
3. Gradients synchronize.
4. Optimizer and housekeeping complete.
5. Optional checkpoint or logging work occurs.

MFU anchor:

- for large LLM training, sustained MFU in the `40-60%` range is already strong
- much lower values do not automatically mean kernels are bad; they often mean communication, input, or restart loss is dominating delivered throughput

### Performance loop
1. Measure one representative trace.
2. Classify the dominant bottleneck.
3. Change one parameter or topology assumption.
4. Re-measure useful step throughput and cost.

First diagnostic moves:

```bash
nsys profile --trace=cuda,nvtx,osrt -o train_trace python train.py
```

and inside the training code:

```python
start = torch.cuda.Event(enable_timing=True)
end = torch.cuda.Event(enable_timing=True)
```

for per-phase timing when a full profiler run is too heavy.

## Internal Mechanics
### MFU versus delivered throughput
MFU is useful, but it does not capture:

- input starvation
- checkpoint pauses
- restart loss
- queueing for cluster resources

Use MFU alongside delivered tokens or steps per unit time.

### Communication overlap
Good overlap means communication kernels run while useful compute is still happening. Bad overlap means whole parts of the step are serialized behind collectives.

The higher the scale, the more these details dominate economics.

### Pipeline bubbles and imbalance
At larger scale, one slow rank, one slow stage, or one skewed micro-batch can waste many other devices. This is why histograms and rank-level breakdowns matter more than one global average.

Useful rule: one rank that is `10%` slower than the median wastes about `10%` of every other rank's time in a synchronous job. That is why "only one weak host" is still a cluster-wide economics problem.

### Batch-shape engineering
Changing:

- sequence length
- micro-batch size
- accumulation steps
- parallelism strategy

often has bigger impact than changing a low-level kernel flag because it changes memory pressure and communication frequency together.

Decision boundary:

- if compute dominates, optimize kernels or batch shape
- if communication dominates, revisit topology, overlap, and parallelism degree
- if input wait dominates, stop touching kernels and fix the data path first

## Operational Relevance
- Training-performance work is cost work.
- Trace-driven decomposition prevents teams from optimizing the wrong layer.
- Rank-level imbalance matters more as cluster size grows.

## Debugging / Failure Scenarios
### Scenario: step time regressed after scale-up
Check whether communication or load imbalance grew faster than compute shrank. PyTorch Profiler or Nsight Systems should show whether NCCL bars got wider, overlap disappeared, or input gaps opened.

### Scenario: GPU utilization looks high but run economics are poor
Check checkpoint overhead, restart rate, and useful tokens per dollar instead of utilization alone.

### Scenario: one rank is consistently late
Check for data skew, network issues, PCIe or NUMA mismatch, or host-side jitter.

## Observability
- step time breakdown
- MFU and delivered tokens/sec
- communication fraction of step time
- rank-level barrier or sync skew
- checkpoint overhead fraction
- restart count and lost-work estimate

## References
- PyTorch profiler recipe: https://docs.pytorch.org/tutorials/recipes/recipes/profiler_recipe.html
- PyTorch profiler integration docs: https://docs.pytorch.org/docs/main/accelerator/profiler.html
- NVIDIA Transformer Engine docs: https://docs.nvidia.com/deeplearning/transformer-engine/user-guide/index.html

## Labs
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
