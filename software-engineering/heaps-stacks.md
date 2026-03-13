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

# Heaps, Stacks, and Queues

## Key Questions
1. Why is `collections.deque` the right queue primitive in Python?
2. How do you model a max-heap even though `heapq` is a min-heap?
3. Why do production-style priority queues usually need a tie-breaker?
4. What invariant makes a monotonic stack or deque linear-time?
5. When is sorting once simpler than maintaining a heap online?
6. Why is an LRU cache not just a heap problem?
7. Which patterns naturally map to stack, queue, and heap behavior?
8. What Python-specific heap pitfalls show up with tuples and mutable values?

## Mental Model
These structures all maintain a constrained frontier:

- stack:
  - most recent unresolved state
- queue:
  - oldest pending state
- heap:
  - best next state under a priority rule
- monotonic structures:
  - only candidates that can still matter

If the invariant after each push and pop is clear, the implementation is usually straightforward. If the invariant is fuzzy, these problems become bug-prone quickly.

## Control Flow / Architecture
### Common use cases
- stack:
  - parsing, DFS, undo state, balanced delimiters
- queue:
  - BFS, producer-consumer pipelines, rolling windows
- heap:
  - scheduling, timers, top-K, best-first exploration
- monotonic deque:
  - sliding min/max and dominated-candidate problems

### Operational interpretation
These are not abstract only. The same patterns show up in:

- job schedulers
- retry queues
- expiration handling
- graph traversal in dependency tools
- bounded memory stream analytics

## Internal Mechanics
### Stacks and queues
Python `list` is a good stack because `append` and `pop()` are cheap at the end.

For queues, use `deque`:

```python
from collections import deque

queue = deque(["a", "b"])
queue.append("c")
first = queue.popleft()
```

Using `list.pop(0)` shifts the entire list and becomes expensive under load.

### Heaps and priority queues
`heapq` maintains a min-heap. The smallest item is always at index `0`.

```python
import heapq
from itertools import count

counter = count()
pq: list[tuple[int, int, str]] = []
heapq.heappush(pq, (5, next(counter), "job-a"))
heapq.heappush(pq, (5, next(counter), "job-b"))
priority, _, item = heapq.heappop(pq)
```

The tie-breaker matters because Python may otherwise try to compare payload objects directly when priorities match.

Max-heap pattern:

```python
import heapq

heap: list[int] = []
heapq.heappush(heap, -10)
heapq.heappush(heap, -3)
largest = -heapq.heappop(heap)
```

### Top-K and scheduling
Typical heap use cases:

- keep the `k` largest or smallest seen so far
- process tasks by deadline or priority
- model event simulation by timestamp

Sorting once is often better when:

- the full dataset already exists
- you only need one pass over the ordered results
- implementation simplicity matters more than online updates

### Monotonic structures
The core idea is to drop entries that can never win again.

```python
from collections import deque

def max_sliding_window(nums: list[int], k: int) -> list[int]:
    dq: deque[int] = deque()
    out: list[int] = []
    for i, value in enumerate(nums):
        while dq and dq[0] <= i - k:
            dq.popleft()
        while dq and nums[dq[-1]] <= value:
            dq.pop()
        dq.append(i)
        if i >= k - 1:
            out.append(nums[dq[0]])
    return out
```

Each index enters and leaves at most once, so total work is linear.

## Operational Relevance
- Queues and heaps are the backbone of schedulers, retry systems, and breadth-first dependency walkers.
- Monotonic structures are useful in rolling analysis where brute force would be too expensive.
- Stable ordering rules matter in production systems because nondeterministic ordering makes debugging harder.

## Debugging / Failure Scenarios
### Scenario: priority queue behaves nondeterministically
Check:

- whether equal-priority items have a deterministic secondary key
- whether payload objects are accidentally being compared

### Scenario: BFS is unexpectedly slow
Check for `list.pop(0)` instead of `deque.popleft()`.

### Scenario: heap contains stale or broken state
Check whether:

- items were mutated after insertion
- there is an explicit invalidation strategy for deleted or updated entries

### Scenario: monotonic solution is wrong
Check whether indices are evicted when they fall out of range before reading the answer for the window.

## Observability
Useful signals for scheduler-like or queue-heavy tooling:

- queue depth over time
- max pending age
- duplicate-priority count
- dropped or stale task count
- time spent waiting versus running

These metrics often reveal structural problems before correctness bugs become visible.

## References
- Python documentation: `heapq`, `collections.deque`
- Standard algorithms texts covering priority queues and monotonic structures

## Labs
- [Stacks, Queues, and Heaps](./labs/stack-queue-heap-lab.md)
- [Ring Buffer and Batcher](./labs/ring-buffer-batcher-lab.md)
