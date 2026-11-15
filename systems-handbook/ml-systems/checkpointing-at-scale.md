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

# Checkpointing at Scale

## Key Questions
Questions this page equips you to answer:

1. How do you compute the checkpoint interval that minimizes expected lost work plus checkpoint overhead?
2. Which exact state components must be checkpointed to resume without training trajectory drift?
3. Why can size-only checkpoint validation pass while load-time still fails?
4. For large FSDP jobs, when is rank-sharded checkpointing mandatory over rank-0 aggregation?
5. An async checkpoint offload takes 45 seconds per save. Training steps take 2 seconds each. What is the overhead and how do you reduce it?
6. A job resumes from checkpoint but the loss curve is higher than the pre-checkpoint curve. What state was missing from the checkpoint?

## Mental Model

Checkpointing solves a simple problem with complex mechanics: training jobs on large clusters fail. A failed job without a recent checkpoint loses all work since the last save. But checkpointing itself consumes compute time and I/O bandwidth that would otherwise serve training.

The design goal is **minimum expected lost work subject to acceptable checkpoint overhead**. This requires modeling both failure rate and checkpoint cost, then choosing interval and format accordingly.

Key principle: **a checkpoint is not valid until it has been loaded and verified**. Size-based validation catches truncation; only load-and-verify catches corruption, version mismatches, and tensor shape errors that manifest at resume time.

Scale anchor:

- a `70B` model's BF16/FP16 weights alone are on the order of `~140 GB`
- full restart state is much larger once optimizer state, RNG, and scheduler state are included

## Control Flow / Architecture

### Checkpoint lifecycle
1. At checkpoint interval N, pause training after optimizer step completes.
2. Serialize all required state (weights, optimizer state, RNG, data loader position, scheduler, scaler, step counter).
3. Write to local NVMe (fast) or directly to shared storage (slower, durable).
4. If async: copy proceeds in background thread; training resumes immediately.
5. Validate: checksum, size check, or load-and-verify on a separate process.
6. On resume: load checkpoint to all ranks, verify step counter matches expected, resume DataLoader from saved position.

### FSDP distributed checkpoint path
1. Each rank serializes its local shard of parameters and optimizer state.
2. Shards written in parallel to a shared filesystem (Lustre, NFS, S3).
3. On resume: ranks reload their respective shards without full reconstruction on rank 0.
4. Format: PyTorch Distributed Checkpoint (DCP) produces a directory of shard files with a metadata file describing the mapping.

## Internal Mechanics

### 1. Expected lost work model

Given:
- Mean time between failures (MTBF) for the job: `T_fail`
- Checkpoint interval: `T_ckpt`
- Checkpoint write time: `T_write`

Expected lost work on failure = `T_ckpt / 2` (uniform failure distribution within interval).

Checkpoint overhead fraction = `T_write / T_ckpt`.

Optimal interval minimizes `(T_ckpt / 2) + T_write * (training_time / T_ckpt)`:

```
T_ckpt_optimal = sqrt(2 × T_write × T_fail)
```

Example: `T_fail = 24 hours`, `T_write = 10 minutes`:
```
T_ckpt_optimal = sqrt(2 × 10 × 24 × 60 minutes) ≈ sqrt(28800) ≈ 170 minutes ≈ 3 hours
```

Overhead = `10 / 170 ≈ 6%` of training time. Expected lost work ≈ 85 minutes.

**Rule of thumb**: on large GPU clusters (MTBF ≈ 4–24 hours for a 512+ GPU job), checkpoint every 1–3 hours.

### 2. State components required for exact resume

Missing any of these causes trajectory drift:

| State component | What happens if missing |
|---|---|
| Model weights (BF16/FP32) | Cannot continue training |
| FP32 optimizer state (momentum, variance) | Optimizer warm-up restarts; loss curve jumps |
| LR scheduler state | Wrong learning rate at resume step |
| RNG states (CPU, CUDA, Python random, numpy) | Different data augmentation; non-reproducibility |
| DataLoader position (dataset shard + offset) | Data repetition or skipping; potential overfitting/underfitting |
| GradScaler state (FP16 only) | Scale factor resets; potential gradient overflow |
| Step counter | Log metrics and checkpoint intervals misaligned |
| FSDP flat parameter metadata | Shapes required to reconstruct shards correctly |

**Most commonly forgotten**: RNG state and DataLoader position. These produce correct loss curves for a few steps after resume, then diverge.

### 3. Checkpoint formats

**`torch.save` / `state_dict` (rank-0 aggregation)**:
- Rank 0 gathers all parameters and optimizer state before saving.
- Simple; produces a single file.
- For a 70B model with Adam: `70e9 × 14 bytes ≈ 980 GB` — exceeds GPU HBM.
- Requires CPU offload during save. Save time: 20–60 minutes on NFS.
- Not viable above ~30B parameters.

In practice, sharded distributed checkpoint APIs are often an order of magnitude faster than naive monolithic `torch.save` once model size and world size are large enough.

**FSDP sharded checkpoints (PyTorch DCP)**:
- Each rank saves its local shard concurrently.
- Total checkpoint time ≈ `shard_size / (write_bandwidth_per_rank)`.
- For 256 ranks writing 4 GB shards each at 2 GB/s: ≈ 2 seconds per rank (in parallel).
- Checkpoint is not portable across different world sizes without resharding.

**Resharding on resume**: if you resume a 256-GPU job on 512 GPUs, shard sizes differ. PyTorch DCP supports resharding at load time via the `DefaultLoadPlanner`.

### 4. Async checkpoint offload

Synchronous checkpoint blocks training. Async offload overlaps checkpoint write with the next training steps:

```python
# After optimizer step:
# 1. Copy state to pinned CPU memory (fast — GPU-to-CPU HBM copy)
cpu_state = {k: v.cpu() for k, v in model.state_dict().items()}

# 2. Launch background thread to write to storage
threading.Thread(target=save_to_storage, args=(cpu_state, path)).start()

# 3. Training continues immediately
```

**Constraint**: the CPU buffer must hold the full state. For a 70B model: 980 GB of DRAM required. Use NVMe-backed tmpfs or a storage node with sufficient capacity.

**Overlap timing**: GPU-to-CPU copy takes ~2–10 seconds (PCI-e bandwidth); storage write takes 30–300 seconds depending on filesystem. Training resumes after the GPU-to-CPU copy, while the disk write continues in background.

Object-store write anchor:

- per-node sustained write rates in the `~2-5 GB/s` range are already good
- that means a single `140 GB` weight payload still takes on the order of `~30-70 seconds` to flush if one node is responsible for it

**Failure during async write**: if the job fails after GPU copy but before disk write completes, the checkpoint may be partial. Always write to a temp path and rename atomically (`os.rename`) after write completes.

### 5. Checkpoint validation

**Size check**: verify file size matches expected size. Catches truncation from killed writes. Does not catch:
- Tensor corruption (bit flips, partial writes with correct size)
- State dictionary key mismatches (wrong model version)
- Tensor shape errors (model architecture mismatch)

**Load-and-verify**: load the checkpoint on a CPU process and verify:
```python
state = torch.load(path, map_location='cpu')
assert state['step'] == expected_step
assert state['model'].keys() == reference_model.state_dict().keys()
for k, v in state['model'].items():
    assert v.shape == reference_model.state_dict()[k].shape
```

**Checksum**: `sha256` of the checkpoint file. Catches bit corruption. Store checksum alongside checkpoint.

**In practice**: run load-and-verify in a background process after every checkpoint write. Alert if validation fails before writing the next checkpoint over the previous one.

### 6. Warm vs cold restart

**Warm restart** (most common): job interrupted mid-run; resume from latest checkpoint on the same or equivalent cluster. DataLoader resumes from saved position. Loss curve continues smoothly.

**Cold restart** (rare): resume on different world size or different architecture. Requires:
1. Resharding for FSDP (DCP supports this).
2. DataLoader reset to beginning or approximate position (if position wasn't sharded-checkpointed).
3. Recomputing the LR schedule from the saved step.

**"Loss higher after restart"**: almost always DataLoader or optimizer state missing. Loss should be within noise of the pre-checkpoint trajectory within 5–10 steps on correct restart.

### 7. Checkpoint storage infrastructure

**Local NVMe first**: fastest write (3–7 GB/s per server). Not durable if node dies.

**Tiered offload**:
1. Write to local NVMe (seconds).
2. Background copy to shared filesystem (Lustre, GPFS) or object storage (S3).
3. Delete local NVMe copy once shared storage write confirmed.

**Retention policy**: keep last N checkpoints (typically 3–5). Keep checkpoints at milestone steps (10%, 25%, 50%, 75% through training). The most recent checkpoint before a loss spike is critical for recovery.

**S3 checkpoint pattern**: use `s3://bucket/run-id/step-{N}/` directory structure. Write with multipart upload for large files. Use S3 versioning or Object Lock for critical checkpoints.

## Operational Relevance

- **Checkpoint interval selection**: use the `sqrt(2 × T_write × T_fail)` formula. For large GPU clusters with 8-hour MTBF and 5-minute checkpoint time: `sqrt(2 × 5 × 480) ≈ 69 minutes`. Round to 1 hour.
- **Async offload is required** above ~7B parameters to keep checkpoint overhead below 5% of training time.
- **Always validate checkpoints**: a corrupt checkpoint discovered after a job failure, when the previous checkpoint has already been deleted, is a multi-day loss.
- **FSDP sharded checkpoints are mandatory** above ~30B parameters. Rank-0 aggregation requires CPU DRAM that is not available at scale.
- **Test resume periodically** even when jobs are running. Many teams discover checkpoint issues only after a real failure.
- A useful sanity check: a `30 minute` checkpoint interval with a `60 second` synchronous checkpoint cost burns about `3%` of training time. If your observed cost is materially worse, improve the format or offload path before tightening the interval.

## Debugging / Failure Scenarios

### Scenario: Loss higher immediately after restart
1. Check that all optimizer state was included in the checkpoint (momentum, variance for all parameter groups).
2. Check that LR scheduler state was restored (`scheduler.load_state_dict()`).
3. Check DataLoader position: if data is repeating, loss may appear lower (memorization), not higher.
4. Check RNG state: verify CPU, CUDA, and Python RNG states are all restored.
5. Load the checkpoint in isolation and compare the optimizer's `state_dict` key count against the model's parameter count.

### Scenario: Checkpoint write time growing over training
Likely causes:
- Checkpoint includes growing training logs or metadata.
- Storage filesystem congestion (other jobs checkpointing simultaneously).
- FSDP unit size increasing due to gradient accumulation buffers.

Diagnosis: time each phase — GPU-to-CPU copy, CPU-to-storage write. Profile storage bandwidth with `iostat -x 1` on the writer nodes.

### Scenario: Resume hangs during AllGather for FSDP checkpoint load
FSDP DCP load requires all ranks to participate in the load. If one rank fails to read its shard:
1. Check that all shard files exist and are readable by all ranks.
2. Check filesystem permissions and mount points on all nodes.
3. Verify the checkpoint metadata file is not corrupted: `cat <ckpt_dir>/metadata.json`.

## Observability

- **Checkpoint write duration**: log start/end time and file size per checkpoint; alert if duration > 2× baseline.
- **Checkpoint validation status**: log pass/fail per checkpoint; alert immediately on failure.
- **Storage capacity**: checkpoint directories grow monotonically; alert at 80% storage utilization.
- **Time since last valid checkpoint**: alert if no validated checkpoint exists for > 2× the checkpoint interval (indicates checkpointing is silently failing).
- **Resume step verification**: on restart, log the loaded step counter and compare against the expected value.

## References
- PyTorch Distributed Checkpoint (DCP) documentation.
- PyTorch FSDP documentation: checkpoint and resume section.
- Egert et al. "CheckFreq: Frequent, Fine-Grained DNN Checkpointing". USENIX FAST 2021.
- Mohan et al. "CheckMate: Breaking the Memory Wall with Optimal Tensor Rematerialization". MLSys 2021.
- Google "Pathways: Asynchronous Distributed Dataflow for ML". MLSys 2022 (checkpoint at scale discussion).

## Labs
- [checkpoint-recovery-drill.md](labs/checkpoint-recovery-drill.md)
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
