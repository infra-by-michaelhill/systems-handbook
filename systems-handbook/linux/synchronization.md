---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - linux/foundations.md
---

# Synchronization

## Key Questions
Questions this page equips you to answer:

1. Why can code that is correct on x86 fail on ARM without explicit acquire/release ordering?
2. What is the exact point where a pthread mutex transitions from fast userspace CAS to a kernel `futex()` sleep/wake path?
3. How do you choose between spinlock, mutex, rwlock, RCU, and lock-free structures for a latency-critical hot path?
4. Why does CAS-based code still fail under ABA, and what reclamation strategy fixes it safely?
5. How does `SO_REUSEPORT`-style work partitioning interact with lock contention and false sharing in multi-core services?
6. How do you confirm a tail-latency spike is lock contention versus scheduler starvation versus cache-line ping-pong?
7. How does RCU deliver near-zero read-side cost, and what operational failures show up when grace periods stall?
8. When should you use condition variables, semaphores, or lock-free queues for producer-consumer pipelines?
9. Why can false sharing cause 10x-100x regressions even when no lock is contended?
10. How do you debug priority inversion in mixed real-time and best-effort thread pools?

## Mental Model
Synchronization is not one problem. It is four separate problems:

1. Ordering: ensure one core observes writes in the sequence your algorithm needs.
2. Exclusion: ensure only safe combinations of threads update shared state.
3. Coordination: block/wake threads efficiently when work or capacity changes.
4. Reclamation: free shared memory only when no reader can still access it.

Most production failures come from optimizing one axis (for example lock overhead) while violating another (for example memory ordering or safe reclamation).

## Control Flow / Architecture
Typical flow in high-throughput systems:

1. Fast path uses atomics or uncontended lock acquisition in userspace.
2. If contention appears, threads either spin briefly or block in kernel (`futex`, semaphore, rwsem).
3. Wakeup path returns ownership to waiting thread(s), then memory ordering guarantees make updates visible.
4. Read-heavy structures may bypass locks entirely with RCU or lock-free reads.
5. Background maintenance (grace periods, deferred frees, compaction) resolves lifecycle and fairness concerns.

Design pattern:

1. Keep critical section small and data-local.
2. Use the weakest memory ordering that is still correct.
3. Separate read-mostly paths from write/update paths.
4. Instrument contention continuously.

## Internal Mechanics
### 1) Memory ordering and CPU guarantees
Reordering sources:

- CPU can retire and expose memory operations out of source order.
- Compiler can reorder operations unless constrained by atomic semantics or barriers.

Architecture differences:

- x86-64 is TSO (Total Store Order): load->load and store->store order is preserved, but a later load may observe before an earlier store to a different address (store-buffer effect).
- ARM is weaker and requires explicit barriers for many patterns that appear to work on x86.

Barrier examples:

- x86: `mfence`, `lfence`, `sfence` (often implied by locked atomics where relevant).
- ARM: `dmb`, `dsb`.

C11/C++ atomics:

- `memory_order_relaxed`: atomicity only, no inter-thread ordering.
- `memory_order_acquire`: no following read/write may move before the acquire.
- `memory_order_release`: no prior read/write may move after the release.
- `memory_order_acq_rel`: both directions for read-modify-write.
- `memory_order_seq_cst`: strongest global order, simplest to reason about, typically highest fence cost.

Practical rule:

- Use acquire/release pairs for most lock-free queues/states.
- Use `relaxed` only when you have proven no ordering dependency.

Compiler barriers:

- GNU inline asm barrier: `asm volatile("" ::: "memory")`
- C++ barrier-only primitive: `std::atomic_signal_fence(...)`

### 2) Atomic operations
Core operations:

- CAS (compare-and-swap):
  - GCC builtins: `__sync_bool_compare_and_swap`, `__atomic_compare_exchange_n`
  - C++: `std::atomic<T>::compare_exchange_strong/weak`
- Fetch-add/fetch-or:
  - GCC: `__atomic_fetch_add`, `__atomic_fetch_or`
  - C++: `std::atomic<T>::fetch_add`

CAS details:

- `compare_exchange_weak` can fail spuriously and should be used in loops.
- `compare_exchange_strong` has stricter success behavior but can be slower on some architectures.

ARM LL/SC model:

- `LDXR`/`STXR` style load-linked/store-conditional underlies atomic loops.
- Contention causes repeated SC failures, which changes performance profile versus x86 CAS.

ABA problem:

- Pointer changes A->B->A can make CAS succeed while logical state changed.
- Mitigations:
  - version-tagged/stamped pointers,
  - hazard pointers,
  - epoch-based reclamation.

### 3) Spinlocks
Spinlocks busy-wait until ownership is released.

Best use:

- Very short critical sections (typically < 1 us).
- Contexts where sleeping is illegal (interrupt/low-level kernel paths).

Types:

- Ticket lock: FIFO fairness by ticket numbering.
- MCS lock: each waiter spins on local memory, reducing cache-line bouncing under high core counts.

Pitfalls:

- Burns CPU while waiting.
- Priority inversion when low-priority owner is preempted.
- Severe NUMA cost when many remote sockets spin on shared ownership state.

Decision boundary:

- Spinlocks beat mutexes when expected hold time is less than context-switch + wakeup overhead.

### 4) Mutex (pthreads and kernel)
pthread mutex:

- Uncontended fast path is typically a single atomic transition and often lands around the few-tens-of-nanoseconds class on modern CPUs.
- Contended path blocks with `futex(FUTEX_WAIT...)` and wakes with `FUTEX_WAKE`, pushing cost into the low-microseconds class or worse once scheduler delay is included.

Common types:

- `PTHREAD_MUTEX_NORMAL`
- `PTHREAD_MUTEX_ERRORCHECK`
- `PTHREAD_MUTEX_RECURSIVE`

Kernel `struct mutex`:

- Sleepable lock, not valid in hard interrupt context.
- Lockdep/debug checks catch misuse in debug kernels.

Priority inversion handling:

- PI mutex/futex variants propagate waiter priority to lock owner to prevent unbounded inversion.

### 5) Futex deep dive
Futex model:

1. Fast path: atomic CAS on shared 32-bit word in userspace, no syscall.
2. Slow path: on contention, thread executes `futex(FUTEX_WAIT...)`.
3. Unlock path wakes one or more waiters via `futex(FUTEX_WAKE...)`.

Performance implication:

- Uncontended mutexes are near-atomic cost.
- Contended mutexes pay scheduler and kernel wakeup latency.
- This is why a lock that looks "cheap" in a microbenchmark can become a p99 problem as soon as it starts sleeping instead of spinning.

Variants:

- `FUTEX_WAIT_PRIVATE` / `FUTEX_WAKE_PRIVATE`: process-local optimization (`FUTEX_PRIVATE_FLAG`).
- `FUTEX_REQUEUE` / `FUTEX_CMP_REQUEUE`: move waiters between futexes (core to condvar design).
- PI futex (`FUTEX_LOCK_PI`, etc.) for priority inheritance.

Robust futexes:

- Thread registers robust list with kernel.
- If owner exits while holding lock, waiter sees owner-death state (`EOWNERDEAD`) and must repair protected state.

Cross-process placement:

- Futex word must be shared in mapped memory (`shm`, `memfd`, shared file mapping).
- Use stable offsets within shared region; raw virtual addresses differ per process.

### 6) RCU (Read-Copy-Update)
RCU separates read and update costs:

1. Readers enter `rcu_read_lock()` and read without writer lock contention.
2. Writer creates new version and publishes pointer atomically.
3. Old version is reclaimed only after grace period confirms pre-existing readers are gone.

Key APIs:

- `rcu_read_lock()` / `rcu_read_unlock()`
- `call_rcu()` (deferred callback)
- `synchronize_rcu()` (blocking wait for grace period)

Where used:

- Kernel routing tables, task lists, module structures, and many read-mostly indexes.
- Userspace equivalents via `liburcu`.

Tradeoff:

- Read path is extremely cheap.
- Writes pay grace-period latency and reclamation complexity.

### 7) Reader-writer locks
`pthread_rwlock` and kernel `rwsem` allow many readers or one writer.

Good fit:

- Read-heavy data with infrequent writes.

Risks:

- Writer starvation under reader-biased policy.
- Writer-prefer policies reduce starvation but can hurt read latency under write bursts.

Guideline:

- Use rwlock only when read concurrency is materially beneficial and write frequency is low.

### 8) Condition variables
Condition variables coordinate state changes, not ownership.

Behavior:

- `pthread_cond_wait()` atomically releases mutex and sleeps.
- Wakeup requires re-acquiring mutex.
- Spurious wakeups occur by design.

Correct pattern:

```c
pthread_mutex_lock(&m);
while (!ready) {
    pthread_cond_wait(&cv, &m);
}
/* consume ready state */
pthread_mutex_unlock(&m);
```

Implementation note:

- Typical glibc condvar paths use futex wait/requeue patterns.

### 9) Semaphores
Semaphores represent available permits.

Types:

- Counting semaphore: allow N concurrent holders.
- Binary semaphore: 0/1 signaling primitive.

Difference from mutex:

- Semaphore does not enforce owner identity; any thread can `sem_post`.

Use cases:

- Producer-consumer queues, connection pools, rate limiting tokens.

### 10) Lock-free data structures
Common patterns:

- Michael-Scott queue: lock-free MPMC queue using CAS on head/tail links.
- Treiber stack: lock-free stack, simple but ABA-prone.
- SPSC ring buffer: one producer/one consumer with memory barriers and index discipline, usually without atomic read-modify-write operations; widely used in DPDK and high-rate telemetry paths.

Memory reclamation:

- Hazard pointers: per-thread protected pointers prevent premature free.
- Epoch-based reclamation: defer frees until no thread remains in prior epoch.

Without reclamation discipline, lock-free code becomes use-after-free code.

### 11) False sharing
False sharing occurs when independent variables share one cache line and are written by different cores.

Impact:

- Cache-line ping-pong across cores/sockets, often producing large latency and throughput collapse.

Mitigation:

- Align and pad hot counters/flags to cache line boundaries (`alignas(64)`, `__cacheline_aligned`).
- Partition per-core/per-NUMA-node and aggregate later.

Detection:

```bash
perf c2c record -a -- sleep 10
perf c2c report --stdio
```

### 12) Kernel synchronization primitives (reference)
- `spinlock_t`: spinning lock; must not sleep while held.
- `mutex`: sleepable mutual exclusion; not for hard IRQ context.
- `rwsem`: sleepable reader-writer semaphore.
- `completion`: one-shot wait/notify for event completion.
- `seqlock`/seqcount: readers retry on writer progress, excellent for small read-mostly scalar sets.
- `atomic_t` / `atomic64_t`: kernel atomic wrappers with explicit ordering APIs.

### 13) Performance comparison (approximate)
Numbers below are order-of-magnitude guidance; CPU generation, NUMA topology, and contention patterns dominate real results.

| Mechanism | Uncontended cost | Contended cost | Use case |
|---|---|---|---|
| Spinlock | ~2-5 ns | wastes CPU | ISR or <1 us critical section |
| Futex/mutex | ~20-50 ns | ~1-5 us | General-purpose blocking synchronization |
| RCU read side | ~0-2 ns | N/A | Read-heavy shared kernel data |
| CAS (atomic) | ~5 ns | retries/backoff | Counter, single-word state transitions |
| SPSC ring buffer | ~1-3 ns | N/A | One producer/one consumer queue |

## Operational Relevance
- AI inference/training services: queue handoff design determines whether model-serving threads block or stay CPU-resident.
- HPC and quant: tail latency is often lock contention plus cross-socket coherence traffic, not raw compute shortage.
- GPU platforms: scheduler and runtime coordination threads can deadlock or jitter when mutex/condvar policy is wrong.
- Distributed systems: one noisy lock in a metadata service can cascade into global timeout storms.

In practice, synchronization choices are architecture decisions, not implementation details.

## Debugging / Failure Scenarios
### 1) High tail latency from lock contention
Goal: prove contention hot locks and measure wait time.

```bash
perf lock record -p <pid> -- sleep 20
perf lock report
perf stat -p <pid> -e context-switches,cpu-migrations,cache-misses -- sleep 20
```

If `perf lock` is unavailable in environment, use userspace probes (`bpftrace`/uprobes) around lock wrappers.

### 2) Process appears CPU-bound but throughput is flat
Goal: detect spin-wait and false sharing.

```bash
perf top -p <pid>
perf c2c record -p <pid> -- sleep 15
perf c2c report --stdio
```

Signs:

- Large cycles in spin loops.
- Heavy HITM (modified-line transfer) between cores on shared cache lines.

### 3) Threads blocked in mutex/condvar unexpectedly
Goal: verify futex wait behavior and wakeup paths.

```bash
strace -f -tt -e futex -p <pid>
cat /proc/<pid>/status | rg 'State|Threads|voluntary_ctxt_switches|nonvoluntary_ctxt_switches'
```

If wakeups are missing, inspect condition predicate logic and ensure wait loop uses `while`, not `if`.

### 4) RCU stall or delayed reclamation in kernel path
Goal: confirm grace-period delays and identify long readers.

```bash
dmesg | rg -i 'rcu|stall'
cat /sys/kernel/debug/rcu/rcu_pending 2>/dev/null || true
```

Long non-preemptible readers or CPU starvation can delay grace periods and retain old versions unexpectedly.

### 5) Priority inversion under mixed-priority workloads
Goal: detect high-priority waiters blocked by low-priority owners.

```bash
chrt -p <pid>
perf sched record -p <pid> -- sleep 15
perf sched latency
```

Use PI mutex/futex for critical lock paths in real-time-sensitive components.

## Observability
Useful continuous signals:

1. Lock wait distributions (not only averages).
2. Context-switch rate and runqueue latency by thread pool.
3. Cache-to-cache transfer and false-sharing indicators.
4. Futex syscall rate (`FUTEX_WAIT`, `FUTEX_WAKE`) and wakeup latency.
5. RCU grace-period and callback backlog for kernel-intensive hosts.

Useful commands:

```bash
perf lock report
perf c2c report --stdio
perf sched latency
perf stat -e context-switches,cpu-migrations,cache-misses,LLC-load-misses -p <pid> -- sleep 10
cat /proc/<pid>/sched
cat /proc/<pid>/status
```

For user-space lock hotspots in production, combine `perf` call graphs with targeted `bpftrace` histograms around mutex/futex wrappers.

## References
- Ulrich Drepper, Futexes Are Tricky: https://www.akkadia.org/drepper/futex.pdf
- Kernel RCU documentation (Paul E. McKenney and contributors): https://docs.kernel.org/RCU/index.html
- LKMM (Linux Kernel Memory Model) docs: https://docs.kernel.org/dev-tools/lkmm/index.html
- LKMM ordering guide: https://docs.kernel.org/dev-tools/lkmm/docs/ordering.html
- Preshing on Programming, acquire/release semantics: https://preshing.com/20120913/acquire-and-release-semantics/
- Preshing on Programming, acquire/release fences: https://preshing.com/20130922/acquire-and-release-fences/
- `futex(2)` man page: https://man7.org/linux/man-pages/man2/futex.2.html
- `pthread_mutex_init(3)` man page: https://man7.org/linux/man-pages/man3/pthread_mutex_init.3.html
- `pthread_rwlock_init(3p)` man page: https://man7.org/linux/man-pages/man3/pthread_rwlock_init.3p.html
- `sem_init(3)` man page: https://man7.org/linux/man-pages/man3/sem_init.3.html
- `perf-c2c(1)` man page: https://man7.org/linux/man-pages/man1/perf-c2c.1.html
- DPDK ring library documentation: https://doc.dpdk.org/guides/prog_guide/ring_lib.html
- CppCon lock-free talks (search): https://www.youtube.com/results?search_query=CppCon+lock-free+programming
- CPPNOW lock-free talks (search): https://www.youtube.com/results?search_query=CPPNOW+lock-free+programming

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Synchronization on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Synchronization is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Synchronization is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
