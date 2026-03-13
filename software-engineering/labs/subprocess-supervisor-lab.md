---
type: lab
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/subprocesses-streams-and-supervision.md
---

# Lab: Subprocess Supervisor in Python

**Type**: Hands-on Lab
**Section**: software-engineering/subprocesses-streams-and-supervision.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Build a small Python supervisor that starts a subprocess, streams output, enforces a timeout, and returns structured result data.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Subprocesses, Streams, and Supervision](../subprocesses-streams-and-supervision.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/subprocess-supervisor
cd ~/labs/software-engineering/subprocess-supervisor
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src
touch src/supervisor.py
```

## Exercises

### Exercise 1: Implement the supervisor

Create `src/supervisor.py`:

```python
from __future__ import annotations

import queue
import subprocess
import threading
from dataclasses import dataclass, field
from time import monotonic


@dataclass
class RunResult:
    returncode: int | None
    timed_out: bool
    lines: list[str] = field(default_factory=list)
    elapsed_s: float = 0.0


def _reader(pipe, out_queue: "queue.Queue[str]") -> None:
    try:
        for line in pipe:
            out_queue.put(line.rstrip("\\n"))
    finally:
        pipe.close()


def run_command(cmd: list[str], timeout_s: float) -> RunResult:
    start = monotonic()
    process = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    assert process.stdout is not None
    out_queue: "queue.Queue[str]" = queue.Queue()
    reader = threading.Thread(target=_reader, args=(process.stdout, out_queue), daemon=True)
    reader.start()

    timed_out = False
    try:
        process.wait(timeout=timeout_s)
    except subprocess.TimeoutExpired:
        timed_out = True
        process.kill()
        process.wait()

    reader.join(timeout=1.0)
    lines: list[str] = []
    while not out_queue.empty():
        lines.append(out_queue.get())
    return RunResult(
        returncode=process.returncode,
        timed_out=timed_out,
        lines=lines,
        elapsed_s=monotonic() - start,
    )


if __name__ == "__main__":
    result = run_command(
        [
            "python3",
            "-c",
            "import time; print('start'); time.sleep(0.2); print('done')",
        ],
        timeout_s=0.1,
    )
    print(result)
```

### Exercise 2: Run a success case and a timeout case

Success case:

```bash
python3 - <<'PY'
from src.supervisor import run_command

result = run_command(["python3", "-c", "print('hello')"], timeout_s=1.0)
print(result)
PY
```

Timeout case:

```bash
python3 src/supervisor.py
```

Expected outcome:

- the success case returns `timed_out=False` and includes `hello`
- the timeout case returns `timed_out=True`

### Exercise 3: Add structured interpretation

Extend `run_command` to print or log:

- the command
- elapsed time
- whether timeout occurred
- number of output lines captured

## Validation

- success case captures subprocess output
- timeout case kills the child and returns cleanly
- result data includes exit status, timeout state, output, and elapsed time

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/subprocess-supervisor
```

## Discussion

This lab turns subprocess handling into an explicit control loop. The key lesson is that timeouts, stream handling, and structured result reporting are part of the contract, not optional polish.
