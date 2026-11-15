---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/arrays-hashing.md
---

# Lab: Arrays, Dicts, and Sets in Python

**Type**: Hands-on Lab
**Section**: software-engineering/arrays-hashing.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement a small Python module that covers the most fundamental linear data-structure patterns: counting, grouping, order-preserving deduplication, and prefix-sum range queries.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Arrays and Hashing](../arrays-hashing.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/array-dict-set
cd ~/labs/software-engineering/array-dict-set
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/arrays_hashing.py tests/test_arrays_hashing.py
```

## Exercises

### Exercise 1: Implement the core functions

Create `src/arrays_hashing.py`:

```python
from collections import defaultdict


def count_frequencies(values: list[int]) -> dict[int, int]:
    counts: dict[int, int] = {}
    for value in values:
        counts[value] = counts.get(value, 0) + 1
    return counts


def group_by_first_letter(words: list[str]) -> dict[str, list[str]]:
    groups: dict[str, list[str]] = defaultdict(list)
    for word in words:
        if not word:
            continue
        groups[word[0]].append(word)
    return dict(groups)


def dedupe_preserve_order(values: list[int]) -> list[int]:
    seen: set[int] = set()
    out: list[int] = []
    for value in values:
        if value in seen:
            continue
        seen.add(value)
        out.append(value)
    return out


def build_prefix_sums(values: list[int]) -> list[int]:
    prefix = [0]
    for value in values:
        prefix.append(prefix[-1] + value)
    return prefix


def range_sum(prefix: list[int], left: int, right: int) -> int:
    return prefix[right + 1] - prefix[left]
```

### Exercise 2: Add tests

Create `tests/test_arrays_hashing.py`:

```python
from src.arrays_hashing import (
    build_prefix_sums,
    count_frequencies,
    dedupe_preserve_order,
    group_by_first_letter,
    range_sum,
)


def test_count_frequencies_handles_duplicates() -> None:
    assert count_frequencies([1, 2, 2, 3, 3, 3]) == {1: 1, 2: 2, 3: 3}


def test_group_by_first_letter_skips_empty_strings() -> None:
    assert group_by_first_letter(["apple", "", "ant", "bear"]) == {
        "a": ["apple", "ant"],
        "b": ["bear"],
    }


def test_dedupe_preserve_order() -> None:
    assert dedupe_preserve_order([3, 1, 3, 2, 1, 2]) == [3, 1, 2]


def test_range_sum_with_negative_values() -> None:
    prefix = build_prefix_sums([5, -2, 4, 3])
    assert range_sum(prefix, 1, 3) == 5
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
4 passed
```

### Exercise 3: Complexity discussion

Explain in your own words:

- why `dedupe_preserve_order` is linear
- why a set is needed in addition to the output list
- why the prefix array adds memory cost but makes repeated range queries cheap

## Validation

- tests pass
- deduplication preserves first occurrence order
- range sums work with negative numbers
- no function falls back to nested-loop quadratic behavior

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/array-dict-set
```

## Discussion

This lab covers the most reusable Python DSA patterns for real tooling work: indexing, grouping, deduplicating, and answering repeated range queries with explicit state.
