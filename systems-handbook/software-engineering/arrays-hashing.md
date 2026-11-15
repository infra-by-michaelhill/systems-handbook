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

# Arrays, Lists, and Hashing

## Key Questions
1. Why does the complement-map pattern solve two-sum style problems in linear time?
2. When is a `set` enough, and when do you need a `dict`?
3. When should you keep data in a list and when should you normalize or index it first?
4. What invariant makes a sliding window correct?
5. Why do prefix sums work for contiguous-range queries?
6. When does sorting simplify a problem more than trying to maintain complex online state?
7. What edge cases commonly break grouping and counting solutions?
8. How do you reason about memory growth for counting-heavy solutions?

## Mental Model
Most day-to-day DSA work in Python reduces to one of four shapes:

- direct lookup with a hash map or set
- moving boundaries with two pointers or a window
- cumulative state with prefix sums
- normalization by sorting

The fastest path to a correct solution is to name the invariant before writing the loop. If you cannot state what the dictionary stores or what the window guarantees, the implementation is usually not ready.

## Control Flow / Architecture
### Common solution flow
1. Identify whether order matters.
2. Decide whether lookup, windowing, accumulation, or sorting is the core move.
3. Define the state representation precisely.
4. Update state in one direction only unless the algorithm explicitly needs shrink logic.
5. Validate against duplicates, empty input, negative values, and off-by-one boundaries.

### Python container roles
- `list`:
  - ordered sequence and dynamic array
  - `append` and end-pop are amortized `O(1)`, but middle insert/delete and `pop(0)` are `O(n)`
- `dict`:
  - lookup table, counter, grouping structure
  - average lookup and insert are effectively `O(1)` for normal workloads
- `set`:
  - membership, deduplication, visited-state tracking
  - membership is usually `O(1)`, which is why it changes brute-force scans so often
- `defaultdict` and `Counter`:
  - cleaner specialized dictionary patterns

## Internal Mechanics
### Hash map patterns
The central question is always: what does the map mean?

In CPython, dictionaries resize before they get too full, so practical load stays well below `100%` occupancy. A useful operator instinct is: dictionaries buy average `O(1)` lookups by spending extra memory, and adversarial collision patterns can still degrade that story badly.

Examples:

- `value -> index` for complement lookup
- `item -> count` for frequency analysis
- `prefix_sum -> occurrences` for subarray counting
- `key -> list[values]` for grouping

```python
def two_sum(nums: list[int], target: int) -> tuple[int, int] | None:
    seen: dict[int, int] = {}
    for i, value in enumerate(nums):
        need = target - value
        if need in seen:
            return seen[need], i
        seen[value] = i
    return None
```

If the map meaning is vague, bugs usually appear around duplicates or update order.

Common bug patterns:
- sliding-window off-by-one around `right - left + 1`
- updating the map before consuming the current state
- mutating a dictionary or set while iterating it

### Sliding windows
Sliding-window code should have an explicit invalid-state rule.

```python
def longest_unique_substring(s: str) -> int:
    last_seen: dict[str, int] = {}
    left = 0
    best = 0
    for right, ch in enumerate(s):
        if ch in last_seen and last_seen[ch] >= left:
            left = last_seen[ch] + 1
        last_seen[ch] = right
        best = max(best, right - left + 1)
    return best
```

This works because the window invariant is: `s[left:right+1]` contains no repeated characters.

### Prefix sums
Prefix sums convert repeated range work into subtraction.

```python
def build_prefix(nums: list[int]) -> list[int]:
    prefix = [0]
    for value in nums:
        prefix.append(prefix[-1] + value)
    return prefix


def range_sum(prefix: list[int], left: int, right: int) -> int:
    return prefix[right + 1] - prefix[left]
```

For subarray-sum counting, the dictionary tracks how many times each prefix total has appeared so far.

### Sorting as a simplifier
Sorting changes the problem shape:

- duplicates become adjacent
- intervals can be merged linearly
- two-pointer scans become possible
- grouping often becomes easier to reason about

Do not overvalue linear time if the resulting code is fragile. A clean `O(n log n)` solution is often the right engineering choice.

Decision boundary:
- keep data in a list when order and sequential scans matter
- add a set when the bottleneck is membership or deduplication
- add a dictionary when you need key-to-state lookup, counts, or grouping

## Operational Relevance
- Hashing and array patterns are not just interview toys. They show up in log parsing, deduplication, inventory diffs, grouping metrics, and stream filters.
- Sliding-window reasoning appears in rate limiting, rolling analysis, and bounded-memory stream processing.
- Prefix sums and cumulative counts are useful for capacity accounting and interval overlap analysis.

## Debugging / Failure Scenarios
### Scenario: a correct-looking window misses cases
Check:

- whether the left bound is updated before recording the answer
- whether duplicates are handled relative to the current left bound
- whether negative numbers invalidate the assumed monotonic behavior

### Scenario: subarray counting is off by one
Check:

- whether the prefix map started with `{0: 1}`
- whether the map is updated after using the current prefix, not before

### Scenario: grouping output is unstable
Check:

- whether ordering matters to callers
- whether normalization is deterministic
- whether mutable values are shared accidentally across keys

## Observability
Useful counters for array/hash-heavy tools:

- items read
- groups created
- duplicate count
- dropped records by reason
- peak dictionary size for large runs

These metrics make data-shape bugs obvious long before correctness complaints arrive.

## References
- Python documentation: `dict`, `set`, `collections`
- Ramalho, "Fluent Python"
- Standard algorithms texts focused on invariants and complexity

## Labs
- [Arrays, Dicts, and Sets](./labs/array-dict-set-lab.md)
- [Sorting, Intervals, and Greedy](./labs/sorting-intervals-greedy-lab.md)
