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

# Testing and Tooling

## Key Questions
1. What should a good test suite for a filesystem or CLI tool actually prove?
2. When is mocking useful, and when does it only hide reality?
3. How do you catch accidental `O(n^2)` behavior before it becomes a production problem?
4. What code smells indicate a Python utility needs refactoring?
5. How do you make debugging faster by changing structure, not just adding prints?
6. What is the minimum tooling that materially improves maintainability?
7. How should tests cover negative paths and malformed input?
8. Where should performance checks live for small but important tools?

## Mental Model
Tests are executable claims about behavior. For systems-oriented Python code, the right question is not "is coverage high?" but "would this suite catch the failures that would hurt us in production?"

For automation and CLI tools, that usually means:

- real temp directories
- real command execution boundaries where practical
- explicit exit-code checks
- malformed input tests
- a few performance sanity checks for algorithm-heavy code

## Control Flow / Architecture
### Test layers
- unit tests:
  - pure transformations and edge cases
- integration tests:
  - real files, real temp directories, sometimes real subprocesses
- end-to-end tests:
  - invoke the CLI as a user would and assert stdout, stderr, and exit code

### Tooling baseline
A practical Python engineering baseline usually includes:

- formatter
- linter
- test runner
- type checker
- profiling or timing tools when performance matters

The point is not ceremony. It is keeping utilities from decaying into opaque scripts.

## Internal Mechanics
### What tests should prove
For a CLI or file-processing tool, verify:

- success exits with `0`
- failure exits nonzero
- stderr is informative on invalid input
- output content is correct, not just non-empty
- reruns do not corrupt state
- malformed input fails predictably

Golden files, table-driven cases, and temp-directory integration tests are usually enough.

### Mocking boundaries
Mock only where the real dependency is:

- slow
- nondeterministic
- dangerous
- impossible to provision in CI

Use real files and real paths whenever possible. A mock that only confirms an implementation detail is often worse than no test.

### Debugging workflow
Efficient debugging usually means:

1. reproduce on the smallest possible input
2. inspect the traceback carefully
3. add temporary logging at state boundaries
4. extract confusing logic into smaller functions if the code shape itself is hiding the bug

Use `pdb` when the state machine is complex enough that log statements are too blunt.

### Detecting performance problems
Common accidental slow patterns in Python:

- repeated membership checks against `list`
- repeated string concatenation in loops
- nested loops hidden inside simple container operations
- full-file reads where streaming would work

Simple tools:

- `timeit`
- `cProfile`
- small scaling tests against increasing input sizes

## Operational Relevance
- Testing discipline is what turns one-off scripts into dependable operational tools.
- Refactoring and type hints matter because these tools often survive much longer than planned.
- Performance sanity checks protect against data-shape growth making formerly acceptable code fail in production.

## Debugging / Failure Scenarios
### Scenario: test suite passes but CLI fails in production
Check whether tests covered:

- stdout versus stderr behavior
- exit code contracts
- real file encodings and malformed input
- actual command invocation instead of only internal functions

### Scenario: code is hard to debug
Typical smells:

- giant functions
- hidden globals
- dictionaries with undocumented shape passed everywhere
- side effects mixed directly into data transforms

### Scenario: performance degraded after a feature addition
Check whether:

- a list should have become a set or dict
- repeated scans replaced a one-time index build
- materialization was introduced where streaming used to exist

## Observability
Engineering tooling benefits from lightweight self-observability:

- total records processed
- failure counts by class
- runtime by major phase
- retry counts
- peak input or group sizes for algorithm-heavy code

These signals help connect correctness, performance, and operational behavior.

## References
- Python documentation: `unittest`, `pdb`, `timeit`, `cProfile`
- `pytest` documentation
- Fowler, "Refactoring"
- Slatkin, "Effective Python"

## Labs
- [CLI and File Processing Tool](./labs/cli-file-tool-lab.md)
- [CLI Regression Drill](./labs/cli-regression-drill.md)
- [Subprocess Supervisor](./labs/subprocess-supervisor-lab.md)
