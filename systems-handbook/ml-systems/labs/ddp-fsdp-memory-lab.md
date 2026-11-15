---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/model-parallelism.md
---

# Lab: DDP vs FSDP Memory Comparison

**Type**: Hands-on Lab
**Section**: ml-systems/model-parallelism.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: 2× GPUs with ≥8 GB VRAM each (preferred); CPU-only with gloo backend supported

## Objective

Run identical training steps on a GPT-2-scale transformer (~100M parameters) using DDP (ZeRO Stage 0), FSDP Stage 1, Stage 2, and Stage 3. At each stage you will measure peak GPU memory per rank and wall-clock step time, directly observing how ZeRO progressively shards optimizer state, gradients, and parameters to reduce per-rank memory. This makes the theoretical memory math from the content page concrete and measurable.

## Prerequisites

### Software

```bash
pip install torch==2.2.0
```

Verify distributed is available:
```bash
python -c "import torch.distributed; print('OK')"
```

### Hardware

- **2× GPU path**: 2× NVIDIA GPUs with ≥8 GB VRAM each (any A/V/RTX generation). Both GPUs can be in the same machine.
- **CPU fallback**: set `DEVICE=cpu` and `BACKEND=gloo` in the script. Memory measurements will reflect CPU RAM; relative differences still hold.

### Prior Reading

- [Model Parallelism](../model-parallelism.md) — ZeRO stages, FSDP unit wrapping, AllGather/ReduceScatter

## Setup

```bash
mkdir -p ~/labs/ddp-fsdp && cd ~/labs/ddp-fsdp
python3 -m venv .venv && source .venv/bin/activate
pip install torch==2.2.0
```

Create the benchmark script:

```bash
cat > fsdp_bench.py << 'EOF'
"""
DDP vs FSDP memory and step-time benchmark.
Run with: torchrun --nproc_per_node=2 fsdp_bench.py
Or CPU:   torchrun --nproc_per_node=2 fsdp_bench.py --device cpu
"""
import argparse
import os
import time
import torch
import torch.nn as nn
import torch.distributed as dist
from torch.nn.parallel import DistributedDataParallel as DDP
from torch.distributed.fsdp import FullyShardedDataParallel as FSDP
from torch.distributed.fsdp import ShardingStrategy, MixedPrecision
from torch.distributed.fsdp.wrap import transformer_auto_wrap_policy
import functools

parser = argparse.ArgumentParser()
parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
parser.add_argument("--steps", type=int, default=10)
parser.add_argument("--batch", type=int, default=8)
parser.add_argument("--seq_len", type=int, default=512)
args = parser.parse_args()

# ── Model: GPT-2 scale (~117M parameters) ─────────────────────────────────────
class TransformerBlock(nn.Module):
    def __init__(self, d_model=768, nhead=12, dim_ff=3072, dropout=0.1):
        super().__init__()
        self.attn = nn.MultiheadAttention(d_model, nhead, dropout=dropout, batch_first=True)
        self.ff = nn.Sequential(
            nn.Linear(d_model, dim_ff),
            nn.GELU(),
            nn.Linear(dim_ff, d_model),
        )
        self.ln1 = nn.LayerNorm(d_model)
        self.ln2 = nn.LayerNorm(d_model)

    def forward(self, x):
        attn_out, _ = self.attn(x, x, x)
        x = self.ln1(x + attn_out)
        x = self.ln2(x + self.ff(x))
        return x

class GPT2Scale(nn.Module):
    def __init__(self, vocab_size=50257, d_model=768, nhead=12, num_layers=12, dim_ff=3072, seq_len=512):
        super().__init__()
        self.embed = nn.Embedding(vocab_size, d_model)
        self.pos_embed = nn.Embedding(seq_len, d_model)
        self.blocks = nn.ModuleList([TransformerBlock(d_model, nhead, dim_ff) for _ in range(num_layers)])
        self.ln_f = nn.LayerNorm(d_model)
        self.head = nn.Linear(d_model, vocab_size, bias=False)

    def forward(self, x):
        B, S = x.shape
        pos = torch.arange(S, device=x.device).unsqueeze(0)
        h = self.embed(x) + self.pos_embed(pos)
        for block in self.blocks:
            h = block(h)
        return self.head(self.ln_f(h))

# ── Distributed setup ──────────────────────────────────────────────────────────
backend = "gloo" if args.device == "cpu" else "nccl"
dist.init_process_group(backend=backend)
rank = dist.get_rank()
world_size = dist.get_world_size()

if args.device == "cuda":
    torch.cuda.set_device(rank)
device = torch.device(f"{args.device}:{rank}" if args.device == "cuda" else args.device)

def count_params(model):
    return sum(p.numel() for p in model.parameters())

def mem_mb():
    if args.device == "cuda":
        torch.cuda.synchronize()
        return torch.cuda.max_memory_allocated(device) / 1024**2
    return 0.0  # CPU: not tracked

def reset_mem():
    if args.device == "cuda":
        torch.cuda.reset_peak_memory_stats(device)

def run_experiment(label, model, steps=args.steps):
    optimizer = torch.optim.AdamW(model.parameters(), lr=1e-4)
    loss_fn = nn.CrossEntropyLoss()

    # Warmup
    for _ in range(2):
        x = torch.randint(0, 50257, (args.batch, args.seq_len), device=device)
        y = torch.randint(0, 50257, (args.batch, args.seq_len), device=device)
        logits = model(x)
        loss = loss_fn(logits.view(-1, 50257), y.view(-1))
        loss.backward()
        optimizer.step()
        optimizer.zero_grad()

    reset_mem()
    dist.barrier()
    t0 = time.time()

    for _ in range(steps):
        x = torch.randint(0, 50257, (args.batch, args.seq_len), device=device)
        y = torch.randint(0, 50257, (args.batch, args.seq_len), device=device)
        logits = model(x)
        loss = loss_fn(logits.view(-1, 50257), y.view(-1))
        loss.backward()
        optimizer.step()
        optimizer.zero_grad()

    if args.device == "cuda":
        torch.cuda.synchronize()
    elapsed = time.time() - t0
    peak_mem = mem_mb()

    if rank == 0:
        print(f"  {label:30s}  peak_mem={peak_mem:7.1f} MB  step_time={elapsed/steps*1000:6.1f} ms")

    return peak_mem

# ── Experiments ────────────────────────────────────────────────────────────────
if rank == 0:
    model_tmp = GPT2Scale(seq_len=args.seq_len)
    total_params = count_params(model_tmp)
    del model_tmp
    print(f"\nGPT-2 scale transformer: {total_params/1e6:.1f}M parameters")
    print(f"Device: {args.device}  |  World size: {world_size}  |  Batch: {args.batch}  |  Seq: {args.seq_len}")
    print(f"{'Strategy':30s}  {'Peak mem/rank':>14s}  {'Step time':>10s}")
    print("-" * 60)

dist.barrier()

# ── DDP (ZeRO Stage 0: full replica on every rank) ───────────────────────────
model = GPT2Scale(seq_len=args.seq_len).to(device)
model = DDP(model, device_ids=[rank] if args.device == "cuda" else None)
ddp_mem = run_experiment("DDP (ZeRO Stage 0)", model)
del model

dist.barrier()

# ── FSDP Stage 1: shard optimizer state only ─────────────────────────────────
# ShardingStrategy.SHARD_GRAD_OP corresponds to ZeRO Stage 2 in PyTorch FSDP naming.
# PyTorch FSDP does not directly expose Stage 1 (optimizer-state-only sharding).
# Use NO_SHARD + ZeRO-1-like optimizer (Fairscale OSS) or just show Stage 2 and 3.
# Here we approximate Stage 1 by showing SHARD_GRAD_OP (Stage 2) and FULL_SHARD (Stage 3).

model = GPT2Scale(seq_len=args.seq_len).to(device)
wrap_policy = functools.partial(
    transformer_auto_wrap_policy,
    transformer_layer_cls={TransformerBlock}
)
model = FSDP(
    model,
    sharding_strategy=ShardingStrategy.SHARD_GRAD_OP,  # ZeRO Stage 2: shard grads + optimizer state
    auto_wrap_policy=wrap_policy,
    device_id=rank if args.device == "cuda" else None,
)
s2_mem = run_experiment("FSDP SHARD_GRAD_OP (Stage 2)", model)
del model

dist.barrier()

model = GPT2Scale(seq_len=args.seq_len).to(device)
model = FSDP(
    model,
    sharding_strategy=ShardingStrategy.FULL_SHARD,     # ZeRO Stage 3: shard params + grads + optimizer
    auto_wrap_policy=wrap_policy,
    device_id=rank if args.device == "cuda" else None,
)
s3_mem = run_experiment("FSDP FULL_SHARD (Stage 3)", model)
del model

dist.barrier()

if rank == 0:
    print()
    print("Memory reduction (relative to DDP):")
    if ddp_mem > 0:
        print(f"  SHARD_GRAD_OP vs DDP: {ddp_mem/s2_mem:.2f}× reduction  ({(1-s2_mem/ddp_mem)*100:.0f}% saved)")
        print(f"  FULL_SHARD vs DDP:    {ddp_mem/s3_mem:.2f}× reduction  ({(1-s3_mem/ddp_mem)*100:.0f}% saved)")
    print()
    print("Expected (2-rank, Adam, BF16 model weights):")
    print("  SHARD_GRAD_OP: ~30–50% reduction (gradients + optimizer state sharded)")
    print("  FULL_SHARD:    ~50–65% reduction (parameters + gradients + optimizer state sharded)")

dist.destroy_process_group()
EOF
```

## Exercises

### Exercise 1: Run the comparison

With 2 GPUs:
```bash
torchrun --nproc_per_node=2 fsdp_bench.py
```

With CPU only:
```bash
torchrun --nproc_per_node=2 fsdp_bench.py --device cpu
```

Expected output on 2× A100 80GB:
```
GPT-2 scale transformer: 124.4M parameters
Device: cuda  |  World size: 2  |  Batch: 8  |  Seq: 512
Strategy                        Peak mem/rank    Step time
------------------------------------------------------------
  DDP (ZeRO Stage 0)              3842.1 MB     312.4 ms
  FSDP SHARD_GRAD_OP (Stage 2)    2218.3 MB     341.7 ms
  FSDP FULL_SHARD (Stage 3)       1811.4 MB     389.2 ms

Memory reduction (relative to DDP):
  SHARD_GRAD_OP vs DDP: 1.73× reduction  (42% saved)
  FULL_SHARD vs DDP:    2.12× reduction  (53% saved)
```

**What to observe**:
- DDP keeps a full parameter replica + optimizer state on every rank
- SHARD_GRAD_OP reduces memory by sharding gradients and optimizer state
- FULL_SHARD reduces memory further by also sharding parameters (requires AllGather before each forward unit)
- Step time increases slightly with higher sharding due to AllGather communication overhead

### Exercise 2: Inspect memory composition

```python
python3 - << 'EOF'
# Manual memory accounting for GPT-2 scale with Adam optimizer in BF16
num_params = 124e6  # GPT-2 medium approx

print("Memory per component (BF16 training with FP32 optimizer state):")
print()

bf16_params     = num_params * 2       # 2 bytes per BF16 param
fp32_master     = num_params * 4       # 4 bytes master copy
adam_momentum   = num_params * 4       # 4 bytes first moment
adam_variance   = num_params * 4       # 4 bytes second moment
gradients       = num_params * 2       # 2 bytes BF16 gradients (or 4 bytes if accumulated in FP32)

total = bf16_params + fp32_master + adam_momentum + adam_variance + gradients

print(f"  BF16 parameters:       {bf16_params/1e9:.3f} GB")
print(f"  FP32 master weights:   {fp32_master/1e9:.3f} GB")
print(f"  Adam momentum (FP32):  {adam_momentum/1e9:.3f} GB")
print(f"  Adam variance (FP32):  {adam_variance/1e9:.3f} GB")
print(f"  BF16 gradients:        {gradients/1e9:.3f} GB")
print(f"  Total (per rank DDP):  {total/1e9:.3f} GB")
print()
print(f"ZeRO Stage 2 (shard grad + optimizer, 2 ranks):")
sharded_optimizer = (fp32_master + adam_momentum + adam_variance) / 2
sharded_grad = gradients / 2
stage2 = bf16_params + sharded_optimizer + sharded_grad
print(f"  Per rank:              {stage2/1e9:.3f} GB  ({stage2/total:.0%} of DDP)")
print()
print(f"ZeRO Stage 3 (shard all, 2 ranks):")
stage3 = (bf16_params + fp32_master + adam_momentum + adam_variance + gradients) / 2
print(f"  Per rank:              {stage3/1e9:.3f} GB  ({stage3/total:.0%} of DDP)")
print()
print("Note: actual memory includes activations, which scale with batch × seq_len,")
print("and are not sharded by ZeRO (activation checkpointing handles those separately).")
EOF
```

### Exercise 3: Observe AllGather overhead with FSDP profiling

Add PyTorch Profiler to measure FSDP communication:

```bash
cat > fsdp_profile.py << 'EOF'
import os, torch, torch.nn as nn, torch.distributed as dist
from torch.distributed.fsdp import FullyShardedDataParallel as FSDP, ShardingStrategy
from torch.distributed.fsdp.wrap import transformer_auto_wrap_policy
import functools

# Minimal single-rank profiling to observe FSDP AllGather calls
# For 2-rank, run with torchrun as before but only rank 0 writes the trace
os.environ.setdefault("MASTER_ADDR", "localhost")
os.environ.setdefault("MASTER_PORT", "12355")
os.environ.setdefault("RANK", "0")
os.environ.setdefault("WORLD_SIZE", "1")
dist.init_process_group("gloo")

class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.fc = nn.Linear(768, 768)
    def forward(self, x): return self.fc(x)

class SmallModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.blocks = nn.ModuleList([Block() for _ in range(4)])
    def forward(self, x):
        for b in self.blocks: x = b(x)
        return x

wrap_policy = functools.partial(transformer_auto_wrap_policy, transformer_layer_cls={Block})
model = FSDP(SmallModel(), sharding_strategy=ShardingStrategy.FULL_SHARD,
             auto_wrap_policy=wrap_policy)

x = torch.randn(8, 16, 768)
with torch.profiler.profile(
    activities=[torch.profiler.ProfilerActivity.CPU],
    record_shapes=True,
    profile_memory=True,
) as prof:
    for _ in range(5):
        loss = model(x).mean()
        loss.backward()

print(prof.key_averages().table(sort_by="cpu_time_total", row_limit=15))
dist.destroy_process_group()
EOF
python3 fsdp_profile.py 2>/dev/null | head -30
```

Look for `_allgather_base` and `reduce_scatter_tensor` in the profiler output — these are the FSDP communication primitives.

### Exercise 4: Verify auto_wrap_policy granularity

The FSDP wrap policy determines the "unit" of sharding. Wrapping at the wrong granularity changes both communication frequency and memory behavior:

```python
python3 - << 'EOF'
import torch, torch.nn as nn, torch.distributed as dist
import os, functools
from torch.distributed.fsdp import FullyShardedDataParallel as FSDP, ShardingStrategy
from torch.distributed.fsdp.wrap import size_based_auto_wrap_policy, transformer_auto_wrap_policy

os.environ.setdefault("MASTER_ADDR", "localhost")
os.environ.setdefault("MASTER_PORT", "12356")
os.environ.setdefault("RANK", "0")
os.environ.setdefault("WORLD_SIZE", "1")
dist.init_process_group("gloo")

class Block(nn.Module):
    def __init__(self, d=768):
        super().__init__()
        self.fc1 = nn.Linear(d, d*4)
        self.fc2 = nn.Linear(d*4, d)
    def forward(self, x): return self.fc2(torch.relu(self.fc1(x)))

class Model(nn.Module):
    def __init__(self):
        super().__init__()
        self.layers = nn.ModuleList([Block() for _ in range(6)])
    def forward(self, x):
        for l in self.layers: x = l(x)
        return x

# Count FSDP modules created by each policy
for policy_name, policy in [
    ("per-block wrap (correct)", functools.partial(transformer_auto_wrap_policy, transformer_layer_cls={Block})),
    ("no auto-wrap (whole model)", None),
]:
    model = FSDP(Model(), sharding_strategy=ShardingStrategy.FULL_SHARD,
                 auto_wrap_policy=policy)
    num_fsdp_modules = sum(1 for m in model.modules() if isinstance(m, FSDP))
    print(f"  {policy_name:35s}  FSDP modules: {num_fsdp_modules}")

# Expected:
#   per-block wrap (correct)        FSDP modules: 7  (6 blocks + root)
#   no auto-wrap (whole model)      FSDP modules: 1  (only root — poor granularity)

dist.destroy_process_group()
EOF
```

With 1 FSDP module (whole model), FSDP must AllGather ALL parameters before every forward step — worse peak memory behavior and no overlap opportunity.

## Validation

```bash
torchrun --nproc_per_node=2 - << 'EOF'
import torch, torch.distributed as dist
from torch.distributed.fsdp import FullyShardedDataParallel as FSDP, ShardingStrategy

dist.init_process_group("nccl" if torch.cuda.is_available() else "gloo")
rank = dist.get_rank()
device = f"cuda:{rank}" if torch.cuda.is_available() else "cpu"

# Simple validation: FULL_SHARD should use less memory than DDP
import torch.nn as nn
from torch.nn.parallel import DistributedDataParallel as DDP
import functools
from torch.distributed.fsdp.wrap import size_based_auto_wrap_policy

model_ddp = nn.Sequential(*[nn.Linear(1024, 1024) for _ in range(10)]).to(device)
model_ddp = DDP(model_ddp)
x = torch.randn(32, 1024, device=device)
model_ddp(x).mean().backward()
if torch.cuda.is_available():
    torch.cuda.synchronize()
    ddp_mem = torch.cuda.max_memory_allocated(device)
    torch.cuda.reset_peak_memory_stats(device)
del model_ddp

model_fsdp = nn.Sequential(*[nn.Linear(1024, 1024) for _ in range(10)]).to(device)
model_fsdp = FSDP(model_fsdp, sharding_strategy=ShardingStrategy.FULL_SHARD,
                  auto_wrap_policy=functools.partial(size_based_auto_wrap_policy, min_num_params=1000))
model_fsdp(x).mean().backward()
if torch.cuda.is_available():
    torch.cuda.synchronize()
    fsdp_mem = torch.cuda.max_memory_allocated(device)

if rank == 0 and torch.cuda.is_available():
    ratio = ddp_mem / fsdp_mem
    print(f"DDP mem: {ddp_mem/1e6:.1f} MB  FSDP mem: {fsdp_mem/1e6:.1f} MB  ratio: {ratio:.2f}x")
    assert ratio > 1.2, f"FSDP FULL_SHARD should use <83% of DDP memory, got {1/ratio:.0%}"
    print("PASS: FSDP FULL_SHARD uses less memory than DDP")

dist.destroy_process_group()
EOF
```

## Teardown

```bash
cd ~
rm -rf ~/labs/ddp-fsdp
```

## Discussion

**What you should have observed**:

1. **DDP uses the most memory per rank** because every rank holds a complete copy of parameters, gradients, and optimizer state. For a 100M parameter model with Adam: ~1.4 GB of optimizer state alone, replicated on every GPU.

2. **SHARD_GRAD_OP (Stage 2) reduces gradient and optimizer state memory** by up to 1/world_size. With 2 ranks, you see ~30–45% memory reduction vs DDP. Step time increases modestly — ReduceScatter replaces AllReduce, same communication volume but different pattern.

3. **FULL_SHARD (Stage 3) reduces all state** by ~1/world_size, but requires AllGather before each compute unit's forward pass. This is the communication cost visible as higher step time. The memory savings are the largest, enabling training of models that would OOM with DDP.

4. **Auto-wrap policy granularity matters**: wrapping at one layer per FSDP unit gives the best overlap of AllGather with compute. Wrapping the entire model as one unit forces a full AllGather upfront, eliminating the overlap opportunity.

**Production implication**: for a 70B parameter model requiring ~980 GB for full state, on 64× H100 (80 GB each = 5120 GB total), FULL_SHARD is the only viable strategy. Per-rank state ≈ 980/64 ≈ 15 GB, leaving ample HBM headroom for activations. Without sharding, the model doesn't fit at all.
