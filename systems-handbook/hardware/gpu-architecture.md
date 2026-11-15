---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/foundations.md
---

# GPU Architecture

## Key Questions
Questions this page equips you to answer:

1. Model FLOP Utilization (MFU) on H100 is 38%. Is the bottleneck Tensor Core throughput, HBM bandwidth, or communication topology?
2. Why does warp divergence reduce effective throughput, and when is divergence acceptable?
3. How do occupancy, register pressure, and shared-memory usage interact to limit kernel performance?
4. Why can a kernel with high SM utilization still underperform due to memory-system stalls?
5. How do you prove whether multi-GPU AllReduce is limited by NVLink/NVSwitch topology versus NIC/PCIe path?
6. When does GPU Direct Storage improve end-to-end throughput, and what topology constraints must hold?
7. What operational signals indicate register spilling is the root cause of a kernel slowdown?
8. Why can a power limit or thermal throttle collapse training throughput even when utilization appears high?
9. How should you decide between "more precision" and "more throughput" (FP16/BF16/FP8) for a given model stage?
10. Why do small or branch-heavy workloads often run worse on GPUs than on CPUs despite higher peak FLOPS?

## Mental Model
GPU performance is dominated by three constraints:

1. Arithmetic throughput: how much math can be issued to CUDA cores/Tensor Cores.
2. Data movement: how fast data moves between registers, shared memory, L2, HBM, and interconnect.
3. Parallel slack: whether enough warps are ready to hide latency when others stall.

Unlike CPUs, GPUs do not rely on deep out-of-order machinery to hide latency. They hide latency by switching to other ready warps. If there are not enough ready warps, memory and synchronization stalls become directly visible as throughput loss.

## Control Flow / Architecture
High-level execution path for a CUDA workload:

1. Host process launches a kernel (grid of thread blocks) on a stream.
2. Block scheduler maps blocks to Streaming Multiprocessors (SMs).
3. Threads are grouped into warps (32 threads) and issued by warp schedulers.
4. Instructions execute across functional units (FP32, Tensor Cores, SFUs, load/store).
5. Memory operations traverse register -> shared/L1 -> L2 -> HBM (or remote path over NVLink/PCIe).
6. Synchronization and dependency points (`__syncthreads`, barriers, atomics, collectives) gate forward progress.
7. Kernel completes, and host/runtime handles completion, dependency chaining, and next work submission.

## Internal Mechanics
### 1) GPU design philosophy vs CPU
CPU design center:

- optimize latency of single/few threads
- deep pipelines, branch prediction, large caches, out-of-order execution
- fewer, more complex cores

GPU design center:

- optimize throughput across massive parallel work
- many simpler cores, lightweight control, limited branch sophistication
- hide latency by running many warps concurrently

When GPUs win:

- matrix multiply, convolution, dense linear algebra, batched inference/training
- high arithmetic intensity (many FLOPs per byte moved)

When GPUs lose:

- sequential control-heavy code
- branch-heavy or pointer-chasing workloads
- small problem sizes that cannot fill enough SMs/warps

### 2) SM / CU architecture
Terminology:

- NVIDIA: Streaming Multiprocessor (SM)
- AMD: Compute Unit (CU)

Modern NVIDIA SM building blocks include:

- FP32 CUDA cores
- Tensor Cores (matrix-multiply engines)
- load/store units
- special function units (trig/exp/reciprocal-type ops)
- warp schedulers and dispatch logic
- shared memory + L1 subsystem

H100 SXM reference shape:

- 132 SMs
- 128 CUDA cores/SM (~16,896 total)
- 4 Tensor Core units/SM (hardware generation-dependent behavior per dtype mode)

Shared memory acts as programmer-managed on-chip scratchpad and can dramatically reduce HBM traffic when tiling is done well.

### 3) Warp execution model (NVIDIA)
Warp model:

- 32 threads execute in SIMT lockstep at instruction issue granularity.
- each SM has multiple warp schedulers (typically 4 on recent NVIDIA datacenter parts).

Latency hiding:

- when one warp stalls (memory dependency, barrier, sync), scheduler issues another ready warp.
- context switch between resident warps is hardware-managed and effectively zero software overhead.

Occupancy:

- defined as active warps per SM divided by maximum supported warps per SM.
- constrained by registers/thread, shared memory/block, threads/block, and block count limits.
- higher occupancy often helps memory-latency hiding, but is not always equivalent to higher performance if instruction mix or bandwidth is limiting.
- as a first triage heuristic, occupancy below roughly `~50%` is worth treating as a clue that registers/thread or shared-memory allocation is constraining parallel slack, not as a KPI failure by itself.

Warp divergence:

- when threads in a warp take different branches, paths are serialized under predication.
- worst case can approach 32x effective loss for branch sections with per-lane unique control paths.

### 4) GPU memory hierarchy
Approximate latency/bandwidth hierarchy (H100 class, order-of-magnitude):

- registers (per-thread): ~1 cycle, fastest, most constrained
- shared memory / L1 (per-SM): up to ~228 KiB configurable on H100, low tens of cycles class (often ~5-10 cycle class when conflict-free)
- L2 (shared chip-wide, ~50 MB on H100): ~100-200 cycle class
- HBM (off-chip, ~3.35 TB/s on H100 SXM): hundreds of cycles (~400-800 class depending on access behavior)
- host/system memory path:
  - PCIe path has much lower bandwidth than HBM (roughly tens of GB/s class)
  - NVLink-C2C platforms can provide much higher host-device bandwidth (up to ~900 GB/s class bidirectional), but still far below on-package register/shared paths

Register pressure and spilling:

- each SM has a finite register file (for H100, 65,536 32-bit registers/SM).
- excess register demand spills into local memory (backed by global/HBM), which can be catastrophic for latency and bandwidth.

### 5) Tensor Cores / matrix engines
Tensor Cores execute matrix multiply-accumulate style operations (`D = A x B + C`) at very high throughput.

Datatype progression (simplified):

- V100 era: FP16 Tensor Core focus
- A100 era: FP16, BF16, INT8, FP64 Tensor Core modes
- H100 era: FP8, FP16, BF16, INT8, FP64, plus structured sparsity acceleration modes

H100 SXM peak class metric:

- ~989 TFLOPS FP16 Tensor Core with sparsity enabled (peak marketing/spec number, not guaranteed sustained application rate).

Why FP8 matters:

- lower precision can reduce memory footprint and memory traffic versus FP16.
- higher effective Tensor Core throughput can increase inference/training throughput when numerical stability allows.

Primary production metric:

- MFU (Model FLOP Utilization) = achieved model FLOPS / theoretical peak FLOPS for the configured precision/mode.

### 6) Multi-GPU topology in a node
In an 8-GPU server:

- each GPU has local PCIe connectivity to CPU/root complex
- GPUs may also have direct high-bandwidth GPU-to-GPU links (NVLink)

NVSwitch systems (example: DGX H100 class designs):

- two NVSwitch ASICs provide all-to-all high-bandwidth NVLink communication among 8 GPUs without falling back to PCIe for most peer paths.

Without NVSwitch (some HGX/OEM layouts):

- some GPU pairs require multi-hop traversal or PCIe fallback, making collective performance topology-dependent.

Inspect topology:

```bash
nvidia-smi topo -m
nvidia-smi nvlink --status
```

Interpretation hints:

- `NVL`: NVLink path
- `PIX/PXB`: PCIe path through switch/bridge
- `SYS`: path crossing CPU/NUMA boundaries

Collective throughput (AllReduce/AllGather) is capped by the slowest link class participating in the chosen communication pattern.

### 7) GPU Direct Storage (GDS)
GDS allows storage DMA paths to move data directly between NVMe and GPU memory, reducing CPU and host-DRAM copies.

Requirements (typical):

- CUDA + cuFile stack
- GDS-capable driver/runtime stack
- storage and GPU topology that supports efficient peer DMA (same root complex is often best-case)

Use cases:

- checkpoint load/save
- streaming large training shards directly into GPU memory

Benefits:

- lower CPU overhead
- lower system-memory pressure
- improved ingestion path efficiency for storage-heavy pipelines

### 8) GPU power and thermal management
Power/perf behavior is dynamic:

- performance states range from high-performance (`P0`) to deep-idle (`P8`) classes.
- clocks are bounded by power limit, voltage, and thermal headroom.

Operational controls:

```bash
nvidia-smi -pm 1
nvidia-smi -pl <watts>
nvidia-smi -q -d PERFORMANCE,TEMPERATURE,POWER,CLOCK,UTILIZATION
```

Key effects:

- persistence mode avoids repeated device init overhead between jobs.
- power capping can improve rack-level predictability but may reduce job throughput.
- thermal throttling typically starts in the ~83-87 C class (SKU and policy dependent), reducing clocks and effective FLOPS.

### 9) Key GPU observability tools
Core command set:

```bash
nvidia-smi
nvidia-smi -q -d PERFORMANCE,TEMPERATURE,POWER,CLOCK,UTILIZATION
nvidia-smi -l 1
nvidia-smi topo -m
nvidia-smi nvlink --status
nvidia-smi dmon -s pcvumt
dcgmi diag -r 1
dcgmi stats --pid <pid>
nvtop
```

Complementary profilers (high value for root-cause):

- Nsight Systems (`nsys`) for timeline, kernel overlap, and communication overlap.
- Nsight Compute (`ncu`) for kernel-level stall reasons, memory efficiency, and Tensor Core utilization.

## Operational Relevance
- LLM training and serving performance is usually a data-movement and topology problem first, not a raw "GPU util %" problem.
- Cluster design choices (NVSwitch presence, PCIe generation, NUMA placement, NIC-GPU locality) can dominate scaling outcomes.
- Kernel-level tuning (tiling, fusion, precision, occupancy, register footprint) directly determines cost per token and time-to-train.
- Power and thermal envelopes are capacity-planning constraints in dense GPU racks and can silently cap realized throughput.

## Debugging / Failure Scenarios
### 1) Low MFU on H100 despite high GPU utilization
1. Check `nvidia-smi dmon` for clocks, power capping, and thermal limits.
2. Use `nsys` to verify GPU active time vs host/input pipeline idle gaps.
3. Use `ncu` to inspect Tensor Core utilization, memory throughput, and stall reasons.
4. Separate compute-bound kernels from memory-bound kernels before changing precision or batch size.

Failure signature:
- if reported GPU utilization is in the `>90%` class but MFU or tokens/sec is still far below expectation, suspect memory stalls, register spilling, or throttle-limited clocks before blaming missing Tensor Core math.

### 2) Throughput collapse after model/control-flow changes
1. Inspect warp divergence and branch efficiency metrics in `ncu`.
2. Check whether new code path increased register pressure and spilling.
3. Validate occupancy did not collapse due to higher per-thread resource usage.

### 3) Multi-GPU collective bandwidth below expectation
1. Run `nvidia-smi topo -m` and map ring/tree pattern to real link classes.
2. Verify NVLink links are up (`nvidia-smi nvlink --status`) and not retraining/erroring.
3. Confirm NIC and GPU NUMA/root-complex affinity for cross-node collectives.
4. Benchmark NCCL collectives independently from model code.

### 4) Storage pipeline starves GPUs during checkpoint/data ingest
1. Validate GDS stack enablement and fallback status.
2. Measure CPU and host-memory copy overhead with and without GDS path.
3. Align NVMe, GPU, and NUMA topology to minimize cross-socket traffic.

### 5) Unstable job time due to thermal/power behavior
1. Track temperature, power draw, and clocks over full training windows.
2. Correlate throughput drops with throttle events.
3. Rebalance rack power/cooling or reduce cap asymmetry across nodes.

## Observability
High-signal checks for production GPU fleets:

```bash
# Device and process-level health
nvidia-smi -q -d POWER,CLOCK,TEMPERATURE,UTILIZATION,MEMORY
dcgmi diag -r 1
dcgmi stats --pid <pid>

# Topology and link health
nvidia-smi topo -m
nvidia-smi nvlink --status

# Continuous watch
nvidia-smi dmon -s pcvumt -d 1
```

Profile stack for deep analysis:

1. `nsys profile` for CPU/GPU overlap and launch/communication gaps.
2. `ncu` for per-kernel memory efficiency, occupancy, Tensor Core utilization, and stall breakdown.
3. NCCL tests for communication roofline independent of model logic.

## References
- NVIDIA H100 Tensor Core GPU Architecture Whitepaper: https://resources.nvidia.com/en-us-tensor-core/nvidia-h100-architecture-whitepaper
- NVIDIA A100 Tensor Core GPU Architecture Whitepaper: https://resources.nvidia.com/en-us-tensor-core/nvidia-ampere-architecture-whitepaper
- NVIDIA CUDA C++ Programming Guide: https://docs.nvidia.com/cuda/cuda-c-programming-guide/
- NVIDIA System Management Interface (`nvidia-smi`) docs: https://developer.nvidia.com/nvidia-system-management-interface
- NVIDIA DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/latest/
- AMD GPU architecture references (CDNA/MI-series): https://rocm.docs.amd.com/en/latest/conceptual/gpu-arch/mi300.html and https://rocm.docs.amd.com/en/latest/reference/gpu-arch-specs.html
- Horace He, "Making Deep Learning Go Brrrr": https://horace.io/brrr_intro.html
- Tri Dao et al., FlashAttention (paper): https://arxiv.org/abs/2205.14135
- Tri Dao, FlashAttention-2 (paper): https://arxiv.org/abs/2307.08691

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from GPU Architecture on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where GPU Architecture is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where GPU Architecture is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
