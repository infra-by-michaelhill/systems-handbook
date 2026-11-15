---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/heaps-stacks.md
---

# Lab: Stacks, Queues, and Heaps in Python

**Type**: Hands-on Lab
**Section**: software-engineering/heaps-stacks.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement fundamental stack, queue, and priority-queue utilities in Python and validate the invariants that make them useful.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Heaps, Stacks, and Queues](../heaps-stacks.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/stack-queue-heap
cd ~/labs/software-engineering/stack-queue-heap
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/structures.py tests/test_structures.py
```

## Exercises

### Exercise 1: Implement the structures

Create `src/structures.py`:

```python
from collections import deque
from dataclasses import dataclass, field
import heapq
from itertools import count


@dataclass
class Stack:
    _items: list[str] = field(default_factory=list)

    def push(self, value: str) -> None:
        self._items.append(value)

    def pop(self) -> str:
        return self._items.pop()


@dataclass
class Queue:
    _items: deque[str] = field(default_factory=deque)

    def enqueue(self, value: str) -> None:
        self._items.append(value)

    def dequeue(self) -> str:
        return self._items.popleft()


class PriorityScheduler:
    def __init__(self) -> None:
        self._counter = count()
        self._heap: list[tuple[int, int, str]] = []

    def push(self, priority: int, item: str) -> None:
        heapq.heappush(self._heap, (priority, next(self._counter), item))

    def pop(self) -> tuple[int, str]:
        priority, _, item = heapq.heappop(self._heap)
        return priority, item
```

### Exercise 2: Add tests

Create `tests/test_structures.py`:

```python
from src.structures import PriorityScheduler, Queue, Stack


def test_stack_is_lifo() -> None:
    stack = Stack()
    stack.push("a")
    stack.push("b")
    assert stack.pop() == "b"


def test_queue_is_fifo() -> None:
    queue = Queue()
    queue.enqueue("a")
    queue.enqueue("b")
    assert queue.dequeue() == "a"


def test_priority_scheduler_is_stable() -> None:
    scheduler = PriorityScheduler()
    scheduler.push(1, "first")
    scheduler.push(1, "second")
    assert scheduler.pop() == (1, "first")
    assert scheduler.pop() == (1, "second")
```

Run:

```bash
python3 -m pytest -q
```

### Exercise 3: Explain the design choices

Document briefly:

- why `list` is fine for stack behavior
- why `deque` is required for queue behavior
- why the heap entries include `(priority, sequence, item)` instead of `(priority, item)`

## Validation

- duplicate priorities are popped deterministically
- queue behavior uses `deque`, not `list.pop(0)`
- tests pass

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/stack-queue-heap
```

## Discussion

These structures are the core frontier-management tools behind traversals, schedulers, retry systems, and streaming algorithms.
