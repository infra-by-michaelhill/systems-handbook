---
type: reference
tier: appendix
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

# Papers: Systems Performance

## Purpose
Curated supporting material that deepens judgment and gives historical or conceptual context for the handbook.

## When To Use This
Use this after the core handbook pages when you want to deepen a model, trace an idea to its source, or build longer-range technical judgment.

## Reference

## Williams et al. (2009) — Roofline: An Insightful Visual Performance Model
### What It Is
A CACM 2009 paper that introduced the Roofline model as a compact way to reason about achievable performance on modern processors. It is essential because it turns "why is this kernel slow?" into a bounded model using only arithmetic intensity and hardware ceilings.

### The Core Claim
Application performance is bounded by the minimum of two ceilings: compute throughput and memory bandwidth throughput, with arithmetic intensity (FLOPs per byte moved) determining which bound dominates.

### Key Ideas to Extract
1. **Arithmetic intensity (AI)**: `FLOPs / bytes moved from the measured memory level` is the x-axis; it encodes how much computation you do per unit of data movement.
2. **Bandwidth roof (memory-bound region)**: achievable performance scales as `AI * bandwidth` until it hits compute limits.
3. **Compute roof (compute-bound region)**: once AI is high enough, peak FLOP/s (plus instruction-level ceilings like SIMD/FMA utilization) becomes the hard cap.
4. **Knee point**: the crossover at `peak_flops / peak_bandwidth` tells you how much AI is required to escape memory-bound behavior.
5. **Hierarchical/cache rooflines**: adding L1/L2/L3/HBM roofs explains why the same kernel can be cache-bound in one regime and DRAM-bound in another.
6. **Optimization directionality**: when memory-bound, spend effort reducing bytes moved and increasing locality; when compute-bound, increase vectorization/FMA occupancy and reduce pipeline stalls.
7. **Production implication**: Roofline is a triage model, not a profiler replacement; it tells you which class of bottleneck can matter before you tune micro-details.

### Conditions and Limits
- Roofline is an upper-bound model; it does not predict exact achieved performance.
- AI must be measured at a specific memory boundary (for example DRAM vs HBM vs LLC), or conclusions can be wrong.
- Control divergence, synchronization, and dependency stalls can keep kernels far below the "active" roof even with correct AI classification.
- Multi-tenant contention can lower effective roofs dramatically versus isolated benchmark conditions.

### Common Misreadings
- **Misreading**: "If my point is below the roofline, my implementation is bad."  
  **Correction**: the roofline is a theoretical limit. You can be near the relevant roof and still be constrained by unavoidable algorithmic or synchronization costs.
- **Misreading**: "Roofline proves memory bandwidth is the only bottleneck for low-AI kernels."  
  **Correction**: it highlights the dominant upper bound; secondary bottlenecks (TLB misses, poor prefetch, issue limits) still matter.

### Where This Applies
- [foundations.md](../hardware/foundations.md)
- [gpu-clusters.md](../compute-platforms/gpu-clusters.md)

### Reading Guidance
Read the model construction, the arithmetic-intensity definition, and the examples that move kernels horizontally (higher AI) versus vertically (higher utilization). Skim historical multicore context once you can derive the knee point for your own hardware.

### Citation
Williams, S., Waterman, A., Patterson, D. "Roofline: An Insightful Visual Performance Model for Multicore Architectures." *Communications of the ACM* 52(4), 2009.  
DOI: https://doi.org/10.1145/1498765.1498785  
Preprint: https://digicoll.lib.berkeley.edu/record/136692/files/EECS-2008-134.pdf

## Amdahl (1967) — Validity of the Single Processor Approach to Achieving Large-Scale Computing Capabilities
### What It Is
Gene Amdahl's classic 1967 argument on the limits of parallel speedup under a fixed-size workload. It remains foundational because it gives an explicit upper bound that forces engineering focus on serial bottlenecks.

### The Core Claim
For a fixed problem size, speedup from parallelization is capped by the serial fraction: `S(N) = 1 / (s + (1 - s)/N)`, so even infinite processors cannot exceed `1/s`.

### Key Ideas to Extract
1. **Hard speedup bound**: with `s = 0.05`, maximum speedup is `20x` no matter how many cores/GPUs are added.
2. **Serial fraction dominates at scale**: tiny sequential phases (global sync, metadata work, launch overhead) become the throughput ceiling.
3. **Strong-scaling context**: Amdahl assumes fixed total work; it is the right model for "finish this exact job faster."
4. **Cost of coordination**: communication and synchronization overhead effectively increase `s` as system size rises.
5. **Gustafson complement**: under weak scaling (problem grows with resources), practical speedups can remain high despite Amdahl's strong-scaling cap.
6. **Operational implication**: "add accelerators" does little if data staging, serialization points, or control-plane coordination dominate wall-clock time.
7. **Benchmark interpretation**: always report whether a result is strong-scaled or weak-scaled; mixing them hides real limits.

### Conditions and Limits
- Amdahl's bound assumes fixed workload size and a well-defined serial portion.
- Real systems often have non-constant overhead terms (network contention, queueing, lock contention) that worsen with node count.
- It does not invalidate parallel computing; it constrains naive extrapolation from small-cluster measurements.

### Common Misreadings
- **Misreading**: "Amdahl proves parallel systems are pointless."  
  **Correction**: it bounds strong scaling; many HPC/AI workloads scale problem size (weak scaling), where Gustafson-style reasoning is more appropriate.
- **Misreading**: "Serial fraction is an algorithm property only."  
  **Correction**: implementation artifacts (barriers, I/O serialization, launch overhead) also contribute to effective serial time.

### Where This Applies
- [foundations.md](../hardware/foundations.md)
- [gpu-clusters.md](../compute-platforms/gpu-clusters.md)

### Reading Guidance
Read the speedup derivation and re-derive the bound yourself for two or three serial fractions you see in production. Pair with Gustafson immediately after so you can separate strong-scaling and weak-scaling arguments during design reviews.

### Citation
Amdahl, G. M. "Validity of the Single Processor Approach to Achieving Large-Scale Computing Capabilities." *AFIPS Conference Proceedings*, 1967.  
DOI: https://doi.org/10.1145/1465482.1465560

## Wulf & McKee (1995) — Hitting the Memory Wall: Implications of the Obvious
### What It Is
A short but influential 1995 paper that formalized the widening performance gap between processor execution speed and memory system progress. It is foundational because it reframed performance engineering around data movement, not arithmetic throughput.

### The Core Claim
Processor improvements outpace memory-latency and memory-bandwidth improvements, so memory access cost increasingly dominates end-to-end performance.

### Key Ideas to Extract
1. **Memory wall framing**: compute gets cheaper faster than data access, making movement and locality primary optimization targets.
2. **Latency vs bandwidth split**: high peak bandwidth does not remove stall penalties for latency-sensitive or irregular access patterns.
3. **Cache limits**: cache hierarchies mitigate but do not eliminate the wall for large/irregular working sets.
4. **Working-set behavior matters**: locality quality determines whether hardware can amortize memory cost.
5. **Queueing effects**: under load, contention at memory controllers/interconnects amplifies apparent memory latency.
6. **NUMA as partial mitigation**: locality-aware placement helps, but remote accesses still create steep penalties in multisocket systems.
7. **Production implication**: performance regressions often come from increased data movement (layout change, allocator behavior), even when instruction count is unchanged.

### Conditions and Limits
- The original argument predates current memory technologies, but the structural imbalance remains relevant.
- Absolute ratios changed by era; the mechanism-level claim (data movement dominates) still holds in modern CPUs/GPUs.
- Some kernels remain compute-bound, but memory-bound behavior is common enough that ignoring locality is usually a design error.

### Common Misreadings
- **Misreading**: "The memory wall means CPU optimization no longer matters."  
  **Correction**: compute efficiency still matters in compute-bound regions; the paper says memory effects dominate many realistic workloads.
- **Misreading**: "More cache always fixes the problem."  
  **Correction**: capacity, conflict, and access-pattern pathologies can still force expensive off-chip access.

### Where This Applies
- [memory-architecture.md](../hardware/memory-architecture.md)
- [foundations.md](../hardware/foundations.md)

### Reading Guidance
Read this as a model-shaping paper, not a benchmark paper. Focus on the argument structure and assumptions, then map it onto your current platform with real memory-latency/bandwidth counters.

### Citation
Wulf, W. A., McKee, S. A. "Hitting the Memory Wall: Implications of the Obvious." *ACM SIGARCH Computer Architecture News* 23(1), 1995.  
Link: https://www.researchgate.net/publication/2429866_Hitting_the_Memory_Wall_Implications_of_the_Obvious

## Meijer & Bierman (2011) and Operational NUMA Performance Literature
### What It Is
This slot is best treated as the "NUMA operations canon": Meijer & Bierman (2011) as listed in the plan, plus the operational papers and kernel guidance that made NUMA locality a first-class production concern in multisocket systems.

### The Core Claim
NUMA is a performance property, not a hardware footnote: memory placement and thread placement decisions can dominate throughput and tail latency on multisocket hosts, with first-touch and scheduler policy materially changing outcomes.

### Key Ideas to Extract
1. **First-touch allocation**: pages are typically allocated on the NUMA node of the CPU that faults them first; initialization placement can decide steady-state performance.
2. **Remote-access cliff**: a workload can look healthy in aggregate while paying a large per-access penalty on cross-socket memory paths.
3. **Thread affinity and memory affinity coupling**: pinning threads without controlling memory placement often locks in a bad topology.
4. **Interconnect saturation effects**: heavy remote access can consume UPI/Infinity Fabric bandwidth and degrade unrelated workloads.
5. **NUMA-aware data structure design**: shard ownership, per-node allocators, and locality-preserving queues reduce cross-node traffic.
6. **Phase changes**: workloads can transition from local to remote-heavy behavior after rebalancing, GC, or container rescheduling.
7. **Observability requirement**: node-local vs remote fault rates and memory-controller counters are mandatory for diagnosis; CPU-only telemetry is insufficient.
8. **Production implication**: capacity plans that ignore NUMA topology can overestimate usable performance by a large margin.

### Conditions and Limits
- NUMA tuning gains are workload-specific; some low-footprint workloads fit in local caches and see minimal impact.
- Over-constraining affinity can hurt scheduler flexibility and increase imbalance under bursty traffic.
- First-touch policies interact with runtime allocators, page migration, huge pages, and container orchestration behavior.

### Common Misreadings
- **Misreading**: "NUMA only matters for HPC benchmarks."  
  **Correction**: data stores, inference servers, packet processing, and JVM/GC-heavy services all show real NUMA sensitivity.
- **Misreading**: "CPU pinning alone solves NUMA."  
  **Correction**: you need coordinated CPU and memory placement; otherwise pinned threads repeatedly fetch remote pages.

### Where This Applies
- [numa-and-topology.md](../hardware/numa-and-topology.md)
- [memory-management.md](../linux/memory-management.md)

### Reading Guidance
Read with `numactl`, `perf`, and memory-topology tools open on a real dual-socket host. The important outcome is not memorizing policy names; it is learning to predict when first-touch and remote-access amplification will dominate p95/p99 behavior.

### Citation
Meijer & Bierman (2011), as referenced in this handbook plan, plus representative operational NUMA references:  
- Dashti, M., et al. "Traffic Management: A Holistic Approach to Memory Placement on NUMA Systems." *ASPLOS*, 2013. https://doi.org/10.1145/2451116.2451146  
- Blagodurov, S., Zhuravlev, S., Fedorova, A. "A Case for NUMA-aware Contention Management on Multicore Systems." *USENIX ATC*, 2011. https://www.usenix.org/events/atc11/tech/final_files/Blagodurov.pdf  
- `numactl(8)` and Linux NUMA policy documentation (kernel `numa_memory_policy` docs).

## Where To Go Next
Read the corresponding handbook section first, then come back here for source material and historical depth.
