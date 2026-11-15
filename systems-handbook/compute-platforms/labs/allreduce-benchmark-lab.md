---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/collective-communication.md
---

# Lab: AllReduce Bandwidth Benchmark

**Type**: Hands-on Lab
**Section**: compute-platforms/collective-communication.md
**Difficulty**: Intermediate
**Time**: 45–75 min
**Requirements**: 2+ GPUs with NVLink or InfiniBand (preferred); CPU fallback with PyTorch gloo backend

## Objective

Benchmark NCCL AllReduce across 2–8 GPUs at message sizes from 1 MB to 1 GB. You will measure bus bandwidth at each size, observe the transition from latency-dominated (small messages) to bandwidth-dominated (large messages), compare ring vs tree algorithm behavior, and interpret results against theoretical hardware peak. This calibrates your intuition for how long gradient AllReduces take at training scale.

## Prerequisites

### Software

**GPU path** — build nccl-tests from source:
```bash
# Requires CUDA toolkit and NCCL installed
sudo apt-get install -y build-essential
git clone https://github.com/NVIDIA/nccl-tests.git
cd nccl-tests
make -j $(nproc) CUDA_HOME=/usr/local/cuda NCCL_HOME=/usr  # adjust paths if needed
```

Verify the build:
```bash
./build/all_reduce_perf --help | head -5
```

**CPU fallback** — PyTorch with gloo (no build required):
```bash
pip install torch==2.2.0
```

### Hardware

- **GPU path**: 2+ NVIDIA GPUs in the same machine (NVLink preferred) or across 2 nodes (InfiniBand preferred)
- **CPU fallback**: any multi-core machine; will show gloo latency/bandwidth patterns instead of NCCL/NVLink numbers

### Prior Reading

- [Collective Communication](../collective-communication.md) — ring AllReduce algorithm, bus bandwidth definition, topology-aware routing

## Setup

```bash
mkdir -p ~/labs/allreduce-bench && cd ~/labs/allreduce-bench
```

Check available GPU topology:
```bash
nvidia-smi topo -m
```

Expected output on a DGX A100 (8 GPUs, NVSwitch):
```
	GPU0	GPU1	GPU2	GPU3	GPU4	GPU5	GPU6	GPU7
GPU0	 X 	NV12	NV12	NV12	NV12	NV12	NV12	NV12
GPU1	NV12	 X 	NV12	NV12	NV12	NV12	NV12	NV12
...
```
`NV12` = 12 NVLink lanes = NVLink 3.0 at 600 GB/s aggregate bidirectional.

On a 2-GPU machine with PCIe (no NVLink):
```
	GPU0	GPU1
GPU0	 X 	PIX
GPU1	PIX	 X
```
`PIX` = same PCIe root complex; peak bandwidth ≈ 32 GB/s (PCIe 4.0 x16).

## Exercises

### Exercise 1: Run the AllReduce sweep (GPU path)

```bash
cd ~/labs/allreduce-bench

# Sweep message sizes 1MB to 1GB, 2 GPUs
./nccl-tests/build/all_reduce_perf \
    -b 1M -e 1G -f 2 \
    -g 2 \
    -n 50 \
    -w 10 \
    -c 1

echo "---"

# 4 GPUs (if available)
./nccl-tests/build/all_reduce_perf \
    -b 1M -e 1G -f 2 \
    -g 4 \
    -n 50 \
    -w 10 \
    -c 1

echo "---"

# 8 GPUs (if available)
./nccl-tests/build/all_reduce_perf \
    -b 1M -e 1G -f 2 \
    -g 8 \
    -n 50 \
    -w 10 \
    -c 1
```

Flags:
- `-b 1M -e 1G -f 2`: message sizes from 1 MB to 1 GB, doubling each step
- `-g N`: number of GPUs
- `-n 50`: 50 iterations per size
- `-w 10`: 10 warmup iterations
- `-c 1`: check correctness

Expected output on 2× A100 (NVLink):
```
#                                                              out-of-place                       in-place
#       size         count      type   redop    root    time   algbw   busbw #wrong     time   algbw   busbw #wrong
#        (B)    (elements)                               (us)  (GB/s)  (GB/s)            (us)  (GB/s)  (GB/s)
     1048576        262144     float     sum      -1    102.8    10.2    10.2      0    101.9    10.3    10.3      0
     2097152        524288     float     sum      -1    115.4    18.2    18.2      0    114.8    18.3    18.3      0
     4194304       1048576     float     sum      -1    138.2    30.3    30.3      0    137.6    30.5    30.5      0
    16777216       4194304     float     sum      -1    274.7    61.1    61.1      0    272.3    61.6    61.6      0
    67108864      16777216     float     sum      -1    802.4    83.6    83.6      0    800.1    83.9    83.9      0
   268435456      67108864     float     sum      -1   2981.3    90.0    90.0      0   2979.8    90.1    90.1      0
  1073741824     268435456     float     sum      -1  11721.1    91.6    91.6      0  11718.2    91.6    91.6      0
```

**Reading the output**:
- `size (B)`: message size in bytes
- `time (us)`: latency in microseconds
- `algbw (GB/s)`: algorithm bandwidth = `size / time`
- `busbw (GB/s)`: bus bandwidth = `algbw × 2(N-1)/N` (for ring AllReduce with N ranks)
- `#wrong`: correctness check; must be 0

**What to observe**:
- Small messages (1–4 MB): latency-dominated, low bandwidth
- Large messages (256 MB+): bandwidth saturates; busbw approaches theoretical peak
- Bus bandwidth ≈ algorithm bandwidth at N=2 (2×(2-1)/2 = 1.0 factor)
- At N=8: bus bandwidth = algbw × 2×7/8 = algbw × 1.75

### Exercise 2: Interpret bus bandwidth vs actual bandwidth

```python
python3 - << 'EOF'
# Explain the busbw vs algbw relationship for ring AllReduce

def ring_busbw_factor(n_ranks):
    """Bus bandwidth multiplier for ring AllReduce with n_ranks."""
    return 2 * (n_ranks - 1) / n_ranks

print("Ring AllReduce: bus bandwidth = algbw × factor")
print(f"{'N ranks':>8}  {'busbw factor':>13}  {'Interpretation'}")
print("-" * 60)
for n in [2, 4, 8, 16, 32, 64, 128, 256]:
    factor = ring_busbw_factor(n)
    print(f"{n:>8}  {factor:>13.4f}  algbw × {factor:.4f}")

print()
print("Key insight: bus bandwidth normalizes for algorithm overhead.")
print("It represents 'how efficiently are we using each link'.")
print("Compare busbw against the theoretical link bandwidth:")
print()
print("  A100 NVLink 3.0 (2 GPUs):  ~200 GB/s unidirectional = 100 GB/s effective per direction")
print("  A100 NVLink 3.0 (8 GPUs):  ~600 GB/s aggregate bidirectional")
print("  H100 NVSwitch:              ~900 GB/s aggregate bidirectional")
print("  HDR InfiniBand (1 port):    200 Gbps = 25 GB/s unidirectional")
print("  PCIe 4.0 x16:              ~32 GB/s unidirectional")
print()
print("Achieved busbw / theoretical peak = utilization")
print("Target: > 50% utilization. Well-tuned runs: 70–85%.")
EOF
```

### Exercise 3: Compare ring vs tree algorithm

Force NCCL to use different algorithms and measure the latency difference for small messages:

```bash
# Ring algorithm (default for large messages)
NCCL_ALGO=Ring ./nccl-tests/build/all_reduce_perf \
    -b 1K -e 4M -f 2 \
    -g 8 -n 50 -w 10

echo "--- Tree algorithm ---"

# Tree algorithm (default for small messages)
NCCL_ALGO=Tree ./nccl-tests/build/all_reduce_perf \
    -b 1K -e 4M -f 2 \
    -g 8 -n 50 -w 10
```

Expected comparison (8× A100, small messages):
```
Ring:
     1024           256     float     sum  →  time=  84.2 us   busbw=  0.015 GB/s
     4096          1024     float     sum  →  time=  96.8 us   busbw=  0.057 GB/s
    65536         16384     float     sum  →  time= 145.3 us   busbw=  0.608 GB/s

Tree:
     1024           256     float     sum  →  time=  31.4 us   busbw=  0.040 GB/s
     4096          1024     float     sum  →  time=  38.2 us   busbw=  0.145 GB/s
    65536         16384     float     sum  →  time=  62.7 us   busbw=  1.410 GB/s
```

Tree is 2–3× lower latency for small messages. For gradient tensors < 256 KB, tree algorithm reduces collective overhead.

### Exercise 4: Scale with world size

Measure how bandwidth scales as you add more GPUs:

```bash
for gpus in 2 4 8; do
    echo "=== $gpus GPUs ==="
    ./nccl-tests/build/all_reduce_perf \
        -b 256M -e 1G -f 2 \
        -g $gpus \
        -n 20 -w 5 2>/dev/null | tail -5
    echo
done
```

Expected (A100 NVSwitch, 1 GB message):
```
=== 2 GPUs ===
1073741824  ...  time=12012 us  algbw=89.4 GB/s  busbw=89.4 GB/s

=== 4 GPUs ===
1073741824  ...  time=5841 us   algbw=183.8 GB/s  busbw=275.7 GB/s

=== 8 GPUs ===
1073741824  ...  time=3102 us   algbw=346.1 GB/s  busbw=606.7 GB/s
```

Bus bandwidth increases with more GPUs because more links are used in parallel. Algorithm bandwidth (per-device effective rate) also increases because NVSwitch allows all GPUs to communicate simultaneously rather than in a sequential ring.

### Exercise 5: CPU fallback with PyTorch gloo

If no GPU is available, simulate the benchmark with PyTorch distributed:

```bash
cat > gloo_allreduce_bench.py << 'EOF'
"""
CPU AllReduce bandwidth benchmark using PyTorch distributed + gloo.
Simulates the message-size sweep from nccl-tests.
"""
import os, time, statistics, torch, torch.distributed as dist

os.environ.setdefault("MASTER_ADDR", "localhost")
os.environ.setdefault("MASTER_PORT", "12355")
os.environ.setdefault("RANK", os.environ.get("RANK", "0"))
os.environ.setdefault("WORLD_SIZE", os.environ.get("WORLD_SIZE", "2"))

dist.init_process_group("gloo")
rank = dist.get_rank()
world_size = dist.get_world_size()

WARMUP = 5
ITERS = 20

def bench_allreduce(size_bytes):
    numel = size_bytes // 4  # float32
    t = torch.ones(numel)
    for _ in range(WARMUP):
        dist.all_reduce(t)
    dist.barrier()
    times = []
    for _ in range(ITERS):
        t0 = time.perf_counter()
        dist.all_reduce(t)
        dist.barrier()
        times.append(time.perf_counter() - t0)
    median_s = statistics.median(times)
    algbw = size_bytes / median_s / 1e9
    factor = 2 * (world_size - 1) / world_size
    busbw = algbw * factor
    return median_s * 1e6, algbw, busbw

if rank == 0:
    print(f"gloo CPU AllReduce (world_size={world_size})")
    print(f"{'Size':>12}  {'Time (us)':>10}  {'AlgBW (GB/s)':>13}  {'BusBW (GB/s)':>13}")
    print("-" * 55)

for exp in range(20, 30):  # 1MB to 512MB
    size = 2 ** exp
    us, algbw, busbw = bench_allreduce(size)
    if rank == 0:
        print(f"{size:>12,}  {us:>10.1f}  {algbw:>13.3f}  {busbw:>13.3f}")

dist.destroy_process_group()
EOF

torchrun --nproc_per_node=2 gloo_allreduce_bench.py
```

Expected CPU output (8-core laptop, 2 processes):
```
gloo CPU AllReduce (world_size=2)
        Size   Time (us)  AlgBW (GB/s)  BusBW (GB/s)
-------------------------------------------------------
   1,048,576      412.3         2.545         2.545
   4,194,304     1502.1         2.793         2.793
  16,777,216     5923.4         2.832         2.832
  67,108,864    23714.8         2.829         2.829
 268,435,456    94821.2         2.831         2.831
```

CPU bandwidth is ~2–3 GB/s — memory bandwidth limited by the copy through shared memory. Compare: NVLink at 90–600 GB/s, InfiniBand at 20–50 GB/s.

## Validation

```bash
python3 - << 'EOF'
# Parse nccl-tests output and verify bandwidth targets
import subprocess, re, sys

# Run a quick 4-point sweep
try:
    result = subprocess.run(
        ["./nccl-tests/build/all_reduce_perf",
         "-b", "1M", "-e", "512M", "-f", "4",
         "-g", "2", "-n", "20", "-w", "5"],
        capture_output=True, text=True, timeout=120
    )
    lines = result.stdout.splitlines()
    data_lines = [l for l in lines if re.match(r'\s+\d+', l)]
    if not data_lines:
        print("SKIP: nccl-tests not available, skipping GPU validation")
        sys.exit(0)

    max_busbw = 0
    for line in data_lines:
        parts = line.split()
        if len(parts) >= 7:
            try:
                busbw = float(parts[6])
                max_busbw = max(max_busbw, busbw)
            except ValueError:
                pass

    print(f"Peak bus bandwidth: {max_busbw:.1f} GB/s")
    if max_busbw < 5:
        print("FAIL: bus bandwidth below 5 GB/s — check NCCL configuration or topology")
    elif max_busbw < 50:
        print("WARN: bus bandwidth below 50 GB/s — PCIe-only or limited interconnect")
    else:
        print(f"PASS: bus bandwidth {max_busbw:.1f} GB/s")
except FileNotFoundError:
    print("SKIP: nccl-tests binary not found — run CPU fallback instead")
except subprocess.TimeoutExpired:
    print("FAIL: benchmark timed out")
EOF
```

Pass criteria: peak bus bandwidth > 50% of theoretical interconnect peak for the target hardware.

## Teardown

```bash
cd ~
rm -rf ~/labs/allreduce-bench
```

## Discussion

**What you should have observed**:

1. **Small messages are latency-dominated.** At 1 MB with 8 GPUs and N-1=7 ring steps, each step traverses the NVLink fabric — even at ~1 µs per step, 7 steps adds meaningful latency relative to the message size. Tree AllReduce (log2(8)=3 steps) is 2–3× faster for these sizes.

2. **Large messages saturate the interconnect.** At 256 MB+, the bandwidth per link is fully utilized. Ring AllReduce bus bandwidth approaches the theoretical NVLink or IB peak. This is where gradient AllReduces in production training operate — typical gradient tensors are 10 MB to 10 GB.

3. **Bus bandwidth scales with GPU count on NVSwitch systems.** Unlike a physical ring (where adding GPUs doesn't add bandwidth), NVSwitch provides a full crossbar — each GPU communicates with all others simultaneously. At 8 GPUs you achieve ~7× more bus bandwidth than at 2 GPUs for the same message size.

4. **CPU vs GPU is not just speed.** gloo CPU AllReduce at 3 GB/s is adequate for small models but would make a 70B parameter gradient sync (980 GB) take 327 seconds — training would be completely communication-bound. NVLink at 600 GB/s reduces this to ~1.6 seconds.

**Production implication**: before launching a large training run, run `all_reduce_perf` at the gradient tensor sizes your model produces (typically `num_params × 2 bytes` for BF16 gradients). The measured bus bandwidth directly predicts your gradient synchronization time. If `allreduce_time / step_time > 0.30`, communication is the bottleneck and you should investigate topology, NCCL tuning, or gradient compression.
