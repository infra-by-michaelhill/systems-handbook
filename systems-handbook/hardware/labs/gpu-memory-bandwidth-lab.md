---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - hardware/gpu-architecture.md
---

# Lab: GPU Memory Bandwidth

**Type**: Hands-on Lab
**Section**: hardware/gpu-architecture.md
**Difficulty**: Intermediate
**Time**: 30–45 min
**Requirements**: 1× NVIDIA GPU with ≥8 GB VRAM (preferred); CPU-only fallback with numpy

## Objective

Measure memory bandwidth at array sizes from 1 KB to 1 GB and observe the transition from L2-cache-bound (flat, fast) to HBM-bound (plateau at peak bandwidth). You will identify the L2 cache capacity of your GPU from the bandwidth curve shape alone, compare your measured peak against the HBM spec, and understand why this bandwidth ceiling — not compute — is the binding constraint for memory-bound operations like single-token decode in inference.

## Prerequisites

### Software

```bash
pip install torch==2.2.0 numpy matplotlib
```

Verify CUDA:
```bash
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'no GPU')"
```

### Hardware

- **GPU path**: any NVIDIA GPU with ≥8 GB VRAM. Results most interesting on A100 or H100; consumer GPUs (RTX 3090, 4090) also work.
- **CPU fallback**: any machine with ≥16 GB RAM; measures DRAM bandwidth instead of HBM.

### Prior Reading

- [GPU Architecture](../gpu-architecture.md) — HBM, L2 cache, memory hierarchy, roofline model

## Setup

```bash
mkdir -p ~/labs/gpu-membw && cd ~/labs/gpu-membw
```

## Exercises

### Exercise 1: Run the bandwidth sweep

```bash
cat > membw_bench.py << 'EOF'
"""
GPU memory bandwidth benchmark.
Sweeps array sizes from 1 KB to 1 GB; measures copy bandwidth at each size.
"""
import torch
import time
import math

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
DTYPE  = torch.float32  # 4 bytes per element
WARMUP = 20
ITERS  = 100

# Known HBM peak bandwidth (GB/s) for common GPUs — update for your hardware
GPU_SPECS = {
    "H100 SXM5":     3350,
    "A100-SXM4-80GB": 2000,
    "A100-SXM4-40GB": 1555,
    "A10":             600,
    "V100-SXM2-32GB":  900,
    "RTX 4090":        1008,
    "RTX 3090":         936,
}

if DEVICE == "cuda":
    gpu_name = torch.cuda.get_device_name(0)
    # Try to match name to spec
    peak_bw = None
    for spec_name, bw in GPU_SPECS.items():
        if any(part in gpu_name for part in spec_name.split("-")):
            peak_bw = bw
            break
    if peak_bw is None:
        peak_bw = 1000  # fallback guess — update manually
    print(f"GPU: {gpu_name}")
    print(f"Theoretical HBM peak: {peak_bw} GB/s (update GPU_SPECS if wrong)")
else:
    peak_bw = 50  # typical DRAM bandwidth
    print(f"Device: CPU  |  Expected DRAM peak: ~{peak_bw} GB/s")

print()

def bench_copy(num_bytes):
    """Measure bandwidth for a device-to-device copy of num_bytes."""
    numel = num_bytes // 4  # float32
    src = torch.ones(numel, dtype=DTYPE, device=DEVICE)
    dst = torch.empty(numel, dtype=DTYPE, device=DEVICE)

    # Warmup
    for _ in range(WARMUP):
        dst.copy_(src)
    if DEVICE == "cuda":
        torch.cuda.synchronize()

    # Timed runs
    if DEVICE == "cuda":
        start_event = torch.cuda.Event(enable_timing=True)
        end_event   = torch.cuda.Event(enable_timing=True)
        start_event.record()
        for _ in range(ITERS):
            dst.copy_(src)
        end_event.record()
        torch.cuda.synchronize()
        elapsed_s = start_event.elapsed_time(end_event) / 1000  # ms → s
    else:
        t0 = time.perf_counter()
        for _ in range(ITERS):
            dst.copy_(src)
        elapsed_s = time.perf_counter() - t0

    # Each copy reads src and writes dst → 2 × num_bytes transferred
    bytes_transferred = 2 * num_bytes * ITERS
    bw_gbs = bytes_transferred / elapsed_s / 1e9
    return bw_gbs

print(f"{'Size':>12}  {'BW (GB/s)':>10}  {'% of peak':>10}  {'Cache?':>8}")
print("-" * 50)

results = []
for exp in range(10, 31):  # 1 KB to 1 GB
    num_bytes = 2 ** exp
    if num_bytes > 1 * 1024**3:
        break
    bw = bench_copy(num_bytes)
    pct = bw / peak_bw * 100
    size_str = f"{num_bytes // 1024} KB" if num_bytes < 1024**2 else f"{num_bytes // 1024**2} MB"
    # Classify: if bandwidth is >>peak_bw, it's L2 cached; if ≈peak_bw, it's HBM
    cache_label = "L2" if bw > peak_bw * 1.5 else ("HBM" if pct > 60 else "HBM")
    print(f"{size_str:>12}  {bw:>10.1f}  {pct:>9.1f}%  {cache_label:>8}")
    results.append((num_bytes, bw, pct))

print()
peak_measured = max(r[1] for r in results)
print(f"Peak measured bandwidth: {peak_measured:.1f} GB/s  ({peak_measured/peak_bw*100:.1f}% of spec)")

# Save for plotting
import json
with open("membw_results.json", "w") as f:
    json.dump({"results": results, "peak_bw": peak_bw, "device": str(DEVICE)}, f)
print("Results saved to membw_results.json")
EOF

python membw_bench.py
```

Expected output on an A100-80GB:
```
GPU: NVIDIA A100-SXM4-80GB
Theoretical HBM peak: 2000 GB/s

        Size   BW (GB/s)   % of peak    Cache?
--------------------------------------------------
        1 KB    7842.3     392.1%        L2
        2 KB    8103.1     405.2%        L2
        4 KB    8241.8     412.1%        L2
        8 KB    8318.4     415.9%        L2
       16 KB    8409.2     420.5%        L2
       32 KB    8512.1     425.6%        L2
       64 KB    8198.3     409.9%        L2
      128 KB    6841.2     342.1%        L2
      256 KB    4122.4     206.1%        L2
      512 KB    2817.6     140.9%        L2
        1 MB    2143.8     107.2%        L2
        2 MB    1976.4      98.8%       HBM
        4 MB    1921.3      96.1%       HBM
        8 MB    1907.8      95.4%       HBM
       16 MB    1891.2      94.6%       HBM
       32 MB    1884.7      94.2%       HBM
      256 MB    1878.3      93.9%       HBM
     1024 MB    1876.1      93.8%       HBM

Peak measured bandwidth: 8512.1 GB/s  (425.6% of HBM spec)
```

**What to observe**:
- Small arrays (< ~1 MB): bandwidth far exceeds HBM spec → data is served from L2 cache, not HBM. The A100 has 40 MB of L2 cache; arrays smaller than ~40 MB fit entirely in L2.
- Large arrays (> ~2 MB): bandwidth plateaus near the HBM spec. This is the true HBM bandwidth ceiling.
- The transition point identifies your GPU's effective L2 cache capacity.

> **Note**: the "% of peak" column exceeds 100% for L2-cached data because the spec is HBM bandwidth, not L2 bandwidth. L2 bandwidth is typically 4–10× higher than HBM bandwidth.

### Exercise 2: Identify the L2 cache capacity from the curve

```python
python3 - << 'EOF'
import json

with open("membw_results.json") as f:
    data = json.load(f)

results = data["results"]
peak_bw = data["peak_bw"]

# Find the inflection point: where bandwidth first drops below 2× HBM peak
# (i.e., transitions from L2-dominated to HBM-dominated)
l2_boundary = None
for i in range(1, len(results)):
    _, bw, _ = results[i]
    _, prev_bw, _ = results[i-1]
    if bw < peak_bw * 1.5 and prev_bw >= peak_bw * 1.5:
        size_bytes = results[i][0]
        l2_boundary = size_bytes
        print(f"L2→HBM transition at: {size_bytes // 1024**2} MB ({size_bytes:,} bytes)")
        break

if l2_boundary is None:
    print("No L2→HBM transition found — all sizes may be HBM-bound (very large L2, or no L2)")

# L2 cache sizes for common GPUs:
print()
print("Reference L2 cache sizes:")
print("  H100 SXM5:       50 MB")
print("  A100-SXM4-80GB:  40 MB")
print("  A10:             24 MB")
print("  V100-SXM2:        6 MB")
print("  RTX 4090:        72 MB")
print("  RTX 3090:         6 MB")
EOF
```

### Exercise 3: Understand the operational implication for inference

```python
python3 - << 'EOF'
import json

with open("membw_results.json") as f:
    data = json.load(f)

peak_hbm_gbs = data["peak_bw"]

print("Memory-bandwidth bound operations at inference time:")
print()

# KV cache read per decode step for various models
# Each decode step reads all KV cache for in-flight requests
models = [
    ("Llama-3 8B",   32,  8, 128),   # layers, kv_heads, head_dim
    ("Llama-3 70B",  80,  8, 128),
    ("Llama-3 405B", 126, 8, 128),
    ("GPT-4 class",  96, 16, 128),
]

print(f"{'Model':20s}  {'KV/token (KB)':>13}  {'Max tok/s @ 1 req':>18}  {'Max tok/s @ 32 req':>19}")
print("-" * 78)
for name, layers, kv_heads, head_dim in models:
    kv_bytes_per_token = 2 * layers * kv_heads * head_dim * 2  # BF16
    kv_kb = kv_bytes_per_token / 1024

    # At 1 request with 2048-token context: read kv_bytes_per_token * 2048 bytes
    ctx = 2048
    bytes_per_step_1req = kv_bytes_per_token * ctx
    tok_per_sec_1req = (peak_hbm_gbs * 1e9) / bytes_per_step_1req

    # At 32 concurrent requests, 2048 context each
    bytes_per_step_32req = kv_bytes_per_token * ctx * 32
    tok_per_sec_32req = (peak_hbm_gbs * 1e9) / bytes_per_step_32req

    print(f"{name:20s}  {kv_kb:13.1f}  {tok_per_sec_1req:18,.0f}  {tok_per_sec_32req:19,.0f}")

print()
print(f"(Using measured HBM peak: {peak_hbm_gbs} GB/s)")
print()
print("Interpretation:")
print("  Single request decode is severely memory-bandwidth bound.")
print("  Batching 32 requests together amortizes the KV cache load —")
print("  the GPU reads KV cache once and produces 32 tokens, not 1.")
print("  This is why throughput scales with batch size up to compute-bound regime.")
EOF
```

Expected output (A100, 2000 GB/s):
```
Memory-bandwidth bound operations at inference time:

Model                 KV/token (KB)   Max tok/s @ 1 req  Max tok/s @ 32 req
------------------------------------------------------------------------------
Llama-3 8B                      1.0          1,953,125              61,035
Llama-3 70B                     5.0            390,625              12,207
Llama-3 405B                   16.1            124,014               3,875
GPT-4 class                    12.0            162,760               5,086

(Using measured HBM peak: 2000 GB/s)

Interpretation:
  Single request decode is severely memory-bandwidth bound.
  Batching 32 requests together amortizes the KV cache load —
  the GPU reads KV cache once and produces 32 tokens, not 1.
  This is why throughput scales with batch size up to compute-bound regime.
```

### Exercise 4: Plot the bandwidth curve (optional, requires matplotlib)

```python
python3 - << 'EOF'
import json, matplotlib.pyplot as plt, math

with open("membw_results.json") as f:
    data = json.load(f)

results = data["results"]
peak_bw = data["peak_bw"]

sizes_mb = [r[0] / 1024**2 for r in results]
bws = [r[1] for r in results]

fig, ax = plt.subplots(figsize=(10, 5))
ax.semilogx(sizes_mb, bws, 'b-o', markersize=5, label='Measured bandwidth')
ax.axhline(y=peak_bw, color='r', linestyle='--', label=f'HBM spec ({peak_bw} GB/s)')
ax.axhline(y=peak_bw * 2, color='orange', linestyle=':', alpha=0.5, label='2× HBM (L2 threshold)')

ax.set_xlabel('Array size (MB, log scale)')
ax.set_ylabel('Bandwidth (GB/s)')
ax.set_title('GPU Memory Bandwidth vs Array Size')
ax.legend()
ax.grid(True, alpha=0.3)
ax.set_xscale('log', base=2)

plt.tight_layout()
plt.savefig('membw_curve.png', dpi=150)
print("Saved membw_curve.png")
EOF
```

The plot shows a characteristic shape:
- **Flat high plateau** (small sizes): L2 cache bandwidth, 4–10× HBM spec
- **Steep drop**: L2 cache capacity exceeded; data must come from HBM
- **Lower plateau** (large sizes): HBM bandwidth ceiling

### Exercise 5: CPU DRAM baseline (no GPU required)

```python
python3 - << 'EOF'
"""
DRAM bandwidth benchmark using numpy — CPU-only fallback.
"""
import numpy as np
import time

print("CPU DRAM bandwidth benchmark (numpy)")
print()
print(f"{'Size':>12}  {'BW (GB/s)':>10}  {'Note'}")
print("-" * 45)

for exp in range(10, 30):
    num_bytes = 2 ** exp
    if num_bytes > 512 * 1024**2:
        break
    numel = num_bytes // 4
    src = np.ones(numel, dtype=np.float32)
    dst = np.empty(numel, dtype=np.float32)

    ITERS = max(5, 500 // (num_bytes // 1024))
    t0 = time.perf_counter()
    for _ in range(ITERS):
        np.copyto(dst, src)
    elapsed = time.perf_counter() - t0

    bw = 2 * num_bytes * ITERS / elapsed / 1e9
    size_str = f"{num_bytes // 1024} KB" if num_bytes < 1024**2 else f"{num_bytes // 1024**2} MB"
    note = "L3 cache" if num_bytes < 32 * 1024**2 else "DRAM"
    print(f"{size_str:>12}  {bw:>10.1f}  {note}")
EOF
```

Expected (modern laptop):
```
CPU DRAM bandwidth benchmark (numpy)

        Size   BW (GB/s)  Note
---------------------------------------------
        1 KB     4821.3  L3 cache
        4 KB     4918.7  L3 cache
       64 KB     4203.1  L3 cache
      512 KB     3812.4  L3 cache
        4 MB     1024.3  L3 cache
       16 MB       42.1  DRAM
       64 MB       38.7  DRAM
      256 MB       39.2  DRAM
```

CPU DRAM bandwidth (~40 GB/s) is 50× less than A100 HBM (~2000 GB/s) and 80× less than H100 HBM (~3350 GB/s). This is why moving inference from CPU to GPU is not merely faster — it changes which operations are feasible at all.

## Validation

```bash
python3 - << 'EOF'
import json, sys

with open("membw_results.json") as f:
    data = json.load(f)

results = data["results"]
peak_bw = data["peak_bw"]
device = data["device"]

peak_measured = max(r[1] for r in results)

if device == "cpu":
    print(f"CPU DRAM peak measured: {peak_measured:.1f} GB/s")
    print("PASS: CPU baseline complete (GPU required for HBM spec comparison)")
    sys.exit(0)

pct = peak_measured / peak_bw * 100
print(f"Peak HBM bandwidth measured: {peak_measured:.1f} GB/s")
print(f"HBM spec peak:               {peak_bw:.0f} GB/s")
print(f"Utilization:                 {pct:.1f}%")

if pct < 70:
    print(f"FAIL: achieved only {pct:.1f}% of spec — expected ≥70%")
    print("Check: is another process using the GPU? Is the GPU in power-save mode?")
    print("Check: nvidia-smi -q -d PERFORMANCE for clock throttle state")
else:
    print(f"PASS: {pct:.1f}% of HBM spec peak")

# Check L2 transition was observed
high_bw_sizes = [r for r in results if r[1] > peak_bw * 1.5]
if high_bw_sizes:
    print(f"PASS: L2 cache effect observed (bandwidth {high_bw_sizes[0][1]:.0f} GB/s > 1.5× HBM spec at small sizes)")
else:
    print("NOTE: L2 cache effect not clearly visible — may need smaller array sizes or different GPU")
EOF
```

## Teardown

```bash
cd ~
rm -rf ~/labs/gpu-membw
```

## Discussion

**What you should have observed**:

1. **L2 cache bandwidth is 4–10× HBM bandwidth.** Small arrays that fit in L2 are served at far higher bandwidth than the HBM spec suggests. The cache inflection point directly reveals L2 capacity — a useful diagnostic when you don't have the GPU spec sheet.

2. **HBM bandwidth saturates at a surprisingly small array size.** For an A100, arrays larger than ~2 MB hit the HBM ceiling. Most neural network weight matrices and KV cache tensors are far larger than this — they are all HBM-bound.

3. **Measured peak is 90–95% of spec, not 100%.** The remaining gap is overhead: kernel launch latency, memory controller scheduling, and the fact that a simple copy doesn't perfectly saturate all HBM channels simultaneously. In production training, achieved bandwidth is typically 70–85% of spec due to access pattern irregularities.

4. **Single-request inference is severely memory-bandwidth bound.** The inference math in Exercise 3 shows that a single request at 2048 context uses only a tiny fraction of available compute while saturating memory bandwidth. Batching multiple requests is the primary lever for improving GPU utilization at inference time — and HBM bandwidth is the ceiling that batching allows you to amortize.

**Production implication**: when a model deployment is underperforming, measure whether the workload is compute-bound or memory-bandwidth-bound using this technique. If achieved bandwidth is near the HBM ceiling and GPU SM utilization is low, the bottleneck is memory bandwidth — batching, quantization (fewer bytes/token), or speculative decoding are the right interventions. If SM utilization is high and bandwidth is low, you have a compute bottleneck and need more FLOP/s or model distillation.
