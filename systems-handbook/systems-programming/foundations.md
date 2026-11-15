---
type: handbook
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

## Key Questions
1. A C binary behaves differently under `-O0` and `-O2`. How do you prove this is undefined behavior instead of a compiler bug?
2. What does `volatile` guarantee in C, and why is it insufficient for cross-thread synchronization?
3. Which `std::atomic` ordering is minimal for a producer/consumer handoff, and when is `seq_cst` necessary?
4. A shared object upgrade broke an old executable without recompilation. Which ABI compatibility surfaces do you check first?
5. How does `LD_PRELOAD` interpose symbols, and what production incidents can it cause or help debug?
6. Why can a huge zero-initialized global barely change binary size but still consume runtime memory?
7. C code cannot call a C++ function due to symbol mismatch. What exact linkage fix is required?
8. How do Go's register ABI and growable goroutine stacks affect pprof stack traces and GC behavior under load?

## Mental Model
Systems code correctness is a contract between source semantics, compiler assumptions, ABI boundaries, and runtime loader behavior.

- If source triggers UB, compiler may remove or reorder logic as if that path is impossible.
- If ABI contracts are broken, binaries may compile and link but fail at runtime with silent corruption.
- If linkage and loader rules are misunderstood, symbol resolution can change behavior without source changes.

The safest operational posture:

1. Treat UB as a correctness bug, not "corner-case output."
2. Treat ABI as a compatibility interface with versioning discipline.
3. Treat build and linking artifacts as first-class debug targets.

## Control Flow / Architecture
### From source to running process
1. Preprocessor expands macros/includes.
2. Compiler parses and optimizes language IR.
3. Backend lowers to machine code.
4. Assembler emits object files with symbols/relocations.
5. Linker resolves symbols and builds executable/shared object.
6. Dynamic loader maps segments, resolves dynamic symbols (GOT/PLT), transfers control to entrypoint.

### Concurrency semantics layers
- Language memory model defines legal transformations and synchronization semantics.
- Hardware memory model defines actual load/store reorder possibilities.
- Runtime and OS provide threading primitives and scheduling.

Code that "works on x86" can still be wrong if language-level data-race or ordering rules are violated.

## Internal Mechanics
### Undefined behavior in C/C++
UB means program semantics are unconstrained after violation; compiler can assume UB never happens.

High-risk UB classes:

- Signed integer overflow.
- Null pointer dereference.
- Strict aliasing violations.
- Use-after-free.
- Data races (in C++ memory model terms).

Why UB is not just "undefined output":

- Optimizer may fold branches away, hoist loads, eliminate checks.
- Different flags/versions/targets can expose divergent behavior.

Detection tools:

```bash
# Undefined behavior checks
clang -O2 -g -fsanitize=undefined -fno-omit-frame-pointer app.c -o app_ubsan

# Address and use-after-free checks
clang -O1 -g -fsanitize=address -fno-omit-frame-pointer app.c -o app_asan
```

### C memory model and `volatile`
`volatile` tells compiler not to elide/reorder accesses to that object aggressively across sequence points. It does not provide:

- Atomic read-modify-write.
- Inter-thread ordering/happens-before guarantees.
- Cache coherence barriers.

So `volatile int ready` is not a correct thread synchronization primitive. Use atomics or mutexes.

### C++20 memory model essentials
Important relations:

- `sequenced-before`: within-thread ordering constraints.
- `synchronizes-with`: cross-thread relation via matching atomic operations.
- `happens-before`: transitive visibility relation derived from above.

`std::atomic` guarantees atomicity for its operations and ordering per memory order.

Typical producer/consumer handoff:

```cpp
std::atomic<bool> ready{false};
int payload;

// producer
payload = 42;
ready.store(true, std::memory_order_release);

// consumer
if (ready.load(std::memory_order_acquire)) {
  use(payload); // sees producer write to payload
}
```

### ABI fundamentals
ABI includes calling convention, data layout, symbol names, and binary interface rules.

System V AMD64 integer/pointer arg registers:

- RDI, RSI, RDX, RCX, R8, R9, then stack.

ABI-sensitive surfaces:

- Struct padding/alignment and field order.
- C++ name mangling and exception ABI.
- vtable layout and class changes.
- Function signature/return type changes.

C/C++ interop fix:

```cpp
extern "C" int api_function(int x);
```

### Compilation pipeline details
- Frontend: C/C++ parsing, semantic analysis, initial IR.
- Optimizer: inlining, DCE, alias-based transforms, vectorization.
- Backend: instruction selection/register allocation.
- Assembler: emits ELF relocatable object (`.o`).
- Linker: merges sections, resolves relocations/symbols, writes executable/DSO.

Useful inspection:

```bash
clang -S -emit-llvm foo.c -o foo.ll
objdump -d ./app
```

### Linking and dynamic resolution
- Static linking: symbols resolved at link time into one binary.
- Dynamic linking: runtime loader resolves external symbols via shared objects.

Key mechanisms:

- GOT: data table of resolved symbol addresses.
- PLT: call trampolines for lazy/indirect resolution.
- Weak symbols: lower-priority definitions resolved if strong symbol absent.
- `LD_PRELOAD`: preloads library to override symbol bindings.

`LD_PRELOAD` legitimate uses:

- Tracing allocations/syscalls.
- Temporary hotfix interposition.

Risks:

- Security abuse for credential interception.
- Hard-to-diagnose behavior drift in production.

Limit exported surface for DSOs:

```bash
# hide symbols by default
-fvisibility=hidden
```

### ELF format mechanics
Sections (link-time organization):

- `.text`, `.rodata`, `.data`, `.bss`, `.got`, `.plt`, debug sections.

Segments (runtime mapping):

- `PT_LOAD` entries describing memory mappings.

`.bss` vs `.data`:

- `.data`: non-zero initialized globals stored in file image.
- `.bss`: zero-initialized globals represented by size, not raw bytes in file.

Inspection commands:

```bash
readelf -h -S -l -s ./app
nm -C ./app | head
objdump -x ./app | less
```

### Go ABI and stacks
Go 1.17+ uses register ABI for many call paths, reducing call overhead.

Goroutine stacks:

- Start small (about 2 KB).
- Grow and shrink dynamically.
- GC scans stacks for pointers, so stack growth and pointer-rich frames affect GC scanning work.

Operational implications:

- Deep recursion or large stack frames can trigger stack growth churn.
- pprof traces include many runtime frames that reflect scheduler/GC interactions.

## Operational Relevance
- UB and memory-model violations explain "only in optimized prod" incidents.
- ABI drift explains "works in tests, crashes after shared library rollout" incidents.
- Linker/loader behavior explains environment-specific failures (`LD_LIBRARY_PATH`, interposition, symbol collisions).
- ELF and symbol inspection tools often shorten MTTR more than source-only debugging.

Recommended baseline in CI:

- Sanitizer build variants.
- ABI compatibility checks for public shared libraries.
- Symbol visibility discipline.

## Debugging / Failure Scenarios
### Scenario: `-O2` differs from `-O0`
1. Rebuild with UBSan/ASan.
2. Compare disassembly around suspect logic.
3. Look for UB triggers (overflow, aliasing, dangling pointers).
4. Minimize repro and confirm with sanitizer stack traces.

### Scenario: shared library upgrade breaks old binaries
Likely causes:

- Changed struct/class layout.
- Removed/renamed exported symbol.
- Calling convention/signature change.

Actions:

- Compare `nm -D` symbol sets and version scripts.
- Check ABI diff tooling output.
- Reintroduce compatibility shim or versioned symbol.

### Scenario: C/C++ interop symbol not found
Actions:

- Inspect mangled vs unmangled symbol names with `nm -C`.
- Ensure function declarations in shared headers use `extern "C"` guards for C consumers.

### Scenario: suspicious behavior only with `LD_PRELOAD`
Actions:

- Clear preload env and retest.
- Audit loaded DSOs via `/proc/<pid>/maps`.
- Restrict or sanitize preload usage in production launcher scripts.

## Observability
- Build-time:
  - Compiler warning budgets (`-Wall -Wextra -Werror` policy scope).
  - Sanitizer pass/fail rates per target.
- Runtime:
  - Crash rate by binary build ID.
  - Loader/link errors and symbol resolution failures.
- Compatibility:
  - ABI diff reports per release.
  - Exported symbol count drift.
- Performance:
  - Function-level CPU changes across compile flags/PGO profiles.

## References
- C11 draft N1570 (language semantics and UB categories).
- ISO C++20 standard memory model clauses.
- cppreference atomics and memory order documentation.
- Bryant/O'Hallaron, "Computer Systems: A Programmer's Perspective" (linking/loading chapters).
- Ian Lance Taylor, "Linkers" article series.
- ELF specification and System V ABI AMD64 supplement.
- Go compiler/runtime docs (register ABI and stacks).
- Compiler Explorer (Godbolt): https://godbolt.org/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Undefined behavior checks on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Undefined behavior checks is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Undefined behavior checks is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
