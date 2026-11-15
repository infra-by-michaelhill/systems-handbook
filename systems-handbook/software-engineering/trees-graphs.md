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

# Trees and Graphs

## Key Questions
1. When should a problem be modeled as a graph instead of arrays or nested dictionaries?
2. Why is BFS the right shortest-path tool for unweighted graphs?
3. Why does visited-state timing matter in BFS and DFS?
4. How does topological sort detect cycles?
5. Why can recursive tree code be correct algorithmically but still brittle in Python?
6. When is an adjacency list the right representation?
7. What does union-find buy you over repeated graph traversals?
8. How do these patterns show up in real systems work?

## Mental Model
Trees and graphs are relationship models. The implementation work is mostly about:

- representing edges clearly
- choosing the correct traversal frontier
- maintaining visited or component state correctly

Trees are constrained graphs, so recursive structure often feels natural. General graphs demand more explicit state management because revisits, disconnected components, and cycles are normal.

## Control Flow / Architecture
### Representation choices
- adjacency list:
  - default for sparse graphs and traversal-heavy logic
- edge list:
  - useful for sorting or batch transforms
- matrix:
  - only when dense connectivity or constant-time edge lookup is the real need

### Traversal choices
- DFS:
  - explore depth-first, useful for reachability and recursive structure
- BFS:
  - explore in layers, useful for shortest paths in unweighted graphs
- indegree-based traversal:
  - useful for dependency ordering and cycle detection

Both BFS and DFS run in `O(V + E)` on adjacency lists, which is why the representation usually matters more than micro-optimizing the loop.

## Internal Mechanics
### Tree traversal basics
Use a simple node type and keep traversal contracts explicit.

```python
from dataclasses import dataclass


@dataclass
class TreeNode:
    value: int
    left: "TreeNode | None" = None
    right: "TreeNode | None" = None
```

Common traversals:

- preorder:
  - node, left, right
- inorder:
  - left, node, right
- postorder:
  - left, right, node
- level order:
  - BFS by depth

Recursive traversal is compact, but iterative traversal with an explicit stack is safer for deep trees.

### Graph traversal
Adjacency-list BFS and DFS are the defaults.

```python
from collections import deque


def bfs(start: str, graph: dict[str, list[str]]) -> list[str]:
    order: list[str] = []
    queue = deque([start])
    seen = {start}
    while queue:
        node = queue.popleft()
        order.append(node)
        for neighbor in graph.get(node, []):
            if neighbor not in seen:
                seen.add(neighbor)
                queue.append(neighbor)
    return order
```

The timing of `seen.add(neighbor)` matters. Marking at enqueue time prevents duplicate enqueues and keeps BFS behavior clean.

### Topological sorting
Topological sort answers: can I produce a valid dependency order?

Kahn's algorithm works by:

1. counting indegrees
2. pushing all zero-indegree nodes into a queue
3. removing them while decrementing neighbors
4. checking whether all nodes were emitted

If not all nodes appear in the output, the graph contains a cycle.

### Union-find
Union-find is a component-tracking tool for repeated connectivity queries.

It is a good fit when you need:

- incremental unions
- quick connectivity checks
- cycle detection in undirected edge streams

With path compression and union by rank or size, operations are effectively near-constant time for real workloads.

It is not a replacement for BFS/DFS when you need actual traversal order or path reconstruction.

Decision boundary:
- BFS for shortest path in an unweighted graph or any level-order question
- DFS for reachability, recursive structure, or backtracking-style exploration
- Dijkstra when edges have non-negative weights
- union-find for repeated connectivity and component merges, not path output

## Operational Relevance
- Dependency graphs show up in build systems, rollout order, configuration layering, and ownership modeling.
- BFS/DFS style reasoning appears in service reachability, blast-radius analysis, and topology exploration.
- Tree traversals show up in config trees, AST processing, and hierarchical policy structures.

## Debugging / Failure Scenarios
### Scenario: traversal loops forever
Check:

- whether a visited set exists
- whether it is updated at the right time
- whether the graph is directed or undirected and modeled correctly

### Scenario: topological sort emits only part of the graph
That usually means:

- a cycle exists
- some nodes were never initialized in indegree tracking

### Scenario: recursion fails on large input
The algorithm may be right but Python recursion depth may be the constraint. Convert to an explicit stack when input depth is unbounded.

## Observability
Useful signals for graph-heavy tooling:

- number of nodes and edges processed
- connected component count
- cycle count or failure count
- max queue or stack depth
- traversal start and completion markers per root

These make data-shape surprises visible during large runs.

## References
- Python documentation: `collections.deque`, `heapq`
- Standard algorithms texts covering BFS, DFS, topo sort, and disjoint sets

## Labs
- [Trees and Graph Traversal](./labs/trees-graphs-traversal-lab.md)
