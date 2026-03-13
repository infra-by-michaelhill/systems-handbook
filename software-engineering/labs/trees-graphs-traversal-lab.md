---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/trees-graphs.md
---

# Lab: Trees and Graph Traversal in Python

**Type**: Hands-on Lab
**Section**: software-engineering/trees-graphs.md
**Difficulty**: Intermediate
**Time**: 60-90 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement the basic tree traversals and graph traversal algorithms that form the backbone of dependency, topology, and search problems.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Trees and Graphs](../trees-graphs.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/trees-graphs
cd ~/labs/software-engineering/trees-graphs
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/traversals.py tests/test_traversals.py
```

## Exercises

### Exercise 1: Implement traversals

Create `src/traversals.py`:

```python
from collections import deque
from dataclasses import dataclass


@dataclass
class Node:
    value: int
    left: "Node | None" = None
    right: "Node | None" = None


def preorder(node: Node | None) -> list[int]:
    if node is None:
        return []
    return [node.value] + preorder(node.left) + preorder(node.right)


def bfs(start: str, graph: dict[str, list[str]]) -> list[str]:
    queue = deque([start])
    seen = {start}
    out: list[str] = []
    while queue:
        node = queue.popleft()
        out.append(node)
        for neighbor in graph.get(node, []):
            if neighbor not in seen:
                seen.add(neighbor)
                queue.append(neighbor)
    return out


def topo_sort(graph: dict[str, list[str]]) -> list[str]:
    indegree = {node: 0 for node in graph}
    for neighbors in graph.values():
        for neighbor in neighbors:
            indegree.setdefault(neighbor, 0)
            indegree[neighbor] += 1

    queue = deque(node for node, degree in indegree.items() if degree == 0)
    order: list[str] = []
    while queue:
        node = queue.popleft()
        order.append(node)
        for neighbor in graph.get(node, []):
            indegree[neighbor] -= 1
            if indegree[neighbor] == 0:
                queue.append(neighbor)

    if len(order) != len(indegree):
        raise ValueError("cycle detected")
    return order
```

### Exercise 2: Add tests

Create `tests/test_traversals.py`:

```python
import pytest

from src.traversals import Node, bfs, preorder, topo_sort


def test_preorder() -> None:
    tree = Node(1, Node(2), Node(3))
    assert preorder(tree) == [1, 2, 3]


def test_bfs() -> None:
    graph = {"a": ["b", "c"], "b": ["d"], "c": [], "d": []}
    assert bfs("a", graph) == ["a", "b", "c", "d"]


def test_topo_sort_cycle() -> None:
    graph = {"a": ["b"], "b": ["a"]}
    with pytest.raises(ValueError):
        topo_sort(graph)
```

Run:

```bash
python3 -m pytest -q
```

## Validation

- traversal order is deterministic on the provided fixtures
- BFS marks visited nodes at enqueue time
- topo sort raises on cyclic input

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/trees-graphs
```

## Discussion

This lab covers the basic traversal machinery that reappears in dependency analysis, rollout ordering, ownership graphs, and topology reasoning.
