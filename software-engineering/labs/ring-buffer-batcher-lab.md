---
type: lab
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/queues-ring-buffers-and-batching.md
---

# Lab: Ring Buffer and Batcher in Python

**Type**: Hands-on Lab
**Section**: software-engineering/queues-ring-buffers-and-batching.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement a fixed-size ring buffer with explicit overwrite accounting and a batcher that flushes on count or elapsed time.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Queues, Ring Buffers, and Batching](../queues-ring-buffers-and-batching.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/ring-buffer-batcher
cd ~/labs/software-engineering/ring-buffer-batcher
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/ring_buffer.py tests/test_ring_buffer.py
```

## Exercises

### Exercise 1: Implement the ring buffer and batcher

Create `src/ring_buffer.py`:

```python
from dataclasses import dataclass, field
from time import monotonic


@dataclass
class RingBuffer:
    capacity: int
    items: list[str | None] = field(init=False)
    write_index: int = 0
    size: int = 0
    overwritten: int = 0

    def __post_init__(self) -> None:
        self.items = [None] * self.capacity

    def push(self, value: str) -> None:
        if self.size == self.capacity:
            self.overwritten += 1
        else:
            self.size += 1
        self.items[self.write_index] = value
        self.write_index = (self.write_index + 1) % self.capacity

    def snapshot(self) -> list[str]:
        if self.size < self.capacity:
            return [item for item in self.items[:self.size] if item is not None]
        return [item for item in self.items[self.write_index :] + self.items[: self.write_index] if item is not None]


@dataclass
class Batcher:
    max_items: int
    max_delay_s: float
    batch: list[str] = field(default_factory=list)
    last_flush: float = field(default_factory=monotonic)

    def add(self, value: str) -> list[str] | None:
        self.batch.append(value)
        now = monotonic()
        if len(self.batch) >= self.max_items or now - self.last_flush >= self.max_delay_s:
            flushed = self.batch[:]
            self.batch.clear()
            self.last_flush = now
            return flushed
        return None
```

### Exercise 2: Add tests

Create `tests/test_ring_buffer.py`:

```python
from time import sleep

from src.ring_buffer import Batcher, RingBuffer


def test_ring_buffer_overwrites_oldest_entries() -> None:
    buf = RingBuffer(capacity=3)
    for value in ["a", "b", "c", "d"]:
        buf.push(value)
    assert buf.snapshot() == ["b", "c", "d"]
    assert buf.overwritten == 1


def test_batcher_flushes_on_size() -> None:
    batcher = Batcher(max_items=2, max_delay_s=60.0)
    assert batcher.add("x") is None
    assert batcher.add("y") == ["x", "y"]


def test_batcher_flushes_on_time() -> None:
    batcher = Batcher(max_items=10, max_delay_s=0.01)
    assert batcher.add("z") is None
    sleep(0.02)
    assert batcher.add("q") == ["z", "q"]
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
3 passed
```

## Validation

- overwrite count increments when capacity is exceeded
- snapshot ordering matches the logical oldest-to-newest view
- batch flush happens on either size or time threshold

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/ring-buffer-batcher
```

## Discussion

This lab forces the full-buffer policy into the code. Once overwrite behavior and flush rules are explicit, queue semantics stop being accidental.
