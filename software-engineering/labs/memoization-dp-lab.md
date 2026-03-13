---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/dynamic-programming.md
---

# Lab: Memoization and Dynamic Programming in Python

**Type**: Hands-on Lab
**Section**: software-engineering/dynamic-programming.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Compare naive recursion, memoization, and bottom-up tabulation on the same problem so the value of dynamic programming is concrete instead of abstract.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Dynamic Programming](../dynamic-programming.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/memoization-dp
cd ~/labs/software-engineering/memoization-dp
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/dp_examples.py tests/test_dp_examples.py
```

## Exercises

### Exercise 1: Implement the three versions

Create `src/dp_examples.py`:

```python
from functools import lru_cache


def ways_naive(n: int) -> int:
    if n <= 1:
        return 1
    return ways_naive(n - 1) + ways_naive(n - 2)


@lru_cache(maxsize=None)
def ways_memo(n: int) -> int:
    if n <= 1:
        return 1
    return ways_memo(n - 1) + ways_memo(n - 2)


def ways_tab(n: int) -> int:
    if n <= 1:
        return 1
    dp = [0] * (n + 1)
    dp[0] = dp[1] = 1
    for i in range(2, n + 1):
        dp[i] = dp[i - 1] + dp[i - 2]
    return dp[n]
```

### Exercise 2: Add tests

Create `tests/test_dp_examples.py`:

```python
from src.dp_examples import ways_memo, ways_naive, ways_tab


def test_all_versions_agree_for_small_values() -> None:
    for value in range(8):
        assert ways_naive(value) == ways_memo(value) == ways_tab(value)


def test_memo_and_tab_handle_larger_values() -> None:
    assert ways_memo(30) == 1346269
    assert ways_tab(30) == 1346269
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
2 passed
```

### Exercise 3: Compare runtime shape

Run:

```bash
python3 - <<'PY'
from time import perf_counter

from src.dp_examples import ways_memo, ways_naive, ways_tab


def timed(label, fn, n):
    start = perf_counter()
    result = fn(n)
    elapsed = perf_counter() - start
    print(f"{label}: n={n} result={result} elapsed={elapsed:.6f}s")


timed("naive", ways_naive, 25)
timed("memo", ways_memo, 35)
timed("tab", ways_tab, 35)
PY
```

Expected outcome:

- the naive version is already noticeably slower at modest `n`
- memoization and tabulation both handle larger `n` comfortably

## Validation

- small-value correctness matches across all implementations
- memoized and bottom-up versions agree on larger inputs
- you can explain the recurrence, base case, and transition in one sentence each

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/memoization-dp
```

## Discussion

This lab is intentionally narrow. The point is to make repeated subproblems, cache hits, and table-building order feel obvious before moving on to more complex DP shapes.
