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

# Linked Lists and Pointer Patterns

## Key Questions
1. Why are linked lists still worth learning even though Python rarely uses them directly in production?
2. What invariant keeps pointer rewrites correct during reversal and merging?
3. When should a dummy node replace special-case head logic?
4. Why is slow/fast pointer logic so reusable?
5. How does cycle detection work without extra memory?
6. Which bugs come from losing the remainder of the list?
7. What is the connection between pointer discipline and debugging discipline?
8. When should linked-list logic be rewritten as ordinary Python container logic in real tools?

## Mental Model
Linked-list problems are mostly pointer-state problems:

- which node do I hold now?
- which node do I need next?
- what references have I already rewritten?

Python hides raw pointers, but the reasoning still matters. Linked lists are a compact way to learn aliasing, local invariants, and safe in-place state updates.

The performance trade is equally important: random access is `O(n)`, while insert/delete at a known node is `O(1)`. In practice, linked structures are cache-unfriendly compared with arrays because each pointer chase may cost on the order of DRAM latency, roughly `~100 ns`, instead of riding sequential cache-friendly memory.

## Control Flow / Architecture
### Common pointer shapes
1. single-pass traversal with `current`
2. in-place rewrite with `prev`, `current`, `next_node`
3. dummy-node build pattern for merges and partitions
4. slow/fast two-pointer scans for middle or cycle detection

Decision boundary:
- use linked-list techniques when in-place rewiring is the point of the problem
- use ordinary Python containers when random access, locality, or simpler invariants matter more

### Safe rewrite discipline
1. save the next node
2. rewrite the current link
3. advance the state variables

If you rewrite the link before saving the remainder, you usually lose the rest of the list.

## Internal Mechanics
### Node model
```python
from dataclasses import dataclass


@dataclass
class Node:
    value: int
    next: "Node | None" = None
```

### Reversal
The invariant during reversal is:

- `prev` points to the already-reversed prefix
- `current` points to the unreversed remainder

```python
def reverse(head: Node | None) -> Node | None:
    prev = None
    current = head
    while current is not None:
        next_node = current.next
        current.next = prev
        prev = current
        current = next_node
    return prev
```

### Dummy nodes
Dummy nodes eliminate messy "is this the first node?" branching.

Use them for:

- merge operations
- partitioning
- filtered rebuilds

### Slow and fast pointers
Slow/fast patterns solve:

- middle-node detection
- cycle detection
- split-point discovery

Floyd cycle detection works because a faster pointer eventually laps a slower pointer inside a cycle.

This pattern also gives a cheap middle-node find: move `slow` one hop and `fast` two hops until `fast` ends.

### Two-pointer discipline
Two pointers are not only for arrays. On linked structures they often mean:

- a trailing pointer and a leader
- a write pointer and a scan pointer
- a slow pointer and a fast pointer

## Operational Relevance
- Linked lists teach local state invariants better than most toy problems.
- Dummy-node and two-pointer discipline transfers directly to streaming transforms, queue internals, and buffer logic.
- Knowing when not to use linked lists in Python is also useful engineering judgment.

## Debugging / Failure Scenarios
### Scenario: the list is truncated after a rewrite
Check whether the next node was saved before changing `current.next`.

### Scenario: cycle detection never terminates
Check:

- pointer advancement order
- whether `fast` moves two steps
- whether null termination is handled before dereferencing

### Scenario: deletion or partition logic drops nodes
Check whether:
- the empty-list case was handled explicitly
- the next node was saved before rewiring
- the tail of the rebuilt list was terminated cleanly

### Scenario: merge logic has too many edge cases
That usually means a dummy node should have been introduced earlier.

## Observability
Useful signals when validating pointer-heavy code:

- number of nodes visited
- whether node count before and after rewrite matches expectation
- whether a guard iteration limit trips unexpectedly
- explicit detection of repeated node identity in debug builds

## References
- Skiena, "The Algorithm Design Manual"
- Python documentation: `dataclasses`
- Standard data-structures texts covering linked lists and pointer invariants

## Labs
- [Linked Lists and Pointer Patterns](./labs/linked-list-pointer-lab.md)
