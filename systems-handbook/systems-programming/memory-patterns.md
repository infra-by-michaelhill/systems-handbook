---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - systems-programming/foundations.md
---

## Key Questions
1. RSS is 8 GB but live data is about 2 GB. How do you prove allocator fragmentation vs leak vs page cache confusion?
2. When does glibc `malloc` arena behavior increase memory footprint in highly threaded services?
3. Why can `shared_ptr` become a hot-path bottleneck, and how do you replace it safely?
4. When is a bump/arena allocator superior to general-purpose allocators, and what lifecycle constraints must hold?
5. A Go service shows 10 ms GC pauses at peak. Which runtime knobs and allocation patterns matter most first?
6. A Rust `unsafe` FFI wrapper compiles cleanly but crashes under load. What invariants must be documented and enforced manually?
7. ASan reports heap-use-after-free. How do you identify allocation, free, and reuse sites quickly?
8. When should you switch allocator (glibc -> jemalloc/tcmalloc) instead of redesigning allocation patterns?

## Mental Model
Memory performance and correctness are shaped by allocation policy, object lifetime distribution, and ownership semantics.

- General-purpose allocators optimize average workloads, not your specific lifetime graph.
- Fragmentation is a shape problem: allocation/free patterns no longer match available free chunk topology.
- Ownership models (RAII, borrow checker, GC) shift bug classes and runtime costs, not eliminate cost.

Production memory incidents usually mix two dimensions:

1. Correctness bug (UAF/double-free/overflow).
2. Performance pathology (fragmentation, allocator lock contention, GC pressure).

## Control Flow / Architecture
### Allocation paths by runtime
- C/C++ default path:
  - `malloc/new` -> allocator bins/arenas -> OS via `brk/sbrk` or `mmap`.
- C++ RAII path:
  - Allocation + deterministic destruction on scope/resource owner lifetime.
- Rust path:
  - Ownership/borrowing checked at compile time; runtime allocation through global allocator where needed.
- Go path:
  - Escape analysis decides stack vs heap; heap objects handled by concurrent GC.

### Lifecycle design choices
- Long-lived heterogeneous objects: general allocator + pooling for hotspots.
- Burst short-lived objects: arena/pool reset model.
- Shared ownership graphs: avoid cycles or introduce weak references/explicit breakpoints.

## Internal Mechanics
### glibc malloc internals (operator-relevant subset)
glibc `malloc` maintains chunks, bins, and multiple arenas to reduce global lock contention.

- Chunk metadata includes size and in-use bits.
- Bin families (fast/small/large/unsorted) organize free chunks by size classes and policies.
- Allocation source:
  - Smaller allocations often from heap expansion (`sbrk/brk` area).
  - Larger ones via `mmap` (threshold tunable; historically around 128 KB default class behavior).
- Multi-threading:
  - Per-thread/per-core-like arena assignment reduces lock contention.
  - More arenas can increase RSS due to per-arena fragmentation and retained free space.

### Fragmentation types
- Internal fragmentation:
  - Requested size < allocated size due to alignment/size class rounding.
- External fragmentation:
  - Enough total free memory exists, but not in contiguous/usable shapes.

Useful metrics and tools:

```c
#include <malloc.h>
mallinfo2();
```

and allocator-specific stats endpoints/profilers.

### jemalloc and tcmalloc behavior
Common performance advantages in multithreaded services:

- Thread-local caches reduce global lock pressure.
- Size-class allocation is optimized for fast-path locality.
- Better background reclamation and telemetry (jemalloc profiling features in many deployments).

Tradeoffs:

- Different memory retention behavior.
- Operational complexity and tuning burden.

### Arena/pool allocators
Best when object lifetimes are grouped.

Monotonic bump allocator pattern:

- Pointer increments in contiguous buffer.
- No per-object free.
- Whole arena reset/free at phase boundary.

Tradeoff:

- Extremely fast allocation.
- Cannot reclaim arbitrary object early.
- Requires strict lifetime domain discipline.

### C++ RAII ownership costs
RAII gives deterministic cleanup and exception safety patterns when used correctly.

- `unique_ptr`:
  - Single owner, near-zero abstraction overhead.
- `shared_ptr`:
  - Heap-allocated control block holds the atomic refcount; every copy and destructor issues an atomic increment or decrement.
  - Cost is the atomic RMW on the control block, not the pointer copy itself. On x86 this is a `lock xadd`; on ARM it is a load-exclusive/store-exclusive loop. Both are expensive under contention because they serialize on the cache line holding the control block.
  - Pathological pattern: a hot path that copies a `shared_ptr` into each request context causes the control block cache line to bounce between cores.

Pitfalls:

- Reference cycles causing leaks.
- Capturing `shared_ptr` in long-lived callbacks unintentionally extending lifetimes.

### Rust ownership and `unsafe`
Borrow checker prevents many classes statically:

- Use-after-free.
- Double free.
- Data races in safe code.

`unsafe` reintroduces manual proof obligations:

- Pointer validity and alignment.
- Aliasing rules.
- Lifetime guarantees across FFI boundaries.
- Thread-safety invariants for shared mutable state.

### Go GC and escape analysis
Go uses concurrent tri-color mark/sweep with barriers and short stop-the-world phases for key transitions.

Key levers:

- Reduce allocation rate in hot paths.
- Avoid unnecessary escapes to heap.
- Tune `GOGC` for heap growth vs GC frequency.

`GOGC` higher value:

- Less frequent GC, higher memory usage.

`GOGC` lower value:

- More frequent GC, lower memory footprint.

### Memory bug classes and detection
- Heap UAF.
- Heap/stack overflow.
- Double free.
- Uninitialized reads.
- Format string misuse.

Tooling:

- ASan: fast crash localization for spatial/temporal errors.
- UBSan: undefined behavior checks.
- Valgrind/Memcheck: slower deep dynamic checks.

## Operational Relevance
- Memory path dominates both stability and tail latency in many infra services.
- Fragmentation can mimic leaks and trigger OOM kills despite moderate live set.
- Ownership decisions (`shared_ptr`, GC-heavy design) materially affect CPU and latency under load.
- Runtime memory observability must be part of service SLO operations, not postmortem-only tooling.

Practical commands:

```bash
# Process memory breakdown
cat /proc/<pid>/smaps_rollup

# Heap profile (Go)
go tool pprof http://host:port/debug/pprof/heap

# Allocation hotspots (jemalloc, if enabled)
MALLOC_CONF=prof:true ...
```

## Debugging / Failure Scenarios
### Scenario: high RSS, low live objects
1. Validate true leak vs fragmentation vs file cache.
2. Compare allocator stats to object-level metrics.
3. Inspect thread count and arena behavior.
4. Run A/B with alternative allocator if safe.
5. Consider pooling/arena for churn-heavy lifetimes.

### Scenario: `shared_ptr` overhead in hot path
Symptoms:

- CPU in atomic refcount ops.
- Lock contention around ownership handoff.

Mitigations:

- Replace with `unique_ptr` + explicit transfer.
- Use intrusive/shared ownership only where semantically required.
- Introduce object pools when lifetime shape allows.

### Scenario: Go GC pause spikes
Actions:

1. Inspect `pprof` heap/allocation profiles.
2. Remove transient allocations in tight loops.
3. Adjust `GOGC` and verify memory budget impact.
4. Investigate large pointer-rich structures increasing mark cost.

### Scenario: ASan UAF crash
Process:

1. Read ASan report for allocation/free stacks and violating access site.
2. Build object lifetime graph from those frames.
3. Identify stale pointer ownership edge.
4. Add regression test and sanitizer CI gate.

### Scenario: Rust unsafe FFI corruption
Actions:

- Audit unsafe contract docs against C side expectations.
- Check alignment, mutability aliasing, and lifetimes.
- Add Miri/fuzz/sanitized C harness tests where possible.

## Observability
- Process memory:
  - RSS, anon/file split, resident growth rate.
  - OOM kill count and near-OOM pressure signals.
- Allocator telemetry:
  - Allocation size histograms.
  - Arena/cache stats and fragmentation indicators.
- Runtime telemetry:
  - Go: heap size, allocation rate, GC pause percentiles, STW time.
  - C++: allocator-specific stats and heap profile samples.
- Correctness signals:
  - Sanitizer failure rate in CI/nightly.
  - Crash signatures by bug class (UAF, overflow, double free).

## References
- glibc malloc source and malloc tunables documentation.
- jemalloc documentation: https://jemalloc.net/
- tcmalloc documentation (gperftools / google tcmalloc docs).
- Jones, Hosking, Moss. "The Garbage Collection Handbook".
- Rust reference and Rustonomicon (ownership and unsafe).
- Go GC guide and runtime docs: https://go.dev/doc/gc-guide
- Valgrind Memcheck manual.
- Clang AddressSanitizer and UndefinedBehaviorSanitizer docs.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Process memory breakdown on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Process memory breakdown is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Process memory breakdown is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
