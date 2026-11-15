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
1. TSan reports a race that only appears under high load. How do you build a deterministic repro path and validate the fix?
2. A fuzzer finds a crash. How do you minimize input, classify bug type, and decide exploit severity quickly?
3. ASan is too expensive for prod always-on. Which lower-overhead production options still provide useful memory fault signal?
4. A Bazel build remains 30 minutes despite remote cache. Which cache-miss causes are most common in practice?
5. `go pprof` shows large time in `runtime.mallocgc`. Is this allocator overhead or symptom of higher-level object churn?
6. When should you prefer `rr` over conventional debugger attachment for concurrency failures?
7. Why do static analyzers miss some runtime bugs but still provide high ROI in systems codebases?
8. How do you sequence sanitizer jobs in CI to maximize bug finding without exploding pipeline time?

## Mental Model
Tooling is a layered assurance pipeline.

- Build system: deterministic artifact graph and dependency control.
- Static analysis: cheap broad bug surface checks.
- Sanitizers/dynamic analysis: runtime correctness checks with overhead.
- Fuzzing: input-space exploration over time.
- Debuggers/tracing: root-cause extraction for concrete incidents.

No single tool catches all bug classes. Reliability comes from complementary coverage and repeatable workflows.

## Control Flow / Architecture
### Build systems as dependency graph engines
- Make:
  - Timestamp-based rule execution.
  - Simple and transparent, weaker hermeticity.
- CMake:
  - Generator for backend build systems; target-based semantics matter.
- Bazel:
  - Hermetic graph with explicit inputs/outputs and cacheability.

Monorepo behavior depends on graph quality (fine-grained deps, reproducible actions, stable toolchains).

### Typical assurance pipeline
1. Fast compile + lint/static checks on every change.
2. Sanitizer matrix in CI/nightly.
3. Continuous fuzzing with corpus persistence.
4. Performance regression checks for hot binaries.
5. Incident debugging workflow with core dumps and replay where possible.

## Internal Mechanics
### Build system mechanics and pitfalls
Make:

- `-j` parallelism speeds builds but requires accurate dependencies.
- Missing deps cause flaky incremental builds.

CMake:

- Prefer target-scoped declarations (`target_link_libraries`, include dirs, compile defs).
- Global commands (`link_libraries`) often cause hidden coupling.

Bazel:

- Remote cache hit requires identical action key (inputs, env, toolchain, flags).
- Common miss causes:
  - Non-hermetic tools reading host state/time.
  - Unstable generated files.
  - Inconsistent compiler flags/toolchains.

### Sanitizers (practical matrix)
- ASan:
  - Heap/stack/global overflows, UAF.
  - Moderate overhead (~2x class).
- UBSan:
  - UB classes (overflow, invalid casts/alignment, etc).
- TSan:
  - Data races, high overhead.
- MSan:
  - Uninitialized reads. Requires that every library linked into the binary is also MSan-instrumented; a single uninstrumented dependency (including glibc in many configurations) produces false positives or silent false negatives. In practice this means maintaining a fully instrumented build of all dependencies, which is high-friction and is why MSan sees less CI use than ASan or TSan.

Run separately; combining all often impractical.

Example build flags:

```bash
# ASan + UBSan example
clang -O1 -g -fsanitize=address,undefined -fno-omit-frame-pointer ...
```

### Static analysis scope
- `clang-tidy`, `cppcheck`, commercial interprocedural tools, `go vet`, `staticcheck`.

Best at:

- API misuse patterns.
- Nullability and basic flow defects.
- Style and unsafe construct detection.

Weak at:

- Runtime environment-dependent failures.
- Precise race timing.
- Complex heap temporal bugs requiring execution context.

### Fuzzing mechanics
- libFuzzer:
  - In-process, coverage-guided, fast iteration.
- AFL++:
  - Fork model, broader isolation, slower per test.
- Go fuzzing:
  - Native `go test -fuzz` integration.

Operational requirements:

- Corpus curation and minimization.
- Crash deduplication by stack/input signature.
- Regression tests for each fixed finding.

### Debugger and replay tooling
- `gdb`/`lldb`:
  - Breakpoints, watchpoints, thread inspection, core analysis.
- `dlv`:
  - Go runtime/goroutine-aware debugging.
- `rr`:
  - Record/replay deterministic timeline for many nondeterministic bugs.

Core dump workflow:

1. Capture with symbols/build-id matching.
2. Rehydrate exact binary and debug symbols.
3. Inspect threads, stacks, registers, memory around fault.

### Dynamic analysis and tracing
- `strace`/`ltrace`: syscall/library call tracing (high overhead, targeted use).
- Valgrind/Memcheck: deep memory diagnostics, very high overhead.
- `heaptrack`: allocation profile with stack traces.
- `perf mem`: memory access hotspot insight.
- USDT + bpftrace: low-overhead production probes for targeted internals.
- Go `runtime/trace`, Rust `tracing`: structured runtime diagnostics.

### CI/CD patterns for systems code
- Per-PR fast lane:
  - compile, unit tests, lint/static.
- Nightly heavy lane:
  - sanitizer suites, fuzz budget, integration stress.
- Performance lane:
  - benchmark thresholds with noise controls.
- Architecture lane:
  - cross-compile and run on target arch/emulation to catch portability regressions.

## Operational Relevance
- Tooling quality determines mean-time-to-detect and mean-time-to-root-cause.
- Deterministic build and symbol pipelines are prerequisites for trustworthy debugging.
- Continuous fuzzing and sanitizer coverage catch classes of bugs before production.
- Traceability from crash -> commit -> test prevents repeat incidents.

Useful commands:

```bash
# C/C++ core analysis
gdb ./bin core

# Go profile capture
go test -run=NONE -bench=. -cpuprofile=cpu.out

go tool pprof cpu.out

# Race detection
TSAN_OPTIONS="halt_on_error=1" ctest -R race
```

## Debugging / Failure Scenarios
### Scenario: TSan race only at high load
1. Reduce workload to minimal concurrent reproducer.
2. Add deterministic scheduling pressure (cpu pinning, stress loops).
3. Use `rr` when feasible to replay timeline.
4. Fix synchronization edge, then verify with repeated stress + TSan.

### Scenario: fuzzer crash triage
1. Minimize input with built-in minimizer tools.
2. Reproduce under ASan/UBSan for rich diagnostics.
3. Classify bug class (OOB, UAF, integer overflow, parser logic).
4. Assess exploitability and blast radius.
5. Add regression corpus entry and test.

### Scenario: Bazel cache not effective
Likely causes:

- Non-hermetic actions.
- Env var/toolchain drift.
- Timestamp/non-deterministic generated artifacts.

Actions:

- Inspect action cache keys and differences.
- Remove undeclared inputs.
- Standardize toolchain containerization.

### Scenario: `runtime.mallocgc` hotspot in Go
Likely causes:

- Excess short-lived allocations.
- Boxing/interface conversions and escape-induced heap churn.

Actions:

- Heap + alloc profiles to find allocation sites.
- Reduce allocations via pooling/value types/reuse.
- Re-run with realistic traffic profile.

## Observability
- Build pipeline:
  - Cache hit rate, build duration by target, flaky target count.
- Quality gates:
  - Static analysis issue trend.
  - Sanitizer failure counts by class.
  - Fuzz crash discovery and fix SLA.
- Runtime debugging readiness:
  - Core dump availability and symbolization success rate.
  - Trace/probe overhead and sampling budgets.
- Performance regression:
  - Benchmark delta dashboards with confidence bounds.
  - Release-to-release p95/p99 resource usage shifts.

## References
- Clang/LLVM sanitizer docs.
- libFuzzer docs and OSS-Fuzz best practices.
- AFL++ documentation.
- Bazel documentation and remote caching guides.
- Modern CMake references and official docs.
- Matloff and Salzman, "The Art of Debugging".
- Brendan Gregg, "BPF Performance Tools" (USDT chapters).
- Go `pprof`, `runtime/trace`, and `delve` documentation.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from ASan + UBSan example on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where ASan + UBSan example is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where ASan + UBSan example is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
