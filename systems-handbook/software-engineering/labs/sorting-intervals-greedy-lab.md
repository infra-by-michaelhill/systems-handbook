---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/sorting-intervals-and-greedy.md
---

# Lab: Sorting, Intervals, and Greedy in Python

**Type**: Hands-on Lab
**Section**: software-engineering/sorting-intervals-and-greedy.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement three foundational patterns: interval merge, overlap counting, and greedy interval selection.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Sorting, Intervals, and Greedy](../sorting-intervals-and-greedy.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/sorting-intervals-greedy
cd ~/labs/software-engineering/sorting-intervals-greedy
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/intervals.py tests/test_intervals.py
```

## Exercises

### Exercise 1: Implement the interval helpers

Create `src/intervals.py`:

```python
def merge_intervals(intervals: list[tuple[int, int]]) -> list[tuple[int, int]]:
    if not intervals:
        return []
    ordered = sorted(intervals)
    merged = [ordered[0]]
    for start, end in ordered[1:]:
        last_start, last_end = merged[-1]
        if start <= last_end:
            merged[-1] = (last_start, max(last_end, end))
        else:
            merged.append((start, end))
    return merged


def min_meeting_rooms(intervals: list[tuple[int, int]]) -> int:
    starts = sorted(start for start, _ in intervals)
    ends = sorted(end for _, end in intervals)
    rooms = 0
    peak = 0
    i = j = 0
    while i < len(starts):
        if starts[i] < ends[j]:
            rooms += 1
            peak = max(peak, rooms)
            i += 1
        else:
            rooms -= 1
            j += 1
    return peak


def max_non_overlapping(intervals: list[tuple[int, int]]) -> int:
    count = 0
    current_end = None
    for start, end in sorted(intervals, key=lambda pair: pair[1]):
        if current_end is None or start >= current_end:
            count += 1
            current_end = end
    return count
```

### Exercise 2: Add tests

Create `tests/test_intervals.py`:

```python
from src.intervals import max_non_overlapping, merge_intervals, min_meeting_rooms


def test_merge_intervals() -> None:
    assert merge_intervals([(1, 3), (2, 5), (8, 10), (9, 11)]) == [(1, 5), (8, 11)]


def test_min_meeting_rooms() -> None:
    assert min_meeting_rooms([(0, 30), (5, 10), (15, 20)]) == 2


def test_max_non_overlapping() -> None:
    assert max_non_overlapping([(1, 2), (2, 3), (1, 4), (3, 5)]) == 3
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
3 passed
```

### Exercise 3: State the invariants

Write a short note explaining:

- why `merge_intervals` must sort by start time
- why `min_meeting_rooms` compares the next start against the earliest end
- why earliest-finish-time is the right greedy choice for `max_non_overlapping`

## Validation

- merges are correct for overlaps and disjoint ranges
- overlap counting returns the true peak concurrency
- greedy selection produces the expected maximum count on the provided tests

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/sorting-intervals-greedy
```

## Discussion

This lab teaches the practical value of sorting as a normalization step. Once the order is right, both interval scanning and greedy selection become small, inspectable loops instead of ad hoc branching.
