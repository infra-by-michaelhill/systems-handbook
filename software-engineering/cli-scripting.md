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

# CLI Scripting

## Key Questions
1. What separates a throwaway script from a reusable CLI tool?
2. How do you keep a Python CLI safe for piping and automation?
3. When should a tool stream input instead of loading it eagerly?
4. How do you invoke subprocesses safely without shell-injection risk?
5. Why are exit codes and stderr part of the public API of an operational tool?
6. How should a file-processing tool behave under partial failure?
7. When is `argparse` enough?
8. What minimal testing and logging make a CLI trustworthy?

## Mental Model
Production-quality CLI code is a small data pipeline with explicit contracts:

- parse arguments
- read from stdin or files
- transform records deterministically
- write results to stdout or a target path
- emit diagnostics to stderr
- return meaningful exit codes

The main failures are not fancy. They are unbounded memory use, shell injection, ambiguous output channels, and brittle error handling.

## Control Flow / Architecture
### Reliable CLI shape
1. Parse arguments with `argparse`.
2. Validate input paths and mode flags.
3. Stream records from stdin or files.
4. Transform records with pure functions where possible.
5. Write output and return a stable exit code.

### Boundary separation
Keep these concerns separate:

- parsing CLI arguments
- reading records
- transforming records
- subprocess or file side effects
- output formatting

This makes the CLI testable without mocking the entire program.

## Internal Mechanics
### `argparse` and command contracts
Use `argparse` by default for infrastructure and systems tooling.

```python
import argparse


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="record-filter")
    parser.add_argument("--input", default="-")
    parser.add_argument("--output", default="-")
    parser.add_argument("--level", choices=["info", "warn", "error"])
    parser.add_argument("--verbose", action="store_true")
    return parser
```

Good defaults:

- `-` means stdin/stdout
- help text is explicit
- invalid usage exits nonzero with useful text

### Streaming and files
Use `pathlib` and iterate line by line unless the file is known to be small.

```python
from pathlib import Path


def iter_lines(path: Path):
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            yield line.rstrip("\n")
```

Streaming avoids turning moderate or large inputs into memory bugs.

### Structured data handling
For most systems tools, the core formats are:

- JSON
- CSV
- line-oriented text
- newline-delimited JSON

Parse early, validate early, and emit actionable errors when records are malformed.

### Subprocess safety
Always pass an argument list unless you have a very specific reason not to.

```python
import subprocess


def run_wc(path: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["wc", "-l", path],
        capture_output=True,
        text=True,
        check=False,
    )
```

Avoid `shell=True` with untrusted input. In operational tooling, that is a preventable class of bug.

### Logging and exit behavior
Conventions that keep CLIs composable:

- stdout:
  - program output
- stderr:
  - diagnostics and errors
- exit code `0`:
  - success
- nonzero exit code:
  - invalid input, failed subprocess, or unrecoverable runtime issue

## Operational Relevance
- Many real systems roles involve writing one-off tools that later become permanent dependencies.
- Safe subprocess and file handling are table-stakes for automation.
- Streaming designs make tools resilient when the input size stops being small.
- Stable CLI contracts reduce operational surprises when tools are embedded in scripts, cron jobs, or pipelines.

## Debugging / Failure Scenarios
### Scenario: CLI works interactively but breaks in pipelines
Check:

- whether logs are going to stdout instead of stderr
- whether output formatting changed unexpectedly
- whether exit codes are meaningful

### Scenario: tool uses too much memory
Check for:

- `read()` or `readlines()` on large files
- collecting all transformed records before emitting any
- unnecessary JSON materialization for line-based workflows

### Scenario: subprocess behavior is unsafe
Check whether:

- `shell=True` is used
- user input is interpolated into a command string
- timeout and return-code handling are missing

### Scenario: rerunning the tool corrupts output
Check whether:

- writes are atomic or at least clearly staged
- dry-run mode exists for dangerous operations
- partial failure leaves behind ambiguous output files

## Observability
Good CLI instrumentation is lightweight:

- processed record count
- parse error count
- output record count
- elapsed time by phase
- subprocess exit codes

That is enough to make supportable tools without building a monitoring platform around them.

## References
- Python documentation: `argparse`, `pathlib`, `subprocess`, `logging`, `json`, `csv`
- Slatkin, "Effective Python"

## Labs
- [CLI and File Processing Tool](./labs/cli-file-tool-lab.md)
- [Subprocess Supervisor](./labs/subprocess-supervisor-lab.md)
