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
  - software-engineering/runtime-analysis-and-complexity.md
---

# Sorting, Intervals, and Greedy

## Key Questions
1. When does sorting simplify a problem enough to justify `O(n log n)` work?
2. Why do interval problems often collapse after choosing the right sort key?
3. What makes a greedy choice defensible instead of wishful?
4. How does Python's stable sort help compose decisions?
5. When should you sort records versus maintaining a heap or queue online?
6. What bugs usually come from unclear interval boundaries?
7. How do sweep-style ideas show up in overlap counting?
8. What real systems tasks map to these patterns?

## Mental Model
Sorting is a normalization move. It changes a messy input into an order where local comparisons become meaningful.

Once the order is right:

- intervals can be merged linearly
- overlaps become easy to count
- greedy choices become explainable
- custom priorities become explicit instead of implicit

Greedy algorithms only work when the local choice preserves global optimality. If you cannot state why that is true, the solution is not ready.

## Control Flow / Architecture
### Common workflow
1. Pick the ordering that exposes the real structure.
2. Scan once while maintaining the smallest possible state.
3. Decide whether the problem is merge, count, or select.
4. Explain the invariant that justifies each decision.

### Pattern families
- merge overlapping intervals
- count concurrent intervals
- schedule non-overlapping work
- sort records by a compound key and process adjacent relationships

## Internal Mechanics
### Python sorting
Python's sort is stable, which means records with equal keys preserve relative order. It is Timsort, with `O(n log n)` worst-case behavior and strong performance on partially ordered real-world data.

Useful habits:

- use `key=` explicitly
- precompute expensive keys once if needed
- sort tuples when lexicographic ordering matches the problem

### Interval merge
The usual pattern:

1. sort by start
2. keep the current merged interval
3. extend it when the next interval overlaps
4. emit it when a gap appears

The tricky part is boundary definition. Decide early whether touching endpoints count as overlap.

Common bug boundary: is `[1, 2]` overlapping with `[2, 3]` in your problem, or does the second interval begin after the first ends? Pick the rule before writing the scan.

### Overlap counting
For meeting-room or concurrency-count style problems:

- sort starts and ends separately, or
- sort interval boundaries with an event-type tiebreaker

This is often the clearest way to reason about peak parallelism.

### Greedy selection
Greedy works best when an early choice maximizes future flexibility.

Classic example:

- for interval scheduling, pick the interval with the earliest finishing time among the eligible choices

The real work is the proof idea, not the code.

Decision boundary:
- sort by start time for merging overlaps
- sort by end time for maximum count of non-overlapping intervals
- switch to DP when the local greedy choice cannot be justified cleanly

## Operational Relevance
- Sorting and interval logic show up in deployment windows, maintenance scheduling, overlap analysis, and log-range processing.
- Greedy thinking appears in capacity allocation, admission control, and eviction or compaction heuristics.
- Stable ordering reduces nondeterminism in tooling output and incident analysis.

## Debugging / Failure Scenarios
### Scenario: interval merge misses edge cases
Check:

- whether the input is sorted by the correct key
- whether adjacent boundaries are treated consistently
- whether the final active interval is emitted after the loop

### Scenario: greedy solution fails on a counterexample
Check whether the greedy invariant was ever written down. If not, the problem may need DP or a different sort order.

### Scenario: output ordering is unstable
Check whether a secondary key is required for deterministic behavior.

## Observability
Useful signals for interval-heavy tooling:

- total intervals processed
- merged interval count
- peak overlap
- rejected or skipped intervals by reason
- sort time versus scan time

## References
- Python documentation: `sorted`, list sort stability
- Kleinberg and Tardos, "Algorithm Design"
- Standard texts covering greedy proofs and interval scheduling

## Labs
- [Sorting, Intervals, and Greedy](./labs/sorting-intervals-greedy-lab.md)
