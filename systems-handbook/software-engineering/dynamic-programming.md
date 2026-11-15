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
  - software-engineering/recursion-search.md
---

# Dynamic Programming

## Key Questions
1. How do you recognize a problem that wants dynamic programming instead of brute-force recursion?
2. What makes a state definition good?
3. How do memoization and tabulation differ operationally?
4. What bugs come from a bad transition definition?
5. When can a DP table be compressed safely?
6. Why do base cases deserve as much attention as the recurrence?
7. How do you explain a DP solution without drowning in notation?
8. When is DP the wrong tool?

## Mental Model
Dynamic programming is cached reasoning over repeated subproblems.

The workflow is:

- define the state
- define the transition
- define the base cases
- choose top-down memoization or bottom-up tabulation

If any of those are vague, the implementation will feel magical and brittle.

## Control Flow / Architecture
### DP design workflow
1. Write the naive recursive subproblem first.
2. Identify where the same subproblem repeats.
3. Define the minimal state needed to answer that subproblem.
4. Write the transition from smaller states to larger ones.
5. Decide whether recursion plus cache or an explicit table is clearer.

The key payoff is often turning exponential search into polynomial work by solving each subproblem once instead of recomputing it across branches.

### Two implementation styles
- memoization:
  - easier when the recursive structure is already clear
- tabulation:
  - easier when the dependency order is obvious and stack depth is undesirable

Decision boundary:
- start top-down when the recurrence is easier to think about than the table order
- prefer bottom-up when stack depth, iteration order, or memory visibility matters more

## Internal Mechanics
### Memoization
Memoization is a good first move when the recursive structure is already clear.

```python
from functools import lru_cache


@lru_cache(maxsize=None)
def ways(n: int) -> int:
    if n <= 1:
        return 1
    return ways(n - 1) + ways(n - 2)
```

### Tabulation
Tabulation turns the same logic into an explicit build order.

```python
def ways_tab(n: int) -> int:
    if n <= 1:
        return 1
    dp = [0] * (n + 1)
    dp[0] = dp[1] = 1
    for i in range(2, n + 1):
        dp[i] = dp[i - 1] + dp[i - 2]
    return dp[n]
```

### State discipline
Good state definitions are:

- minimal
- deterministic
- hashable for memoization, or indexable for tables

Bad state definitions carry extra baggage and make transitions harder than the actual problem.

### Space optimization
Compress the table only when:

- each new value depends on a small, fixed window of previous values
- readability does not collapse

Useful anchors:
- a 1D DP table is often `O(n)` time and `O(n)` space, and may compress to `O(1)`
- a grid-style DP is commonly `O(nm)` time and `O(nm)` space before optimization

## Operational Relevance
- DP teaches disciplined state decomposition, which is useful far beyond puzzles.
- Cached subproblem reasoning shows up in scheduling, path-cost analysis, and planner or control-loop logic.
- Choosing between cached recursion and explicit tables maps cleanly to real tradeoffs around stack depth, memory visibility, and debuggability.

## Debugging / Failure Scenarios
### Scenario: DP code is almost right but misses edge cases
Check:

- base cases
- table dimensions
- off-by-one indexing
- whether transition order matches dependency order

Common bug patterns:
- wrong recurrence relation
- base cases shifted by one index
- reusing overwritten state after an over-aggressive space optimization

### Scenario: memoization returns stale or wrong answers
Check whether hidden state outside the function arguments affects the answer.

### Scenario: tabulation is correct but memory use is too high
Check whether the recurrence only needs a small rolling window.

## Observability
Useful signals when validating DP-heavy code:

- state count
- cache-hit ratio
- table dimensions
- maximum recursion depth
- runtime split between state generation and transition work

## References
- Python documentation: `functools.lru_cache`
- Kleinberg and Tardos, "Algorithm Design"
- Skiena, "The Algorithm Design Manual"

## Labs
- [Memoization and Dynamic Programming](./labs/memoization-dp-lab.md)
