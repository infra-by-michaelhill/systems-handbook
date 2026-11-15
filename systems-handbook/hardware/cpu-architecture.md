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

# CPU Architecture

## Key Questions
Questions this page equips you to answer:

1. Why does a branch misprediction cost on the order of tens of cycles on modern server CPUs?
2. A workload has high LLC miss rate and low IPC. Which CPU mechanisms are actually stalling progress?
3. How can out-of-order execution hide latency, and what still forces in-order retirement bottlenecks?
4. Why can two threads on one SMT core increase total throughput but worsen p99 latency?
5. When does enabling huge pages reduce runtime materially, and when does it not help?
6. Why does false sharing on a 64-byte line cause disproportionate slowdown even with low lock contention?
7. How do KPTI/retpoline/IBRS mitigations change syscall-heavy workload performance?
8. Why can adding cores stop helping well before socket core count is exhausted?
9. What is the practical difference between CPU utilization and useful work retired?
10. Which microarchitectural generation differences (Intel/AMD) should influence infrastructure tuning choices?

## Mental Model
Modern server CPU performance is governed by three interacting subsystems:

1. Frontend: fetch, decode, branch prediction, micro-op delivery.
2. Backend: out-of-order scheduler, execution ports, load/store subsystem.
3. Memory hierarchy: caches, coherence, TLB/page walks, DRAM.

The CPU is fastest when it keeps all three fed without stalls. Most real workloads lose performance not because peak GHz is low, but because frontend bubbles, backend dependency stalls, cache misses, coherence traffic, or TLB pressure limit retirement.

## Control Flow / Architecture
Execution lifecycle (high level):

1. Fetch and predict control flow.
2. Decode to internal micro-ops.
3. Rename registers and allocate ROB/scheduler entries.
4. Issue micro-ops when operands/ports are ready.
5. Execute and access memory hierarchy.
6. Complete out of order but retire in program order.

Where throughput is lost:

- frontend: i-cache misses, decoder limits, branch mispredicts
- backend: execution port contention, unresolved dependencies
- memory: cache miss latency, TLB miss/page walks, coherence invalidations
- system-level: frequency throttling, SMT contention, mitigation overhead

## Internal Mechanics
### 1) Instruction pipeline
Classic conceptual pipeline:

1. fetch
2. decode
3. execute
4. memory
5. writeback

Hazard classes:

- structural: two operations need same hardware resource
- data: RAW/WAR/WAW dependencies
- control: branch path uncertainty

Why deeper pipelines exist:

- shorter per-stage work allows higher clock targets in steady state.

Why hazards are expensive:

- a flush or stall wastes more in-flight work when the pipeline is deep.
- modern server cores often have roughly 14-20+ effective stages depending on path.

### 2) Out-of-order execution (OOO)
OOO keeps units busy while long-latency ops are pending.

Key structures:

- ROB (reorder buffer): tracks in-flight ops; enables in-order retirement.
- register renaming: maps architectural registers to physical registers, removing false WAR/WAW dependencies.
- reservation stations / issue queues: hold ready and waiting micro-ops until operands and ports are available.

Why retirement order matters:

- precise exceptions require architectural state to appear as if executed in program order.
- memory-order constraints and store visibility rules rely on controlled commit behavior.
- store buffers let stores complete later while preserving ordering semantics.

### 3) Branch prediction
Modern predictors are highly accurate (>99% on many workloads), but misses are still expensive.

Predictor concepts:

- two-bit saturating counters for local branch direction stability.
- TAGE-style predictors use multiple geometric history lengths to improve long-history patterns.

Misprediction cost:

- frontend and pipeline flush + refetch/redirection.
- commonly around ~15-20 pipeline stages (often ~5-15 ns at ~3 GHz scale, path-dependent).

Indirect branches:

- harder than direct conditional branches due to dynamic targets.
- post-Spectre mitigations (retpoline/eIBRS and related controls) changed indirect-branch behavior and cost.

Operational implication:

- branch-heavy code, unpredictable conditionals, and pointer-driven control flow can reduce effective throughput substantially.

### 4) Speculative execution and side-channel vulnerabilities
Spectre and Meltdown families exposed speculative side-channel leakage paths.

- Spectre v1/v2:
  - manipulate branch prediction or indirect target prediction
  - transiently execute secret-dependent accesses
  - leak via cache-timing side channels
- Meltdown (v3):
  - transiently bypass privilege checks on some CPUs
  - mitigated primarily by KPTI (kernel page-table isolation)

Common mitigations:

- KPTI
- retpoline
- IBRS/STIBP
- MDS-class mitigations on affected CPUs

Typical overhead ranges (workload dependent):

- KPTI: often ~5-30% for syscall/context-switch-heavy paths
- retpoline-class effects: often ~5-15% on branch-sensitive paths

Audit current mitigation state:

```bash
ls /sys/devices/system/cpu/vulnerabilities/
cat /sys/devices/system/cpu/vulnerabilities/*
```

### 5) Cache hierarchy
Typical server-core hierarchy (approximate):

- L1I/L1D: ~32-64 KiB each, ~1-4 cycle class latency
- L2: ~256 KiB to 1 MiB/core, ~5-12 cycle class latency
- L3: ~8-96+ MiB/socket shared, ~30-50 cycle class latency

Fundamental unit:

- 64-byte cache line on x86 server platforms.

Policy models:

- inclusive
- exclusive
- NINE (non-inclusive, non-exclusive)

These policies influence eviction behavior and inter-level residency guarantees.

Prefetching:

- hardware prefetchers detect stride/stream patterns and pull data early.
- software prefetch instructions exist, but are workload-specific and often less impactful than data-layout fixes.

### 6) MESI coherence and variants
MESI states:

- M: modified (dirty, exclusive owner)
- E: exclusive (clean, sole copy)
- S: shared (clean, multiple copies)
- I: invalid

State transitions happen on reads/writes and snoop invalidations.

Variants:

- MESIF (Intel-style extension)
- MOESI (common AMD-style variant)

Why cross-socket coherence hurts:

- ownership transfer and invalidation require inter-socket fabric traffic.
- local L1 hit can be a few ns; remote modified-line transfer can be on the order of hundreds of ns in worst paths.

Operational implication:

- false sharing (different variables in same 64-byte line, different writers) creates coherence ping-pong and severe slowdown.

### 7) TLB and address translation
TLB caches virtual->physical translations.

Typical capacities (approximate, generation-dependent):

- L1 ITLB/DTLB: ~64-256 entries class
- second-level/shared TLB: ~1000-2000 entries class

Miss cost:

- TLB miss triggers page-table walk (often 100+ cycles, worse under cache misses).

Shootdowns:

- mapping changes can require remote CPU TLB invalidation via IPI.
- frequent map/unmap on many cores can produce measurable tail latency.

Huge pages:

- 2 MiB page maps 512x more memory than 4 KiB page per TLB entry.
- often reduces TLB miss rate for large working sets.

Operational impact:

- irregular memory footprints can spend 10-30% time in translation/page-walk overhead without careful paging strategy.

### 8) SMT (Hyperthreading)
SMT exposes two logical threads per physical core sharing execution resources.

Benefit:

- hides stalls when one thread waits on memory or dependencies.

Costs:

- per-thread throughput can fall due to competition for execution ports, caches, and buffers.
- interference can hurt tail-latency-sensitive services.

Common disable scenarios:

- strict latency/SLO real-time paths
- side-channel-sensitive deployments
- compute-bound workloads already saturating core resources

### 9) CPU frequency and power management
Turbo behavior:

- single-core turbo > all-core sustained frequency.
- sustained turbo depends on thermal and power headroom.

P-states:

- performance states control voltage/frequency operating points.
- typically managed through `intel_pstate` or `acpi-cpufreq` and governor policy.

C-states:

- deeper idle states save power but increase wake latency.
- C0 active, C1 halt/light idle, deeper states (for example C6 class) can add significant wake delays (often ~100-300 us class in deep idle scenarios).

Latency-sensitive tuning:

- favor performance governor
- limit deep C-states where wake latency dominates budget

Example controls:

```bash
# Kernel boot parameter (example): cpu_idle.off=1
cpupower frequency-info
cpupower frequency-set -g performance
cat /sys/devices/system/cpu/cpuidle/current_driver
```

### 10) Server microarchitecture reference points
Intel server progression (example markers):

- Skylake-SP -> Ice Lake-SP -> Sapphire Rapids
- trends include higher core counts, cache/uncore changes, ISA additions (for example AMX in newer generations), and newer PCIe generations.

AMD server progression (example markers):

- Zen 2 (Rome) -> Zen 3 (Milan) -> Zen 4 (Genoa)
- chiplet-based scaling, large socket-level L3 structures, and variants with 3D V-Cache in EPYC families.

Macro trend:

- socket core counts moved from single-digit/low-double-digit eras to ~64-128 class in top-end server generations.
- implications: stronger NUMA effects, higher lock-contention risk, more scheduler-topology complexity.

Execution-port model:

- modern OoO cores expose multiple specialized execution ports (roughly mid-single-digits to low-double-digits).
- throughput can be port-limited even when instruction count looks low-level efficient.

## Operational Relevance
- AI model-serving control paths often become branch, cache, and TLB sensitive before hitting nominal CPU utilization limits.
- HPC/quant workloads can lose deterministic latency due to SMT sharing, deep C-state wake delays, and coherence traffic.
- Fleet-wide mitigation posture (Spectre/Meltdown classes) changes capacity planning for syscall-heavy and network-intensive services.
- Generation changes in cache, TLB, and uncore behavior can require retuning pinning, huge pages, and governor policy.

## Debugging / Failure Scenarios
### 1) High CPU utilization, low useful throughput
1. Check IPC and miss behavior:
   - `perf stat -e cycles,instructions,cache-misses,LLC-load-misses -p <pid> -- sleep 10`
2. If IPC is low with high miss cost, treat as memory/coherence issue, not pure compute shortage.

### 2) Latency regressions after security updates
1. Inspect mitigation status:
   - `cat /sys/devices/system/cpu/vulnerabilities/*`
2. Compare syscall/context-switch heavy benchmarks pre/post update.
3. Evaluate whether KPTI/retpoline/IBRS policy aligns with threat model and latency goals.

### 3) Throughput gains flatten after adding threads
1. Check per-core scaling and runqueue pressure.
2. Look for port contention, LLC pressure, and false sharing signatures.
3. Test SMT on/off for workload class.

### 4) p99 spikes on otherwise idle nodes
1. Check C-state residency and governor.
2. Pin critical threads and reduce deep idle states for test cohort.
3. Compare wake-latency-sensitive tail metrics.

### 5) Large-memory app underperforms despite free DRAM
1. Measure dTLB/itlb misses and page walks.
2. Test huge pages and NUMA-local allocation.
3. Re-check with identical workload phase and footprint.

## Observability
High-signal CPU microarchitecture metrics:

1. IPC (`instructions/cycles`)
2. cache and LLC miss rates
3. branch miss rate
4. frontend vs backend stall indicators
5. TLB miss/page walk events
6. context-switch and migration rates
7. throttling/frequency residency

Representative commands:

```bash
perf stat -a -e cycles,instructions,branches,branch-misses,cache-misses,LLC-load-misses -- sleep 10
perf top -a
perf record -F 99 -g -p <pid> -- sleep 30
lscpu
grep . /sys/devices/system/cpu/vulnerabilities/*
cpupower frequency-info
```

Interpretation rule:

- prioritize metrics that explain retired-work efficiency (IPC and stall sources), not raw utilization alone.

## References
- Intel 64 and IA-32 Architectures Optimization Reference Manual: https://www.intel.com/content/www/us/en/developer/articles/technical/intel64-and-ia32-architectures-optimization.html
- AMD Software Optimization Guide for AMD EPYC Processors (public AMD mirror PDF): https://devhub.amd.com/wp-content/uploads/Docs/58412_0.78.pdf
- Agner Fog microarchitecture manual: https://www.agner.org/optimize/microarchitecture.pdf
- Brendan Gregg, Systems Performance (2nd ed.): https://www.brendangregg.com/systems-performance-2nd-edition-book.html
- LWN mitigation coverage (Spectre/Meltdown/KPTI context):
  - https://lwn.net/Articles/738975/
  - https://lwn.net/Articles/741878/
  - https://lwn.net/Articles/749064/
- Paul McKenney (memory ordering/coherence context), perfbook: https://mirrors.edge.kernel.org/pub/linux/kernel/people/paulmck/perfbook/perfbook.html
- Linux kernel memory-barrier documentation: https://docs.kernel.org/core-api/wrappers/memory-barriers.html
- `perf(1)` man page: https://man7.org/linux/man-pages/man1/perf.1.html
- perf wiki: https://perf.wiki.kernel.org/index.php/Main_Page

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from CPU Architecture on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where CPU Architecture is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where CPU Architecture is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
