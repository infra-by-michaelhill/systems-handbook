---
type: lab
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/concurrency-and-parallelism.md
---

# Lab: Async Worker Pool in Python

**Type**: Hands-on Lab
**Section**: software-engineering/concurrency-and-parallelism.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.11+; CPU-only

## Objective

Build a bounded `asyncio` worker pool with explicit queue limits, task deadlines, and simple progress metrics.

## Prerequisites

### Software
- `python3 --version` (3.11+)

### Prior Reading
- [Concurrency and Parallelism](../concurrency-and-parallelism.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/async-worker-pool
cd ~/labs/software-engineering/async-worker-pool
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src
touch src/worker_pool.py
```

## Exercises

### Exercise 1: Build the bounded pool

Create `src/worker_pool.py`:

```python
import asyncio
from dataclasses import dataclass, field


@dataclass
class Metrics:
    submitted: int = 0
    completed: int = 0
    timed_out: int = 0
    max_queue_depth: int = 0
    results: list[str] = field(default_factory=list)


async def fake_io(job: str) -> str:
    delay = 0.05 if "slow" not in job else 0.3
    await asyncio.sleep(delay)
    return job.upper()


async def worker(queue: asyncio.Queue[str], metrics: Metrics) -> None:
    while True:
        job = await queue.get()
        if job == "__STOP__":
            queue.task_done()
            return
        try:
            result = await asyncio.wait_for(fake_io(job), timeout=0.15)
            metrics.completed += 1
            metrics.results.append(result)
        except asyncio.TimeoutError:
            metrics.timed_out += 1
        finally:
            queue.task_done()


async def main() -> None:
    jobs = ["a", "b", "slow-c", "d", "slow-e"]
    metrics = Metrics()
    queue: asyncio.Queue[str] = asyncio.Queue(maxsize=2)
    workers = [asyncio.create_task(worker(queue, metrics)) for _ in range(2)]

    for job in jobs:
        await queue.put(job)
        metrics.submitted += 1
        metrics.max_queue_depth = max(metrics.max_queue_depth, queue.qsize())

    for _ in workers:
        await queue.put("__STOP__")

    await queue.join()
    await asyncio.gather(*workers)
    print(metrics)


if __name__ == "__main__":
    asyncio.run(main())
```

### Exercise 2: Run the pool

Run:

```bash
python3 src/worker_pool.py
```

Expected outcome:

- fast jobs complete
- slow jobs time out
- queue depth never exceeds `2`
- metrics report submitted, completed, timed-out, and max queue depth

### Exercise 3: Explore the failure mode

Modify one variable at a time:

- raise `maxsize` from `2` to `100`
- remove the timeout wrapper
- increase the number of slow jobs

Observe how bounded work and deadlines change memory pressure and completion latency.

## Validation

- queue depth remains bounded
- timed-out jobs are counted explicitly
- the worker pool exits cleanly without dangling tasks

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/async-worker-pool
```

## Discussion

This lab shows why concurrency is not just "more tasks." The real controls are the queue bound, the timeout, and the visibility into what happened when work could not complete.
