---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - software-engineering/foundations.md
---

# Concurrency and Parallelism

## Key Questions
1. How do you choose between threads, processes, `asyncio`, and worker pools in Python?
2. When does the GIL actually matter?
3. What failure modes appear when producers outrun consumers?
4. Why do cancellation and timeout boundaries deserve explicit design?
5. When should CPU-bound work move to processes?
6. Why is "just add threads" often the wrong fix?
7. How do you keep concurrency code observable enough to debug?
8. Which patterns are robust enough for infra and control-plane tooling?

## Mental Model
Concurrency is about overlapping waiting work. Parallelism is about doing compute work at the same time.

In Python:

- threads are usually for I/O-bound overlap
- processes are for real CPU parallelism
- `asyncio` is for large numbers of explicitly cooperative I/O tasks
- queues and worker pools are the control surface for backpressure

The mistake is not choosing the "wrong library." The mistake is choosing a model without a clear story for ownership, cancellation, timeouts, and bounded work.

## Control Flow / Architecture
### Decision workflow
1. Identify whether the work is CPU-bound, I/O-bound, or mixed.
2. Decide how many outstanding tasks are safe.
3. Pick the concurrency model that matches the failure and cancellation story.
4. Add explicit queue or semaphore bounds.
5. Expose task progress and failure counts.

### Model selection
- `threading`:
  - simple I/O overlap and background supervisors
- `multiprocessing`:
  - CPU-bound fan-out or process isolation
- `asyncio`:
  - large I/O concurrency with explicit await points
- `concurrent.futures`:
  - convenient thread or process pools with a familiar API

## Internal Mechanics
### The GIL
The GIL matters when multiple Python threads want to run CPU-bound Python bytecode at the same time.

It matters less when:

- threads mostly wait on network or disk I/O
- native code releases the GIL
- the design uses processes for CPU work

### Worker pools and bounds
Unbounded concurrency is usually a bug.

Useful control surfaces:

- bounded queues
- semaphores
- max worker counts
- per-task deadlines

The pool is not only a throughput tool. It is a blast-radius tool.

### Cancellation and timeouts
Every concurrent system needs a timeout and cancellation story:

- what is the unit of work?
- who owns cancellation?
- what happens to partial results?
- where is retry policy enforced?

If those questions are unanswered, the code will leak tasks or hang under partial failure.

### Futures and task tracking
Futures are useful because they make completion, error, and timeout states explicit. They become dangerous when created faster than they are observed.

## Operational Relevance
- Concurrency decisions affect memory pressure, queue growth, partial-failure behavior, and node saturation.
- Bounded work queues and deadlines are core reliability controls, not just implementation details.
- Good concurrency structure makes agent and control-plane behavior predictable under load.

## Debugging / Failure Scenarios
### Scenario: the program hangs under load
Check:

- unbounded queues
- missing task cancellation
- deadlock on queue `join` or lock acquisition
- futures submitted faster than they are drained

### Scenario: throughput increased but latency exploded
Check whether concurrency increased outstanding work without increasing actual service rate.

### Scenario: CPU use is high but threads did not help
Check whether the workload is CPU-bound and still trapped behind the GIL.

## Observability
Useful signals for concurrent Python tools:

- queue depth
- in-flight task count
- task timeout count
- worker utilization
- completion latency distribution
- cancellation count

## References
- Python documentation: `threading`, `multiprocessing`, `asyncio`, `concurrent.futures`
- Beazley and Jones, "Python Cookbook"

## Labs
- [Async Worker Pool](./labs/async-worker-pool-lab.md)
