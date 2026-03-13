---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/linked-lists-and-pointer-patterns.md
---

# Lab: Linked Lists and Pointer Patterns in Python

**Type**: Hands-on Lab
**Section**: software-engineering/linked-lists-and-pointer-patterns.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Implement the core pointer exercises that make linked-list reasoning mechanical: in-place reversal, middle-node detection, and cycle detection.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Linked Lists and Pointer Patterns](../linked-lists-and-pointer-patterns.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/linked-list-pointer
cd ~/labs/software-engineering/linked-list-pointer
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/linked_lists.py tests/test_linked_lists.py
```

## Exercises

### Exercise 1: Implement the node model and helpers

Create `src/linked_lists.py`:

```python
from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Node:
    value: int
    next: "Node | None" = None


def from_list(values: list[int]) -> Node | None:
    head = None
    for value in reversed(values):
        head = Node(value=value, next=head)
    return head


def to_list(head: Node | None, limit: int = 100) -> list[int]:
    out: list[int] = []
    current = head
    steps = 0
    while current is not None and steps < limit:
        out.append(current.value)
        current = current.next
        steps += 1
    return out
```

### Exercise 2: Implement the pointer routines

Extend `src/linked_lists.py`:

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


def middle_node(head: Node | None) -> Node | None:
    slow = head
    fast = head
    while fast is not None and fast.next is not None:
        slow = slow.next
        fast = fast.next.next
    return slow


def has_cycle(head: Node | None) -> bool:
    slow = head
    fast = head
    while fast is not None and fast.next is not None:
        slow = slow.next
        fast = fast.next.next
        if slow is fast:
            return True
    return False
```

### Exercise 3: Add tests

Create `tests/test_linked_lists.py`:

```python
from src.linked_lists import Node, from_list, has_cycle, middle_node, reverse, to_list


def test_reverse() -> None:
    head = from_list([1, 2, 3, 4])
    assert to_list(reverse(head)) == [4, 3, 2, 1]


def test_middle_node_odd_length() -> None:
    head = from_list([10, 20, 30, 40, 50])
    middle = middle_node(head)
    assert middle is not None
    assert middle.value == 30


def test_has_cycle_false() -> None:
    assert has_cycle(from_list([1, 2, 3])) is False


def test_has_cycle_true() -> None:
    first = Node(1)
    second = Node(2)
    third = Node(3)
    first.next = second
    second.next = third
    third.next = second
    assert has_cycle(first) is True
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
4 passed
```

## Validation

- list reversal preserves all nodes and order is reversed exactly once
- middle-node logic handles odd and even lengths predictably
- cycle detection terminates and returns the expected boolean

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/linked-list-pointer
```

## Discussion

This lab is less about linked lists in Python itself and more about precise pointer-state reasoning. The same discipline shows up later in buffer management, queue internals, and in-place data-structure transforms.
