---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - systems-programming/foundations.md
---

## Key Questions
1. A flamegraph shows 40% CPU in mutex lock paths. Is this lock contention, oversharding, or scheduler imbalance, and what do you measure next?
2. A microbenchmark shows 5x speedup but production only 1.1x. Which environmental effects likely invalidated benchmark conclusions?
3. How do you decide between algorithmic change, cache-layout change, SIMD, or PGO for the next optimization step?
4. Two threads write different fields in one struct and performance collapses. How do you prove false sharing and validate the fix?
5. Why does a loop fail to auto-vectorize, and how do aliasing/dependency/alignment constraints block vector codegen?
6. When should AutoFDO be preferred over instrumented PGO in a large production fleet?
7. How do you detect branch-prediction pathologies from data distribution changes?
8. What is a rational "stop optimizing" criterion for a service with strict SLO and engineering budget constraints?

## Mental Model
Performance engineering is iterative constraint removal guided by measurement.

1. Define bottleneck type (CPU, memory, lock, I/O, network).
2. Quantify ceiling with Amdahl and system limits.
3. Optimize highest-impact constrained region.
4. Re-measure in production-like conditions.

Local speedups that do not hit dominant path or production bottleneck yield little global impact.

## Control Flow / Architecture
### Optimization loop
1. Establish representative workload and baseline SLO metrics.
2. Profile with low-overhead sampling in realistic environment.
3. Form hypothesis and implement minimal change.
4. Validate with benchmark + production canary.
5. Roll forward only if net impact survives full-system effects.

### Tooling layers
- Macro profile:
  - Throughput/latency, queueing, lock contention, GC/allocator behavior.
- Code hotspot profile:
  - CPU stacks, memory access, branch misses.
- Microarchitecture profile:
  - Cache miss, TLB, branch predictor, pipeline stalls.

## Internal Mechanics
### Methodology and Amdahl application
Amdahl framing:

- If fraction `f` is optimizable and speedup is `s`, total speedup is limited.
- Optimize only where `f` is meaningful for service-level objective.

Stop criteria example:

- Remaining hotspot fraction too small to justify complexity.
- SLO and cost targets met with adequate headroom.

### Profiling tools and tradeoffs
- `perf record/report`:
  - Sampling, low perturbation, kernel+user visibility.
- Flamegraphs:
  - Fast visual hotspot hierarchy for stacks.
- `gprof`:
  - Instrumentation overhead; useful in targeted contexts.
- Go `pprof`:
  - CPU, heap, goroutine, block/mutex profiles.
- Rust `cargo flamegraph`:
  - Convenient sampling integration.
- VTune/perf stat:
  - Deeper uarch metrics.

### Microbenchmarking discipline
Use framework support (`google/benchmark`, Go benchmark tooling, criterion).

Requirements:

- Warmup and steady-state capture.
- Statistical confidence and variance tracking.
- Pin CPU/NUMA and isolate background noise when possible.

Invalidation factors:

- Different cache working set than production.
- Branch predictor trained on synthetic data.
- Missing contention and I/O interactions.

### Cache optimization mechanics
- Cache line size (commonly 64 bytes) drives false-sharing risks.
- False sharing occurs when independent writes hit same line across cores.
- Data layout choices:
  - AoS: better per-object locality.
  - SoA: better SIMD/scan locality by field.
- Prefetch can help in predictable access patterns; overuse can hurt cache pollution.
- Large working sets increase TLB pressure and page-walk overhead.

False-sharing mitigation example:

```cpp
struct alignas(64) Counter {
  std::atomic<uint64_t> value;
  char pad[64 - sizeof(std::atomic<uint64_t>)];
};
```

### SIMD and vectorization
- SIMD width determines parallel lane count (for example AVX2 vs AVX-512).
- Auto-vectorization requires:
  - No ambiguous aliasing.
  - Clear loop dependencies.
  - Suitable alignment/stride patterns.

Verification:

```bash
clang -O3 -Rpass=loop-vectorize -Rpass-missed=loop-vectorize file.cpp
objdump -d ./bin | grep -E "ymm|zmm"
```

Manual intrinsics are justified when compiler cannot infer safe vectorization and hotspot impact is large.

### Branch prediction effects
- Unpredictable branches increase mispredict penalties.
- Data sorting/partitioning can dramatically change predictor success.
- Branchless transforms (cmov, masks) can help when branch entropy is high.

### PGO and AutoFDO
- Instrumented PGO:
  - Build with `-fprofile-generate`, run representative workload, rebuild with `-fprofile-use`.
  - Precise control-flow profile; 10–30% improvement common on branchy code.
  - Extra build/run complexity; profile must match production traffic shape.
- AutoFDO:
  - Collect `perf record` data from production, convert with `create_llvm_prof`, feed to `-fprofile-sample-use`.
  - No instrumentation overhead on production binary; profile reflects real traffic.
  - Profile staleness is the main risk; refresh cadence matters.
- Go PGO (Go 1.20+):
  - Collect CPU profile from production: `import _ "net/http/pprof"`, fetch `/debug/pprof/profile`.
  - Rebuild with `go build -pgo=cpu.pprof ./...`; compiler uses profile for inlining and layout decisions.
  - Typical gains: 2–7% on CPU-bound Go services; higher on hot-loop-heavy code.
  - Profile file is checked into the repo; CI rebuilds with it automatically.

Use AutoFDO when production realism matters and instrumentation overhead is unacceptable. Use Go PGO as a low-friction default for production Go services — the profiling infrastructure is usually already present.

### Compiler optimization behaviors to understand
- Inlining:
  - Reduces call overhead and exposes further optimization.
  - Can bloat I-cache and hurt instruction locality.
- Loop unrolling:
  - Improves ILP sometimes, increases code size.
- Constant propagation/DCE:
  - Removes dead and invariant work.

Always confirm effects with disassembly and profile deltas.

## Operational Relevance
- Performance incidents are often queueing/contention pathologies, not pure instruction-level inefficiency.
- Optimizations should be tied to cost or SLO outcomes, not synthetic benchmark wins.
- Production-safe profiling and continuous regression detection are core operational capabilities.

Practical commands:

```bash
perf record -F 99 -g -- ./service
perf report
perf stat -d -- ./service
go tool pprof http://host:port/debug/pprof/profile
```

## Debugging / Failure Scenarios
### Scenario: hotspot in mutex lock path
Actions:

1. Determine if lock hold time or lock frequency dominates.
2. Identify contended shared state and critical section scope.
3. Apply sharding, lock splitting, or queue redesign.
4. Validate tail-latency improvement, not just CPU percent change.

### Scenario: microbench mismatch with production
Likely causes:

- Different data distributions.
- Missing concurrency contention.
- Different NUMA/cache topology.
- Compiler flags or CPU features not matching prod.

### Scenario: expected SIMD speedup absent
Likely causes:

- Compiler failed vectorization due alias/dependency.
- Memory bandwidth bound loop.
- Misaligned/irregular access defeating wide loads.

### Scenario: AoS performance cliff
Actions:

- Convert to SoA for scan/vector-heavy kernels.
- Benchmark end-to-end to include transformation overhead.

## Observability
- CPU:
  - Utilization per core, cycles/instructions, IPC.
  - Top stacks and hotspot drift over versions.
- Memory hierarchy:
  - LLC miss rate, TLB miss metrics, bandwidth counters.
- Contention:
  - Mutex/block profile stats.
  - Queue depth and wait-time distributions.
- Regression tracking:
  - Benchmark trend dashboards.
  - Release-over-release flamegraph diffs.
- Outcome metrics:
  - Throughput, p95/p99 latency, cost per request.

## References
- Brendan Gregg, "Systems Performance" (profiling and flamegraphs).
- Intel Intrinsics Guide.
- Agner Fog optimization manuals.
- Patterson and Hennessy, SIMD and memory hierarchy references.
- Google benchmark, Go benchmarking docs, Criterion docs.
- Compiler docs for vectorization and PGO/AutoFDO.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Performance Engineering on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Performance Engineering is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Performance Engineering is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
