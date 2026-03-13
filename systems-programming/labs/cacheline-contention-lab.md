---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
  - site-reliability-engineering
time-to-read: 45m
prereqs:
  - systems-programming/concurrency-primitives.md
---

# Lab: Cacheline Contention Intuition

**Type**: Hands-on Lab
**Section**: systems-programming/concurrency-primitives.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Python 3.10+

## Objective

Build intuition for shared-state contention by comparing one shared counter against sharded counters in a simple threaded program.

## Setup

```bash
mkdir -p ~/labs/systems-programming/cacheline-contention
cd ~/labs/systems-programming/cacheline-contention
cat > counter_demo.py <<'EOF'
import threading
import time

N = 200000


def shared_counter():
    counter = {"value": 0}
    lock = threading.Lock()

    def worker():
        for _ in range(N):
            with lock:
                counter["value"] += 1

    threads = [threading.Thread(target=worker) for _ in range(4)]
    start = time.perf_counter()
    for t in threads: t.start()
    for t in threads: t.join()
    return time.perf_counter() - start


def sharded_counter():
    shards = [0, 0, 0, 0]

    def worker(idx):
        local = 0
        for _ in range(N):
            local += 1
        shards[idx] = local

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(4)]
    start = time.perf_counter()
    for t in threads: t.start()
    for t in threads: t.join()
    return time.perf_counter() - start


print("shared:", shared_counter())
print("sharded:", sharded_counter())
EOF
python3 counter_demo.py
```

## Exercises

### Exercise 1: Run the baseline
Observe the runtime difference between the shared and sharded patterns.

### Exercise 2: Explain the mechanism
Write down why the sharded form avoids much of the synchronization overhead.

## Validation
- the shared path should be materially slower
- the explanation should focus on contention and coordination, not only Python speed

## Teardown

```bash
rm -rf ~/labs/systems-programming/cacheline-contention
```

## Discussion
This is a simplified lab, but the operational lesson is real: shared hot state is often the root of latency and throughput cliffs.
