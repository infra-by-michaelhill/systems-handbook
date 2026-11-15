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

# Recursion and Search

## Key Questions
1. How do you know a binary search loop is correct instead of merely plausible?
2. When should recursive code in Python be rewritten iteratively?
3. What bug appears when backtracking code mutates shared state without undoing it?
4. How do lower-bound and upper-bound search differ?
5. What does search on answer mean?
6. When should recursive code be rewritten with an explicit stack or queue instead?
7. Why does Python recursion depth matter operationally?
8. How do you choose between elegance and robustness in recursive code?

## Mental Model
Recursion is a structured way to break a problem into smaller copies of itself. Binary search is the same discipline over a monotonic search space. Backtracking extends recursion by exploring choices and then undoing state so other branches start clean.

Most failures here are invariant failures:

- base case wrong
- search bounds wrong
- shared state not restored
- base case or termination logic does not actually shrink the problem

## Control Flow / Architecture
### Recursive problem shape
1. Define the subproblem.
2. Define the base case.
3. Recurse on smaller inputs.
4. Combine or record results.

### Backtracking shape
1. choose
2. recurse
3. undo

If step 3 is missing, correctness is usually accidental.

### Binary search shape
1. define the invariant
2. pick midpoint
3. keep the half that still contains the answer
4. stop when the interval collapses

## Internal Mechanics
### Recursion in Python
Python does not optimize tail recursion, and recursion depth is finite. That matters for:

- deep trees
- large graph traversals
- pathologically long chains in recursive algorithms

A useful practical anchor is that Python's default recursion limit is about `1000` frames. That is fine for balanced trees or shallow divide-and-conquer work, but it is not safe for unbounded depth.

Recursive code is still valuable because it maps directly to:

- tree problems
- divide-and-conquer algorithms
- exhaustive search with backtracking

### Binary search
Lower-bound style binary search is usually the most reusable pattern.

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
```

The invariant here is:

- all indices before `left` are definitely too small
- the answer is always in `[left, right)`

That level of explicitness prevents most off-by-one bugs.

Binary search is `O(log n)`, which is why it stays cheap even for large sorted inputs.

### Backtracking
Backtracking is disciplined state exploration.

```python
def subsets(nums: list[int]) -> list[list[int]]:
    result: list[list[int]] = []
    current: list[int] = []

    def visit(index: int) -> None:
        if index == len(nums):
            result.append(current.copy())
            return
        visit(index + 1)
        current.append(nums[index])
        visit(index + 1)
        current.pop()

    visit(0)
    return result
```

The `pop()` is not cleanup detail. It is the correctness boundary between branches.

Worst-case backtracking is exponential, but pruning can change whether the solution is practical. If the branching factor stays high and pruning is weak, no amount of code cleanup fixes the algorithmic shape.

## Operational Relevance
- Binary search appears in configuration thresholds, rate-limit tuning, and first-bad-version style checks over monotonic behavior.
- Backtracking and recursive search matter for constrained scheduling, path selection, and exhaustive validation tasks.
- Search-tree discipline matters in planners, validators, and constrained automation.

## Debugging / Failure Scenarios
### Scenario: binary search misses edge cases
Check:

- whether the interval is closed or half-open
- whether the loop condition matches that interval style
- whether the update keeps the invariant true

### Scenario: backtracking returns corrupted results
Check:

- whether the current path is copied before storing
- whether all mutations are undone before returning

### Scenario: recursive solution crashes on large input
Keep the algorithm, but convert call-stack state into an explicit stack if input depth is not bounded safely.

## Observability
Useful signals when running search-heavy tools:

- branching factor
- recursive depth reached
- nodes or states visited
- pruning count

These often explain runtime behavior better than a single total-duration metric.

## References
- Python documentation: `bisect`
- Skiena, "The Algorithm Design Manual"
- Algorithms texts with emphasis on invariants and proof of correctness

## Labs
- [Binary Search and Backtracking](./labs/binary-search-and-backtracking-lab.md)
- [Memoization and Dynamic Programming](./labs/memoization-dp-lab.md)
