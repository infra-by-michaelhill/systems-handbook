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

# Subprocesses, Streams, and Supervision

## Key Questions
1. When is `subprocess.run` enough, and when do you need `Popen`?
2. How should a Python tool stream subprocess stdout and stderr safely?
3. Why are exit codes and timeouts part of the control contract?
4. How do you avoid shell injection?
5. What should a supervisor do when a subprocess hangs or exits nonzero?
6. How do environment variables and working directories affect reproducibility?
7. What deadlocks happen when pipes are handled poorly?
8. How do you make subprocess-heavy tooling observable enough to support?

## Mental Model
Subprocess code is process orchestration, not string manipulation.

The supervising Python code owns:

- the command shape
- environment and working directory
- timeout and cancellation policy
- stdout and stderr handling
- exit-status interpretation

## Control Flow / Architecture
### Safe subprocess workflow
1. Build the command as an argument list.
2. Set explicit environment and working directory if they matter.
3. Choose capture, stream, or inherit behavior for stdout and stderr.
4. Enforce a timeout for nontrivial commands.
5. Convert exit status into a clear success or failure contract.

### API choice
- `subprocess.run`:
  - simple request/response execution
- `subprocess.Popen`:
  - long-lived processes, streamed output, supervision, custom lifecycle handling

## Internal Mechanics
### Argument lists versus shell strings
Prefer:

```python
["kubectl", "get", "pods", "-n", namespace]
```

instead of interpolated shell strings.

### Streaming output
Use `Popen` when:

- output should be processed incrementally
- the process may run for a long time
- supervision logic needs mid-flight visibility

Be deliberate about pipe handling. Deadlocks happen when a child writes to a pipe that the parent never drains.

### Timeouts and signals
Timeouts should not only kill the process. They should also explain:

- which command timed out
- how long it ran
- whether a partial result was produced

### Supervision
A minimal supervisor usually owns:

- process start
- output handling
- timeout enforcement
- termination escalation
- structured result reporting

## Operational Relevance
- Most infrastructure automation eventually wraps real system tools.
- Clear subprocess supervision keeps failures obvious instead of leaving behind hanging helpers and silent nonzero exits.
- Streaming output is essential for long-running cluster and build commands.

## Debugging / Failure Scenarios
### Scenario: subprocess hangs forever
Check:

- missing timeout
- blocked pipe reads
- child waiting on stdin unexpectedly
- leaked child processes from earlier failures

### Scenario: command works in shell but not in Python
Check:

- environment variables
- working directory
- PATH differences
- shell-only syntax accidentally relied upon

### Scenario: output is missing or truncated
Check whether the supervisor exited before draining remaining output or killed the process without flushing.

## Observability
Useful subprocess signals:

- command duration
- exit code by command class
- timeout count
- stderr line count
- restart count for supervised commands

## References
- Python documentation: `subprocess`, `signal`, `selectors`
- Stevens and Rago, "Advanced Programming in the UNIX Environment"

## Labs
- [CLI and File Processing Tool](./labs/cli-file-tool-lab.md)
- [Subprocess Supervisor](./labs/subprocess-supervisor-lab.md)
