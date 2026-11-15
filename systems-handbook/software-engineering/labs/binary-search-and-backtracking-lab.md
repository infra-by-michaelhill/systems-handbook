---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/recursion-search.md
---

# Lab: Binary Search and Backtracking in Python

**Type**: Hands-on Lab
**Section**: software-engineering/recursion-search.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement correct lower-bound and upper-bound binary search helpers plus one backtracking solver with explicit state restoration.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Recursion and Search](../recursion-search.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/binary-search-backtracking
cd ~/labs/software-engineering/binary-search-backtracking
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/searching.py tests/test_searching.py
```

## Exercises

### Exercise 1: Implement the functions

Create `src/searching.py`:

```python
def lower_bound(nums: list[int], target: int) -> int:
    left, right = 0, len(nums)
    while left < right:
        mid = (left + right) // 2
        if nums[mid] < target:
            left = mid + 1
        else:
            right = mid
    return left


def upper_bound(nums: list[int], target: int) -> int:
    left, right = 0, len(nums)
    while left < right:
        mid = (left + right) // 2
        if nums[mid] <= target:
            left = mid + 1
        else:
            right = mid
    return left


def combinations(nums: list[int]) -> list[list[int]]:
    result: list[list[int]] = []
    path: list[int] = []

    def visit(index: int) -> None:
        if index == len(nums):
            result.append(path.copy())
            return
        visit(index + 1)
        path.append(nums[index])
        visit(index + 1)
        path.pop()

    visit(0)
    return result
```

### Exercise 2: Add tests

Create `tests/test_searching.py`:

```python
from src.searching import combinations, lower_bound, upper_bound


def test_lower_bound_with_duplicates() -> None:
    assert lower_bound([1, 2, 2, 4], 2) == 1


def test_upper_bound_with_duplicates() -> None:
    assert upper_bound([1, 2, 2, 4], 2) == 3


def test_bounds_on_empty_input() -> None:
    assert lower_bound([], 3) == 0
    assert upper_bound([], 3) == 0


def test_combinations_are_isolated() -> None:
    assert combinations([1, 2]) == [[], [2], [1], [1, 2]]
```

Run:

```bash
python3 -m pytest -q
```

### Exercise 3: Write down the invariant

State explicitly in comments:

- what is guaranteed to be true before `left`
- what range may still contain the answer
- why `path.pop()` is required for correctness

## Validation

- binary search helpers match `bisect_left` and `bisect_right` semantics
- duplicate values behave correctly
- backtracking results do not share leaked mutable state

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/binary-search-backtracking
```

## Discussion

This lab forces disciplined reasoning about invariants and state restoration, which is the core skill behind reliable recursive search code in Python.
