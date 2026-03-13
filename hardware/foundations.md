---
type: handbook
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

# Hardware Foundations

## Key Questions
Questions this page equips you to answer:

1. A workload shows high CPU utilization but flat throughput. How do you decide whether the true limit is compute, memory bandwidth, memory latency, or I/O?
2. Why did CPU clock frequencies largely plateau around the mid-2000s, and why did core counts increase instead?
3. How does arithmetic intensity determine whether optimizing FLOPs or memory movement will move performance?
4. Why does pointer-chasing code often underperform dramatically despite low nominal compute demand?
5. Why can adding more GPUs or nodes fail to improve distributed-training throughput linearly?
6. How do bisection bandwidth and hop count predict interconnect behavior for all-to-all collectives?
7. Why are sequential reads often throughput-bound while random reads are latency-bound, even on the same NVMe device?
8. How does a 5 percent serial fraction cap speedup in a large parallel system, regardless of hardware scale?
9. Why does rack power and cooling design constrain cluster capacity as much as CPU/GPU count?
10. Which physical principle should guide your first optimization decision for a new workload class?

## Mental Model
Every hardware performance problem can be framed in three constraints:

1. Compute throughput (operations per second)
2. Data movement bandwidth (bytes per second)
3. Access latency (time to first byte/useful result)

These constraints are shaped by two long-term realities:

- The memory wall: compute capability improved far faster than memory latency.
- The power wall: frequency scaling stopped when Dennard scaling broke.

Modern systems engineering is therefore a balancing act across parallelism, locality, interconnect design, and thermal/power envelopes.

## Control Flow / Architecture
Use this decision flow for any workload:

1. Classify work unit and arithmetic intensity (ops/byte).
2. Estimate upper bound with roofline:
   - `attainable_perf <= min(peak_compute, arithmetic_intensity * memory_bandwidth)`
3. Determine dominant wait:
   - waiting on memory accesses (latency)
   - waiting on bulk transfer (bandwidth)
   - waiting on execution units (compute)
4. Check scaling limit:
   - Amdahl serial fraction
   - interconnect bisection/hops
   - power and thermal headroom
5. Choose intervention:
   - increase locality/parallelism
   - reduce communication
   - change topology
   - improve cooling/power envelope

## Internal Mechanics
### 1) The compute/memory/I/O triad
Every workload is bounded by one of three broad resource classes:

- compute throughput (ALU/FPU/Tensor execution)
- memory system throughput/latency (cache + DRAM)
- storage/network I/O throughput/latency

Implication:

- If compute-bound, adding faster compute can help.
- If memory-bandwidth-bound, adding cores alone may not help once channels are saturated; wider/faster memory paths are usually required.
- If I/O-bound, faster CPU/GPU does little until storage/network data path is improved.

Roofline concept:

- Arithmetic intensity (AI) = operations per byte moved.
- Low AI: memory bandwidth ceiling dominates.
- High AI: peak compute ceiling dominates.

Workload classification examples:

- Dense matrix multiplication: typically compute-bound at high AI.
- Random key-value reads: latency-bound (poor locality, many misses).
- Streaming scans / `memcpy`: bandwidth-bound.

### 2) The memory wall
Historical trend:

- CPU transistor budgets and effective compute throughput grew orders of magnitude.
- DRAM latency improved slowly by comparison.
- A widely cited framing is that DRAM latency improved by only about 1.3x since 1980 while CPU speed improved by around 1000x.

Why it matters:

- Many real systems spend more time waiting for data than executing instructions.
- IPC collapses when pipelines stall behind cache misses and dependent loads.

Engineering response:

- Multi-level caches (L1/L2/L3)
- prefetching
- out-of-order execution
- large pages/TLB optimization
- NUMA-aware placement

### 3) Locality principles
Temporal locality:

- Data used recently is likely to be reused soon.

Spatial locality:

- Data near recently used data is likely to be used soon.

Why this drives architecture:

- Cache lines, set associativity, and prefetchers all assume locality.
- Allocators and data-layout choices determine whether hardware can exploit locality.

Common locality violations:

- random access over large working sets
- pointer chasing through fragmented heaps
- stride patterns that skip cache-line granularity or conflict in sets
- cross-NUMA remote accesses

### 4) Bandwidth vs latency
Definitions:

- Bandwidth: volume per second once pipeline is full.
- Latency: delay before first useful byte/result.

They are independent:

- You can raise bandwidth with deeper queues and parallel requests while latency remains unchanged.
- You can reduce latency for single requests without materially improving peak throughput.

Mechanisms:

- Pipelining and queueing hide latency via concurrency.
- Parallelism raises throughput but can add queuing complexity.

Operational examples:

- NVMe random read: usually latency-bound.
- NVMe sequential read: usually bandwidth-bound.
- DRAM pointer chase: latency-bound.
- `memcpy` of large contiguous buffers: bandwidth-bound.

### 5) Dennard scaling and the power wall
Dennard scaling (1974) premise:

- As transistors shrink, voltage/current scale so power density stays roughly constant.
- Result (historically): smaller transistors could be faster without proportional heat increase.

What changed:

- Around the mid-2000s, voltage scaling slowed and leakage effects increased.
- Frequency scaling stopped delivering historic gains under practical power envelopes.

Consequences:

- Industry shifted from faster single cores to more cores and accelerators.
- "Dark silicon": only a subset of transistors can be active at max performance within thermal/power budget.

Why modern hardware looks this way:

- many-core CPUs
- massively parallel GPUs
- heterogeneous accelerators (TPUs/ASICs/DPUs)

### 6) Amdahl's law and Gustafson's law
Amdahl's law (fixed problem size):

- `speedup(N) = 1 / ((1 - P) + P/N)`
- `P` = parallelizable fraction.

Example:

- If 5 percent is serial, max speedup is `1 / 0.05 = 20x`, regardless of processor count.

Implications:

- Single-threaded control paths, global barriers, lock contention, and serial metadata stages dominate at scale.

Gustafson's law (scaled problem size):

- As problem size grows with processor count, effective parallel fraction can increase.
- This explains why weak scaling can remain effective despite Amdahl limits in fixed-size framing.

Operational takeaway:

- Optimize serial critical paths first, then scale parallel regions.

### 7) Interconnect topology primer
Core concepts:

- Each additional hop adds latency and consumes shared link bandwidth.
- Bisection bandwidth is the aggregate throughput across network midpoint; it is a key predictor for all-to-all and collective scaling.

Topologies:

- Fat-tree:
  - high/full bisection bandwidth
  - expensive in switches/cabling
  - common in serious HPC/AI fabrics
- Dragonfly:
  - fewer cables/switch tiers at very large scale
  - accepts more complex global contention tradeoffs
- Rail-optimized (GPU clusters):
  - dedicated rails for GPU-to-GPU traffic patterns
  - often combines in-node NVLink/NVSwitch with inter-node InfiniBand/Ethernet fabrics
- Tree/hierarchical:
  - cost-effective
  - oversubscription harms east-west traffic and collective phases

### 8) Physical constraints on compute density
Fundamental chain:

`transistor switching -> power dissipation -> heat -> temperature rise -> thermal/power throttling`

Practical limits:

- Power density (W/cm^2) drives cooling feasibility and sustained frequency.
- High-end accelerator dies can reach around 100 W/cm^2 class local power density.
- Air cooling commonly constrains rack densities to roughly 10-25 kW/rack.
- Dense accelerator clusters often require liquid cooling for roughly 40-100+ kW/rack designs.

Infrastructure implication:

- Capacity planning is a three-way constraint: compute silicon, electrical distribution, and cooling plant.
- Rack layout, coolant loop design, and power delivery are first-order performance constraints, not facilities afterthoughts.

## Operational Relevance
- AI training: scaling efficiency is often limited by memory bandwidth, interconnect bisection, and synchronization overhead rather than raw FLOPs.
- HPC: topology and NUMA locality can dominate solver throughput and iteration time.
- Quant/low-latency systems: memory and cache behavior can dominate p99 latency more than instruction count.
- Fleet planning: power and cooling envelopes set real upper bounds on deployable compute density.

## Debugging / Failure Scenarios
This page provides diagnostic framing, not incident runbooks.

1. High CPU usage, low throughput gain:
   - verify whether cycles are spent stalled on memory (`low IPC`, high cache-miss cost) rather than useful compute.
2. More nodes, poor distributed scaling:
   - evaluate bisection bandwidth, collective communication ratio, and Amdahl serial regions.
3. Fast storage, slow random-read service:
   - classify as latency-bound path; optimize queueing, locality, and access pattern before adding bandwidth.
4. GPU cluster underutilization despite free CPU:
   - inspect data pipeline and interconnect rails; compute may be waiting on memory or network stages.
5. New hardware generation shows small gains:
   - check whether workload is constrained by unchanged bottleneck (memory wall, serial stage, topology contention, or thermal cap).

## Observability
Useful steady-state signals for these principles:

1. Compute efficiency: IPC, instruction mix, pipeline stall breakdown.
2. Memory behavior: cache miss rates, memory bandwidth utilization, NUMA remote access ratio.
3. I/O behavior: queue depth, await latency, throughput per device/link.
4. Interconnect behavior: link utilization, retransmits, collective latency, topology hot spots.
5. Power/thermal behavior: package power, temperature, throttling counters, rack power draw.

Representative tool anchors:

```bash
perf stat -e cycles,instructions,cache-misses,LLC-load-misses -a -- sleep 10
numactl --hardware
lscpu
iostat -xz 1
nvidia-smi dmon -s pucm
ip -s link
```

Treat these as classification signals first; optimization choices should follow from the identified physical limit.

## References
- Roofline model paper: Williams, Waterman, Patterson (2009), "Roofline: an insightful visual performance model for multicore architectures" (DOI: 10.1145/1498765.1498785)
- Dennard scaling original: Dennard et al. (1974), "Design of ion-implanted MOSFET's with very small physical dimensions" (DOI: 10.1109/JSSC.1974.1050511)
- Dennard scaling retrospective context: Esmaeilzadeh et al. (2011), "Dark Silicon and the End of Multicore Scaling" (DOI: 10.1145/2000064.2000108)
- Additional historical overview: https://en.wikipedia.org/wiki/Dennard_scaling
- Amdahl's law original: Amdahl (1967), "Validity of the single processor approach to achieving large scale computing capabilities" (DOI: 10.1145/1465482.1465560)
- Gustafson's law original: Gustafson (1988), "Reevaluating Amdahl's law" (DOI: 10.1145/42411.42415)
- Memory wall paper: Wulf and McKee (1995), "Hitting the memory wall: implications of the obvious" (DOI: 10.1145/216585.216588)
- Patterson and Hennessy, *Computer Organization and Design*
- Brendan Gregg, *Systems Performance* (bandwidth/latency framing): https://www.brendangregg.com/systems-performance-2nd-edition-book.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Hardware Foundations on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Hardware Foundations is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Hardware Foundations is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
