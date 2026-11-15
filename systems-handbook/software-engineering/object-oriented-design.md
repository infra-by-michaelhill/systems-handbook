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

# Object-Oriented Design

## Key Questions
1. When should logic live in a class instead of a set of functions?
2. Why is composition usually safer than inheritance in production tooling?
3. How do `Protocol` and duck typing help define interfaces without heavy framework machinery?
4. When does `@dataclass(frozen=True)` improve correctness?
5. How do you refactor a giant procedural script into testable pieces without building an unnecessary object hierarchy?
6. Where should side effects live in a Python codebase?
7. How do you model validation and domain errors cleanly?
8. What review heuristics catch overengineering early?

## Mental Model
Good Python design is about making ownership, side effects, and invariants obvious. Most systems-facing Python code does not need complex object models. It needs:

- clear data models
- explicit boundaries for I/O and time
- small components with narrow responsibilities
- enough abstraction to swap dependencies cleanly, but not so much that behavior becomes hard to trace

The goal is maintainable operational software, not maximal OOP.

## Control Flow / Architecture
### A healthy shape for a small tool
1. Parse input into typed or well-structured data.
2. Run pure transformation or decision logic.
3. Perform side effects through explicit boundary objects or functions.
4. Return or emit results with a narrow API surface.

### Common object roles
- value objects:
  - configuration, records, parsed entities
- service objects:
  - coordinate multiple dependencies
- boundary adapters:
  - filesystem, subprocess, clock, HTTP, database access
- strategy-like components:
  - choose one of several behaviors behind a shared interface

## Internal Mechanics
### When classes help
Use a class when one or more of these are true:

- state needs to live across multiple method calls
- the object owns a lifecycle
- multiple methods naturally share invariants
- you want interchangeable implementations behind a behavior contract

Use plain functions when the code is just transforming inputs to outputs.

### Composition over inheritance
Inheritance works best for true subtype relationships. In tooling code, that is rarer than it looks.

Composition is usually better because:

- dependencies are explicit in the constructor
- behavior is easier to replace in tests
- there is less hidden coupling to parent class behavior
- giant class trees do not form accidentally

```python
from dataclasses import dataclass
from pathlib import Path

@dataclass(frozen=True)
class Config:
    source: Path
    verbose: bool = False


class FileLoader:
    def read_text(self, path: Path) -> str:
        return path.read_text(encoding="utf-8")


class ConfigService:
    def __init__(self, loader: FileLoader) -> None:
        self._loader = loader

    def load(self, config: Config) -> str:
        return self._loader.read_text(config.source)
```

### Interfaces with `Protocol`
`Protocol` lets you define behavior contracts without forcing callers into one inheritance tree.

```python
from typing import Protocol


class Clock(Protocol):
    def now(self) -> float:
        ...
```

Any object with a compatible `now()` method fits. That matches Python's duck-typing model while keeping design intent visible.

### Dataclasses and state design
Use `dataclass` when the object is mostly data with lightweight behavior.

Important habits:

- `default_factory` for mutable fields
- `frozen=True` for value objects that should not change
- separate parsed config from runtime state

This reduces accidental mutation and makes test fixtures cheap to build.

### Side effects and dependency injection
Inject side-effecting dependencies such as:

- clock
- environment reader
- subprocess runner
- file loader
- API client

This is less about framework-style inversion and more about keeping behavior deterministic.

### Refactoring path
When turning a large script into maintainable code:

1. extract pure functions first
2. identify repeated state and model it explicitly
3. isolate I/O into boundary helpers or small objects
4. create interfaces only where multiple implementations are plausible

## Operational Relevance
- Clear ownership reduces production debugging time.
- Explicit side-effect boundaries make tests realistic without heavy mocking.
- Value objects make configuration handling safer and easier to log.
- Composition keeps operational code flexible when integrations change.

## Debugging / Failure Scenarios
### Scenario: script is hard to test
Typical causes:

- file I/O embedded deep inside business logic
- time or environment reads scattered throughout the code
- hidden mutation of shared module-level state

Refactor by pulling those behaviors to the boundary and injecting them.

### Scenario: subclass tree is growing
That is often a sign the code wants:

- a dispatch table
- composition
- a few strategy objects behind a simple protocol

### Scenario: config handling is brittle
Check whether:

- raw dictionaries are passed everywhere
- fields are validated too late
- defaults are implicit and scattered

This usually wants a single parsed config object.

## Observability
Design choices directly affect observability:

- boundary objects are natural places for logs and timing
- typed config objects make logs clearer
- domain-specific exceptions produce better failure messages than generic `ValueError`

The easiest code to observe is code with explicit boundaries and explicit state transitions.

## References
- Python documentation: `dataclasses`, `typing`, `abc`
- Percival and Gregory, "Architecture Patterns with Python"
- Fowler, "Refactoring"

## Labs
- [CLI and File Processing Tool](./labs/cli-file-tool-lab.md)
