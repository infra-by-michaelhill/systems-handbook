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
  - software-engineering/cli-scripting.md
---

# Failure-Aware Python

## Key Questions
1. What implementation habits make a Python tool survivable under partial failure?
2. When should an action be made idempotent before retries are added?
3. How do retries, deadlines, and budgets fit together?
4. Why do staged workflows need explicit state transitions?
5. How should long-running tools checkpoint progress?
6. What cleanup must happen on exceptions and cancellations?
7. Why are structured logs more useful than ad hoc prints in failure handling?
8. How do file and network boundaries stay safe under interruption?

## Mental Model
Failure-aware Python is ordinary Python with explicit recovery boundaries.

The questions are:

- what work may be retried?
- what state must survive a crash?
- what side effects must be atomic or idempotent?
- what cleanup is mandatory if the process stops midway?

## Control Flow / Architecture
### Failure-aware workflow
1. Validate inputs early.
2. Separate planning from side effects.
3. Execute one explicit stage at a time.
4. Record progress at stable boundaries.
5. Make retries bounded and intentional.
6. Clean up or resume predictably after failure.

### Implementation pillars
- idempotent actions
- bounded retries with deadlines
- structured logs
- checkpointed progress
- atomic writes where possible
- explicit state transitions

## Internal Mechanics
### Idempotence first
Retries are safe only when the underlying action is idempotent or the side effect is protected with a unique key, staged write, or existence check.

### Retry budgets
Retries need:

- a maximum attempt count
- a deadline or overall budget
- backoff
- clear classification of retryable versus terminal errors

Retries without budgets are just loops that hide failure.

### State machines and phases
Long-running tooling gets clearer when phases are explicit:

- discover
- plan
- apply
- verify
- finalize

This also makes checkpointing and resumption much easier to reason about.

### Checkpointing and atomicity
Checkpoint progress after durable boundaries, not after every tiny step.

Useful patterns:

- write temp file then rename
- persist last successful item or batch
- keep structured result records for resumable work

### Cleanup
Cleanup should be boring and reliable:

- close files and subprocess handles
- release temp resources
- record partial failure before exiting

Context managers and `try/finally` exist for this reason.

## Operational Relevance
- Infrastructure code rarely fails all at once. It fails halfway through.
- Idempotence, cleanup, and staged state are what make reruns safe after interruption.
- Structured failure handling is the difference between "rerun it and hope" and repeatable operational tooling.

## Debugging / Failure Scenarios
### Scenario: rerunning the tool makes things worse
Check whether the action is truly idempotent or whether retry logic was added before state boundaries were made safe.

### Scenario: partial output exists after failure
Check whether writes are atomic and whether checkpoint files represent completed work or merely attempted work.

### Scenario: retries hide the real bug
Check whether terminal errors are being retried blindly and whether timeout budgets are too large to surface the problem promptly.

## Observability
Useful signals for failure-aware tooling:

- attempt count
- retryable versus terminal failure count
- stage-transition log entries
- checkpoint count and checkpoint age
- time spent in each phase

## References
- Python documentation: `logging`, `contextlib`, `tempfile`, `pathlib`
- SRE literature on retries, idempotence, and rollback safety

## Labs
- [CLI Regression Drill](./labs/cli-regression-drill.md)
- [Subprocess Supervisor](./labs/subprocess-supervisor-lab.md)
