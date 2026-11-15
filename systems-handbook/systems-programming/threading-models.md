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
1. A Go service has 50k goroutines and rising memory. How do you confirm a goroutine leak and isolate the creation path?
2. A tokio service stops making progress while CPU is low. Is the executor blocked by sync I/O or a non-yielding task?
3. Why does calling blocking code in async context starve unrelated tasks, and when should `spawn_blocking` be mandatory?
4. A pthread pool sized to CPU count underperforms for I/O-heavy work. How do you size by blocking factor?
5. When does work-stealing hurt NUMA-sensitive workloads compared to thread-per-core designs?
6. What does `runtime.LockOSThread()` change in Go, and when is it required for cgo/thread-affine APIs?
7. Why is POSIX thread cancellation dangerous in systems code with shared state?
8. How do you choose between concurrency model (async/goroutines) and parallel model (threads) for mixed workloads?

## Mental Model
Threading model determines scheduling overhead, memory footprint, locality, and failure mode.

- OS threads: preemptive, kernel-scheduled, stronger integration with CPU affinity and native blocking APIs.
- Goroutines/tasks: user-space scheduled, lower per-task overhead, require cooperative/runtime-aware behavior.

Concurrency (many in-flight tasks) and parallelism (simultaneous CPU execution) are distinct.

- Async/goroutines excel for high I/O concurrency.
- CPU-bound throughput needs enough real OS threads/cores and careful locality.

Useful scale anchors:
- Linux OS thread stacks are often configured around `8 MiB` by default unless reduced explicitly
- goroutines start much smaller, commonly around `2 KiB`, and grow on demand
- OS thread creation is usually tens of microseconds or more, while goroutine/task creation is far cheaper

That cost difference is why `10k+` concurrent connections is realistic in async/goroutine systems but usually a poor fit for thread-per-connection designs.

## Control Flow / Architecture
### POSIX threads model
- 1:1 mapping between user thread and kernel thread.
- `pthread_create` allocates thread resources and kernel scheduling entity.
- Synchronization and scheduling delegated largely to kernel primitives.

### Go GMP model
- G: goroutine.
- M: OS thread.
- P: logical processor token controlling runnable G execution.

Scheduling flow:

- Goroutines enqueue on local run queue per P.
- Work stealing balances load across Ps.
- Syscalls may detach/rebind Ms and impact scheduling dynamics.

### Rust async/tokio model
- `Future` is polled state machine.
- Executor drives futures on worker threads.
- Tasks progress when they return `Poll::Pending` and later wakers reschedule them.

Blocking ops inside executor threads block all tasks sharing that worker unless offloaded.

## Internal Mechanics
### POSIX threading details
Operationally relevant knobs:

- Stack size and guard pages.
- Scheduling policy/priority.
- CPU affinity pinning.
- Thread-local storage (`__thread`, pthread keys).

Thread cancellation hazards:

- Asynchronous cancellation can interrupt at unsafe points.
- Resource invariants and locks may be left inconsistent.

### Thread pool patterns
- Fixed pool:
  - Predictable resource usage.
  - Can queue excessively under spikes.
- Elastic/growing pool:
  - Handles bursts.
  - Risk of thread explosion and context-switch overhead.
- Work-stealing pool:
  - Balances uneven task loads.
  - Can degrade locality and NUMA affinity.

Sizing heuristic:

- CPU-bound: roughly core count (with SMT-aware tuning).
- I/O-bound: core count multiplied by expected wait/compute ratio.

Failure signal:
- if pool threads are all blocked on slow downstream work while queue depth rises, you do not have a CPU problem; you have thread-pool exhaustion

### Go runtime scheduler specifics
Important mechanics:

- Small initial goroutine stack, grows on demand.
- Local run queue capacity and periodic global queue checks.
- Syscall handling and netpoll integration.

Leak pattern:

- Goroutines blocked on channels/timers/never-cancelled contexts accumulate.

Useful runtime endpoints:

```bash
curl http://host:port/debug/pprof/goroutine?debug=2
curl http://host:port/debug/pprof/heap
```

`runtime.LockOSThread()` pins current goroutine to its OS thread, needed for thread-affine APIs (GUI loops, some C libs, per-thread state).

### Goroutine vs OS thread overhead
Typical trend:

- Goroutine creation and stack footprint are much lower than thread creation/stack reservation.
- But unbounded goroutine creation can still exhaust memory/scheduler capacity.

### Rust async and tokio details
- Futures are lazy; nothing runs until polled by executor.
- Cooperative scheduling means long CPU loops without `.await` can starve peers.
- `tokio::spawn_blocking` moves blocking CPU/syscall work to dedicated blocking pool.

Tokio runtime characteristics:

- Multi-thread worker runtime often near thread-per-core baseline.
- Work stealing for fairness.
- Optional specialized integrations (`tokio-uring`) for modern async I/O paths.

### Thread-per-core vs work-stealing
Thread-per-core (Seastar class):

- Strong locality, minimal cross-core synchronization.
- Manual sharding/load balancing complexity.

Work-stealing (Go/tokio):

- Easier general load balancing.
- Possible cache/NUMA penalties from task migration.

Decision boundary:
- thread-per-connection is acceptable only at modest connection counts and when blocking integration simplicity matters more than memory efficiency
- event loops / async runtimes are the default choice for very high I/O concurrency
- goroutines are a strong middle ground when you want cheap concurrency with synchronous-looking code
- thread-per-core or sharded runtimes win when locality and NUMA behavior matter more than generic fairness

## Operational Relevance
- Wrong threading model selection causes persistent latency and capacity inefficiency.
- Async runtimes fail catastrophically when blocking calls leak into executor threads.
- Go services often fail due to leaked goroutines and missing context cancellation.
- NUMA-sensitive systems may require affinity control beyond default work-stealing behavior.

Practical checks:

```bash
# Linux thread view
ps -L -p <pid>

# Go goroutine and scheduler metrics
go tool pprof http://host:port/debug/pprof/profile
go tool pprof http://host:port/debug/pprof/goroutine
```

## Debugging / Failure Scenarios
### Scenario: Go goroutine leak
1. Capture goroutine dump and classify wait states.
2. Identify stack traces with unbounded fan-out paths.
3. Enforce context cancellation and bounded worker patterns.
4. Add leak regression tests for common flows.

### Scenario: tokio service stalls
Likely causes:

- Blocking call in async task.
- Hot loop without yield/await points.
- Backpressure failure in channel/task graph.

Actions:

- Use tokio-console/tracing to inspect task states.
- Move blocking work to `spawn_blocking`.
- Add cooperative yield points in long loops.

### Scenario: pthread pool underutilizes hardware
Likely causes:

- Pool sized for CPU-bound assumptions despite I/O waits.
- Queue lock contention.
- Priority inversion among mixed task classes.

First checks:
- actual thread count versus configured pool size
- fraction of worker time spent blocked on I/O versus on-CPU
- queue depth and task age

### Scenario: NUMA regression after moving to work-stealing runtime
Actions:

- Measure cross-node memory access and migrations.
- Pin worker threads where feasible.
- Introduce sharded queues or thread-per-core partitioning for hot state.

## Observability
- Scheduler/runtime:
  - Run queue lengths, steal counts, context-switch rates.
  - Task/goroutine state distribution.
- Latency:
  - Queue wait vs service time breakdown.
  - Executor stall/blocked-thread durations.
- Resource:
  - Thread count, goroutine/task count trends.
  - Memory footprint per concurrency unit.
- Contention:
  - Lock wait profiles.
  - Channel/queue saturation and backpressure metrics.

## References
- Kerrisk, "The Linux Programming Interface" (threading chapters).
- Go runtime scheduler docs and source design notes.
- tokio documentation and runtime internals blog posts.
- Blandy, Orendorff, Tindall. "Programming Rust" (async/concurrency chapters).
- Seastar documentation.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux thread view on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux thread view is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux thread view is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
