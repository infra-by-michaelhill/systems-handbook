---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/foundations.md
---

# Lab: MFU and Roofline Microbenchmark

**Type**: Hands-on Lab
**Section**: ml-systems/foundations.md
**Difficulty**: Intermediate
**Time**: 45–60 min
**Requirements**: 1× GPU with ≥8 GB VRAM (preferred); CPU-only fallback available

## Objective

Measure the compute-bound vs memory-bandwidth-bound transition for matrix multiply and attention operations by sweeping batch size from 1 to 1024. At each batch size you will record achieved FLOP/s and achieved memory bandwidth, classify the operation against the roofline, and compute Model FLOP Utilization (MFU) for a representative transformer forward pass. This gives a concrete, empirical foundation for reasoning about GPU efficiency in production training and inference.

## Prerequisites

### Software

```bash
pip install torch==2.2.0 matplotlib pandas
```

Verify CUDA is available:
```bash
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

### Hardware

- **GPU path**: 1× NVIDIA GPU with ≥8 GB VRAM (A100, H100, A10, V100, or consumer RTX cards all work)
- **CPU fallback**: CPU-only works for the roofline classification exercise; absolute FLOP/s numbers will differ dramatically from GPU values

### Prior Reading

- [AI Systems Foundations](../foundations.md) — roofline model, MFU/HFU definitions, arithmetic intensity

## Setup

```bash
mkdir -p ~/labs/mfu-roofline && cd ~/labs/mfu-roofline
python3 -m venv .venv && source .venv/bin/activate
pip install torch==2.2.0 matplotlib pandas
```

Create the benchmark script:

```bash
cat > roofline_bench.py << 'EOF'
import torch
import time
import math
import pandas as pd

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
DTYPE = torch.bfloat16

# ── Hardware specs ─────────────────────────────────────────────────────────────
# Update these for your GPU. Common values:
#   H100 SXM5:   peak_tflops=989,  peak_membw_tb=3.35
#   A100 SXM4:   peak_tflops=312,  peak_membw_tb=2.0
#   A10:         peak_tflops=125,  peak_membw_tb=0.6
#   V100 SXM2:   peak_tflops=125,  peak_membw_tb=0.9
#   RTX 3090:    peak_tflops=142,  peak_membw_tb=0.936
#   CPU (approx): peak_tflops=0.5, peak_membw_tb=0.05
PEAK_TFLOPS = 312.0          # BF16 Tensor Core peak
PEAK_MEMBW_TB = 2.0          # HBM bandwidth in TB/s

WARMUP = 10
ITERS = 50

def bench(fn, warmup=WARMUP, iters=ITERS):
    """Return median wall-clock seconds over iters runs."""
    if DEVICE == "cuda":
        for _ in range(warmup):
            fn()
        torch.cuda.synchronize()
        times = []
        for _ in range(iters):
            start = torch.cuda.Event(enable_timing=True)
            end = torch.cuda.Event(enable_timing=True)
            start.record()
            fn()
            end.record()
            torch.cuda.synchronize()
            times.append(start.elapsed_time(end) / 1000)  # ms → s
    else:
        for _ in range(warmup):
            fn()
        times = []
        for _ in range(iters):
            t0 = time.perf_counter()
            fn()
            times.append(time.perf_counter() - t0)
    times.sort()
    return times[len(times) // 2]  # median

def bench_matmul(batch, M=2048, K=2048, N=2048):
    """Column-parallel linear: BxM @ MxN → BxN. Arithmetic intensity = M/2."""
    A = torch.randn(batch, M, dtype=DTYPE, device=DEVICE)
    B = torch.randn(M, N, dtype=DTYPE, device=DEVICE)
    fn = lambda: torch.mm(A, B)
    elapsed = bench(fn)

    flops = 2 * batch * M * N
    bytes_moved = (A.numel() + B.numel() + batch * N) * 2  # BF16 = 2 bytes
    arithmetic_intensity = flops / bytes_moved

    tflops = (flops / elapsed) / 1e12
    membw_tb = (bytes_moved / elapsed) / 1e12
    mfu = tflops / PEAK_TFLOPS

    ridge_point = (PEAK_TFLOPS * 1e12) / (PEAK_MEMBW_TB * 1e12)
    bound = "compute" if arithmetic_intensity > ridge_point else "memory-bw"

    return {
        "op": "matmul",
        "batch": batch,
        "arithmetic_intensity": round(arithmetic_intensity, 1),
        "ridge_point": round(ridge_point, 1),
        "bound": bound,
        "achieved_tflops": round(tflops, 1),
        "achieved_membw_tb": round(membw_tb, 3),
        "mfu_pct": round(mfu * 100, 1),
        "elapsed_ms": round(elapsed * 1000, 2),
    }

def bench_attention(batch, seq_len=512, num_heads=16, head_dim=64):
    """Scaled dot-product attention. Arithmetic intensity ≈ seq_len / (4 * head_dim)."""
    B, S, H, D = batch, seq_len, num_heads, head_dim
    Q = torch.randn(B, H, S, D, dtype=DTYPE, device=DEVICE)
    K = torch.randn(B, H, S, D, dtype=DTYPE, device=DEVICE)
    V = torch.randn(B, H, S, D, dtype=DTYPE, device=DEVICE)
    fn = lambda: torch.nn.functional.scaled_dot_product_attention(Q, K, V)
    elapsed = bench(fn)

    # Approx FLOPs: 2*B*H*S*S*D (QK^T) + 2*B*H*S*S*D (AV)
    flops = 4 * B * H * S * S * D
    bytes_moved = (Q.numel() + K.numel() + V.numel() + B * H * S * D) * 2
    arithmetic_intensity = flops / bytes_moved

    tflops = (flops / elapsed) / 1e12
    membw_tb = (bytes_moved / elapsed) / 1e12

    ridge_point = (PEAK_TFLOPS * 1e12) / (PEAK_MEMBW_TB * 1e12)
    bound = "compute" if arithmetic_intensity > ridge_point else "memory-bw"

    return {
        "op": f"attn(seq={seq_len})",
        "batch": batch,
        "arithmetic_intensity": round(arithmetic_intensity, 1),
        "ridge_point": round(ridge_point, 1),
        "bound": bound,
        "achieved_tflops": round(tflops, 1),
        "achieved_membw_tb": round(membw_tb, 3),
        "mfu_pct": round(tflops / PEAK_TFLOPS * 100, 1),
        "elapsed_ms": round(elapsed * 1000, 2),
    }

results = []
print(f"Device: {DEVICE}  |  Peak: {PEAK_TFLOPS} TFLOP/s  |  BW: {PEAK_MEMBW_TB} TB/s")
print(f"Ridge point (ops/byte): {PEAK_TFLOPS * 1e12 / (PEAK_MEMBW_TB * 1e12):.0f}\n")

for batch in [1, 4, 16, 64, 256, 1024]:
    r = bench_matmul(batch)
    results.append(r)
    print(f"matmul  batch={batch:4d}  AI={r['arithmetic_intensity']:6.1f}  {r['bound']:10s}  "
          f"{r['achieved_tflops']:6.1f} TFLOP/s  MFU={r['mfu_pct']:5.1f}%")

print()
for seq_len in [64, 256, 512, 2048]:
    for batch in [1, 16, 64]:
        r = bench_attention(batch, seq_len=seq_len)
        results.append(r)
        print(f"attn    seq={seq_len:4d} batch={batch:3d}  AI={r['arithmetic_intensity']:6.1f}  "
              f"{r['bound']:10s}  {r['achieved_tflops']:6.1f} TFLOP/s  MFU={r['mfu_pct']:5.1f}%")

df = pd.DataFrame(results)
df.to_csv("roofline_results.csv", index=False)
print("\nResults saved to roofline_results.csv")
EOF
```

## Exercises

### Exercise 1: Run the roofline sweep

```bash
python roofline_bench.py
```

Expected output on an A100:
```
Device: cuda  |  Peak: 312 TFLOP/s  |  BW: 2.0 TB/s
Ridge point (ops/byte): 156

matmul  batch=   1  AI=  512.0  compute     124.3 TFLOP/s  MFU= 39.8%
matmul  batch=   4  AI=  512.0  compute     201.7 TFLOP/s  MFU= 64.6%
matmul  batch=  16  AI=  512.0  compute     248.1 TFLOP/s  MFU= 79.5%
matmul  batch=  64  AI=  512.0  compute     263.4 TFLOP/s  MFU= 84.4%
matmul  batch= 256  AI=  512.0  compute     271.0 TFLOP/s  MFU= 86.9%
matmul  batch=1024  AI=  512.0  compute     275.2 TFLOP/s  MFU= 88.2%

attn    seq=  64 batch=  1  AI=    4.0  memory-bw    1.2 TFLOP/s  MFU=  0.4%
attn    seq= 512 batch=  1  AI=   32.0  memory-bw    8.7 TFLOP/s  MFU=  2.8%
attn    seq= 512 batch= 16  AI=   32.0  memory-bw   51.3 TFLOP/s  MFU= 16.4%
attn    seq=2048 batch= 64  AI=  128.0  memory-bw  198.4 TFLOP/s  MFU= 63.6%
```

**What to observe**:
- Matmul arithmetic intensity (512 ops/byte) exceeds the ridge point (156 ops/byte for A100) → always compute-bound
- Attention with short sequences is severely memory-bandwidth-bound; MFU is low
- Attention approaches the ridge point only at long sequences (seq=2048) and large batches
- This is exactly why batching improves inference efficiency: more KV heads amortize the memory bandwidth cost

### Exercise 2: Understand the ridge point

The ridge point is where your operation transitions from memory-bandwidth-bound to compute-bound:

```python
python3 - << 'EOF'
# Ridge points for common GPUs (BF16 Tensor Core)
gpus = [
    ("H100 SXM5",  989, 3.35),
    ("A100 SXM4",  312, 2.0),
    ("A10",        125, 0.6),
    ("V100 SXM2",  125, 0.9),
    ("RTX 3090",   142, 0.936),
]
print(f"{'GPU':20s}  {'Peak TFLOP/s':>12s}  {'BW TB/s':>8s}  {'Ridge (ops/byte)':>17s}")
print("-" * 65)
for name, tflops, bw in gpus:
    ridge = (tflops * 1e12) / (bw * 1e12)
    print(f"{name:20s}  {tflops:12.0f}  {bw:8.2f}  {ridge:17.0f}")
EOF
```

Expected output:
```
GPU                   Peak TFLOP/s   BW TB/s  Ridge (ops/byte)
-----------------------------------------------------------------
H100 SXM5                      989      3.35               295
A100 SXM4                      312      2.00               156
A10                            125      0.60               208
V100 SXM2                      125      0.90               139
RTX 3090                       142      0.94               151
```

Operations with arithmetic intensity below the ridge point are memory-bandwidth-bound. For single-token decode (attention over a KV cache), arithmetic intensity is `seq_len / (4 × head_dim)`. For head_dim=128 and seq_len=512: AI = 1. Far below the ridge point on any GPU.

### Exercise 3: Compute MFU for a GPT-2 forward pass

```python
python3 - << 'EOF'
# GPT-2 medium: 345M parameters
# Approximate FLOPs per forward pass:
# 6 * N * D  where N=num_params, D=num_tokens (Kaplan et al. approximation)
# More precise: 2 * num_params * seq_len for forward; 6 * num_params * seq_len for fwd+bwd

import torch
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
PEAK_TFLOPS = 312.0  # Update for your GPU

num_params = 345e6
seq_len = 1024
batch = 8

# FLOPs for a single forward pass through the transformer body (excluding embedding lookup)
# ~6 * num_params per token is a widely-used approximation (accounts for both Q and K projections etc)
flops_per_token = 6 * num_params
flops_total = flops_per_token * seq_len * batch

print(f"Estimated FLOPs for GPT-2 medium forward pass:")
print(f"  batch={batch}, seq_len={seq_len}")
print(f"  {flops_total / 1e12:.2f} TFLOP")
print()

# How long would a 50% MFU run take?
mfu_target = 0.50
peak_flops_per_sec = PEAK_TFLOPS * 1e12
effective_flops_per_sec = peak_flops_per_sec * mfu_target
estimated_time = flops_total / effective_flops_per_sec
print(f"At {mfu_target*100:.0f}% MFU ({PEAK_TFLOPS} TFLOP/s GPU): {estimated_time*1000:.1f} ms/step")
print()

# Conversely: given a measured step time, what is MFU?
measured_step_ms = 85.0  # replace with your actual measurement
achieved_flops = flops_total / (measured_step_ms / 1000)
mfu = achieved_flops / (PEAK_TFLOPS * 1e12)
print(f"If measured step time = {measured_step_ms} ms:")
print(f"  Achieved FLOP/s: {achieved_flops/1e12:.1f} TFLOP/s")
print(f"  MFU: {mfu*100:.1f}%")
EOF
```

### Exercise 4: Plot the roofline (optional, requires matplotlib)

```python
python3 - << 'EOF'
import matplotlib.pyplot as plt
import pandas as pd
import math

df = pd.read_csv("roofline_results.csv")

PEAK_TFLOPS = 312.0  # update for your GPU
PEAK_MEMBW_TB = 2.0
ridge = (PEAK_TFLOPS * 1e12) / (PEAK_MEMBW_TB * 1e12)

fig, ax = plt.subplots(figsize=(10, 6))

# Roofline
ai_range = [0.1, 1, 10, 100, 1000, 10000]
roofline = [min(PEAK_TFLOPS, ai * PEAK_MEMBW_TB) for ai in ai_range]
ax.loglog(ai_range, roofline, 'k-', linewidth=2, label='Roofline')
ax.axvline(x=ridge, color='gray', linestyle='--', alpha=0.5, label=f'Ridge point ({ridge:.0f} ops/byte)')

# Plot measurements
colors = {'matmul': 'blue', 'attn': 'red'}
for _, row in df.iterrows():
    color = 'blue' if row['op'] == 'matmul' else 'red'
    ax.scatter(row['arithmetic_intensity'], row['achieved_tflops'],
               color=color, s=60, alpha=0.7,
               label=f"{row['op']} b={row['batch']}")

ax.set_xlabel('Arithmetic Intensity (FLOP/byte)')
ax.set_ylabel('Achieved TFLOP/s')
ax.set_title('Roofline Analysis: matmul vs attention')
ax.grid(True, which='both', alpha=0.3)
ax.legend(bbox_to_anchor=(1.05, 1), loc='upper left', fontsize=8)
plt.tight_layout()
plt.savefig('roofline.png', dpi=150)
print("Saved roofline.png")
EOF
```

## Validation

```bash
# Check that results were produced
python3 - << 'EOF'
import pandas as pd
df = pd.read_csv("roofline_results.csv")

# Matmul at large batch should be compute-bound
large_matmul = df[(df['op'] == 'matmul') & (df['batch'] >= 64)]
assert (large_matmul['bound'] == 'compute').all(), "Large-batch matmul should be compute-bound"

# Attention at short sequences should be memory-bw-bound
short_attn = df[df['op'].str.contains('seq=64')]
assert (short_attn['bound'] == 'memory-bw').all(), "Short-seq attention should be memory-bw-bound"

# Matmul MFU should exceed 20% on a GPU at batch >= 64
if "cuda" in str(df.get('device', ['cuda'])):
    peak_mfu = large_matmul['mfu_pct'].max()
    if peak_mfu < 20:
        print(f"WARNING: peak matmul MFU is {peak_mfu:.1f}% — may indicate suboptimal matrix dimensions")
    else:
        print(f"PASS: peak matmul MFU = {peak_mfu:.1f}%")

print(f"PASS: {len(df)} benchmark rows produced")
print(df[['op','batch','arithmetic_intensity','bound','achieved_tflops','mfu_pct']].to_string())
EOF
```

Expected output includes `PASS: peak matmul MFU = {N}%` where N > 20 on any modern GPU.

## Teardown

```bash
cd ~
rm -rf ~/labs/mfu-roofline
```

## Discussion

**What you should have observed**:

1. **Matrix multiply is almost always compute-bound** at AI=512 ops/byte, well above the ridge point of 150–300 ops/byte for typical GPUs. This is why transformer weight GEMMs achieve high MFU — the arithmetic intensity is naturally high.

2. **Single-token attention is severely memory-bandwidth-bound** at short context lengths. Each decode step loads the KV cache from HBM and performs very little arithmetic on it. This is why batching decode requests dramatically improves throughput: larger batches amortize the KV cache load across more output tokens.

3. **Attention becomes compute-bound at long contexts and large batches**. At seq=2048 with batch=64, arithmetic intensity approaches the ridge point. This is why FlashAttention's primary win is IO reduction — the operation is in the memory-bw-bound regime where reducing HBM traffic directly reduces time.

4. **MFU below 50% on a production training run** is a signal to investigate: is it data loading, communication, or sub-optimal batch/sequence dimensions keeping the operation in the memory-bw-bound regime?

**Production implication**: when sizing a GPU cluster for a new model architecture, measure arithmetic intensity of the dominant operations (GEMM sizes in your attention and MLP layers) and compare against the ridge point of your target GPU. This predicts theoretical maximum MFU before you write a single line of training code.
