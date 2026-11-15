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
1. A lock-free structure passes x86 tests but fails on ARM. Which memory ordering assumptions are likely wrong?
2. What is ABA in CAS-based structures, and when do tagged pointers or hazard pointers become mandatory?
3. When is `memory_order_relaxed` safe, and what visibility guarantees are you explicitly giving up?
4. Why is `acquire/release` typically cheaper than `seq_cst`, and how does architecture influence this cost gap?
5. In Go, is sharing a plain integer across goroutines without synchronization a data race even if writes are rare?
6. Why are atomics alone insufficient for memory reclamation in lock-free queues?
7. How do Rust `Send` and `Sync` bounds prevent classes of concurrency bugs before runtime?
8. Why is double-checked locking incorrect without proper atomics, and what is the correct pattern?

## Mental Model
Concurrency correctness is about ordering and visibility, not just atomic read/write.

- Atomicity answers "is this operation indivisible?"
- Memory ordering answers "when do other threads observe effects?"
- Reclamation answers "when is old memory safe to reuse?"

Lock-free does not imply faster or simpler.

- Under contention, lock-free loops can livelock and burn CPU.
- Correct reclamation is often harder than synchronization itself.

## Control Flow / Architecture
### Layered model
1. Hardware memory model:
   - x86 TSO (stronger ordering), ARM/RISC-V weaker ordering.
2. Language memory model:
   - C++ atomics and order constraints define portable correctness.
3. Library/runtime primitives:
   - Mutexes, channels, atomics, lock-free containers.

Operational cost anchors:
- uncontended mutex lock/unlock is usually on the order of tens of nanoseconds
- uncontended CAS is also on the order of a few to low tens of nanoseconds
- once contention forces a futex-style sleep/wake or scheduler handoff, costs jump into the microsecond range

That jump is why "just a little contention" can dominate the design.

### Happens-before construction
Common construction mechanisms:

- Mutex unlock -> subsequent lock.
- Release store -> acquire load on same atomic.
- Channel send -> corresponding receive (Go model).

Without happens-before, concurrent conflicting access is a data race and behavior is undefined or invalid per language model.

## Internal Mechanics
### Hardware ordering and portability
- x86 TSO hides many weak-order bugs via stronger defaults.
- ARM/RISC-V allow reorderings that reveal missing fences/order semantics.

If code depends on accidental x86 ordering, ARM production rollouts often expose latent bugs.

### C++20 atomic memory orders
- `memory_order_relaxed`:
  - Atomicity only, no inter-thread ordering guarantees.
- `memory_order_acquire`:
  - Prevents following memory ops from moving before load.
- `memory_order_release`:
  - Prevents prior memory ops from moving after store.
- `memory_order_seq_cst`:
  - Strong global ordering constraints, usually highest cost.

Common safe pattern:

```cpp
std::atomic<Node*> head;

void publish(Node* n) {
  n->value = 123;
  head.store(n, std::memory_order_release);
}

Node* consume() {
  Node* n = head.load(std::memory_order_acquire);
  return n;
}
```

### CAS and ABA
CAS checks expected value then swaps atomically.

- `compare_exchange_weak` may spuriously fail (use loop).
- `compare_exchange_strong` avoids spurious failure but can be heavier.

ABA problem:

- Pointer changes A -> B -> A.
- CAS sees A and succeeds, missing logical mutation history.

Mitigations:

- Tagged/versioned pointers.
- Hazard pointers + robust reclamation discipline.
- Epoch-based reclamation where latency model permits.

False-sharing anchor:
- cache lines are typically `64 B`
- two hot atomics on the same line can make independent counters behave like one contended lock

If throughput degrades super-linearly as core count rises, suspect false sharing before assuming the algorithm itself is wrong.

### Lock-free queue reality (Michael-Scott class)
- Enqueue/dequeue use CAS on head/tail pointers.
- Progress guarantees are usually lock-free, not wait-free.
- High contention can cause repeated CAS failures and throughput collapse.

Decision boundary:
- prefer mutexes/channels when critical sections are short and the correctness surface matters more than squeezing the last few microseconds
- reach for lock-free only when contention, tail latency, or scheduler interaction justify the extra reclamation and testing complexity
- spinlocks are only sensible when the expected hold time is shorter than a sleep/wake round trip; once wait times approach microseconds, spinning often wastes cores instead of buying latency

Use lock-free when:

- Contention profile and latency goals justify complexity.
- Reclamation strategy is designed and tested.

### Hazard pointers and epoch reclamation
Hazard pointers:

- Thread declares currently accessed nodes.
- Reclaimer cannot free nodes visible in hazard set.
- Safe but bookkeeping overhead can be high.

Epoch-based reclamation:

- Defers frees until all active threads pass epoch boundary.
- Lower per-access overhead, can delay memory reclamation under stalled threads.

### Go memory model essentials
Happens-before examples:

- Goroutine start synchronization rules.
- Channel send happens-before corresponding receive.
- `Mutex.Unlock` happens-before next successful `Mutex.Lock`.
- Atomic operations provide ordering per function semantics.

Not guaranteed without synchronization:

- Visibility of shared variable writes across goroutines.

So plain shared integers without sync are data races even if "usually okay" in tests.

### Rust concurrency guarantees
- `Send`: safe to transfer ownership across threads.
- `Sync`: safe to reference from multiple threads.

Safe Rust forbids data races by type system constraints.

Common shared-state pattern:

```rust
use std::sync::{Arc, Mutex};
let state = Arc::new(Mutex::new(0));
```

For higher performance, crates like `crossbeam` provide advanced lock-free and channel primitives with explicit tradeoffs.

### Common failure modes
- Data races (unordered conflicting accesses).
- TOCTOU check-then-act bugs.
- Incorrect double-checked locking without proper atomics.
- Benign race assumptions that become malignant after compiler/hardware change.

Correct DCL pattern requires atomic pointer publication with acquire/release and one-time init guard discipline.

## Operational Relevance
- Cross-architecture correctness is now mandatory in mixed ARM/x86 fleets.
- Memory-order mistakes create rare, high-severity incidents that are hard to reproduce.
- Lock-free structures can improve tail latency, but only when contention and reclamation are engineered explicitly.
- For most production code, mutex/channel clarity beats bespoke atomic protocols.

Practical diagnostics:

```bash
# C/C++ thread race detection
clang -fsanitize=thread ...

# Go race detector
go test -race ./...

# False sharing / cacheline contention
perf c2c record -p <pid>
perf c2c report
```

## Debugging / Failure Scenarios
### Scenario: works on x86, fails on ARM
1. Audit atomic operations and memory orders.
2. Identify assumptions of implicit ordering.
3. Reproduce with stress tests on weakly ordered hardware or emulation.
4. Strengthen ordering minimally and benchmark.

### Scenario: lock-free queue memory corruption
Likely causes:

- Reclamation without hazard/epoch protocol.
- ABA on pointer CAS.
- Missing acquire/release edges.

### Scenario: Go race detector reports shared int access
Actions:

- Replace raw shared variable with channel/mutex/atomic pattern.
- Ensure both read and write sides are synchronized.

### Scenario: high CPU with low throughput in lock-free path
Likely causes:

- CAS retry storm under contention.
- False sharing on atomic hot variables.

Mitigations:

- Backoff strategy.
- Sharding/partitioning.
- Switch to lock-based design where contention pattern favors it.

### Scenario: 100% CPU with no progress
Likely causes:

- deadlock from lock-order inversion
- livelock from retry loops continually losing CAS races
- spinlocks held too long for the contention profile

First checks:
- thread dump or stack sample to see who owns or waits on the hot locks
- `perf top` / `perf record` to confirm whether time is burning in spin or retry code
- TSAN or race detector output from the closest reproducible test

## Observability
- Synchronization contention:
  - Mutex wait time, lock hold duration.
  - CAS failure/retry rates for lock-free structures.
- Correctness signals:
  - Race detector/sanitizer findings in CI/staging.
  - Architecture-specific crash signatures.
- Latency impact:
  - Tail latency correlation with contention counters.
  - Throughput vs core count scaling curve.
- Memory reclamation:
  - Retired-but-not-freed node counts.
  - Epoch lag/hazard set growth.

## References
- C++ atomics and memory ordering reference (cppreference).
- Go memory model: https://go.dev/ref/mem
- Herlihy and Shavit, "The Art of Multiprocessor Programming".
- McKenney, "Is Parallel Programming Hard, And, If So, What Can You Do About It?"
- Michael and Scott lock-free queue paper.
- Preshing memory ordering articles.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from C/C++ thread race detection on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where C/C++ thread race detection is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where C/C++ thread race detection is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
