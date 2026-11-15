---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/cli-scripting.md
---

# Lab: CLI and File Processing Tool in Python

**Type**: Hands-on Lab
**Section**: software-engineering/cli-scripting.md
**Difficulty**: Intermediate
**Time**: 60-90 min
**Requirements**: Python 3.10+; CPU-only

## Objective

Build a Python CLI that reads newline-delimited JSON from stdin or a file, filters records, writes results to stdout or a file, and safely invokes one subprocess as part of validation.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [CLI Scripting](../cli-scripting.md)

## Setup

```bash
mkdir -p ~/labs/software-engineering/cli-file-tool
cd ~/labs/software-engineering/cli-file-tool
python3 -m venv .venv
source .venv/bin/activate
mkdir -p tool tests
touch tool/app.py tests/test_app.py sample.ndjson
```

Create `sample.ndjson`:

```json
{"service":"api","level":"info","message":"started"}
{"service":"api","level":"error","message":"failed"}
{"service":"worker","level":"warn","message":"slow"}
```

## Exercises

### Exercise 1: Implement the CLI

Create `tool/app.py`:

```python
import argparse
import json
import subprocess
import sys
from pathlib import Path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="record-filter")
    parser.add_argument("--input", default="-")
    parser.add_argument("--output", default="-")
    parser.add_argument("--level", required=True)
    return parser


def iter_lines(input_arg: str):
    if input_arg == "-":
        for line in sys.stdin:
            yield line
        return

    path = Path(input_arg)
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            yield line


def main() -> int:
    args = build_parser().parse_args()
    output_lines: list[str] = []

    for raw_line in iter_lines(args.input):
        try:
            record = json.loads(raw_line)
        except json.JSONDecodeError as exc:
            print(f"invalid json: {exc}", file=sys.stderr)
            return 2
        if record.get("level") == args.level:
            output_lines.append(json.dumps(record))

    completed = subprocess.run(
        ["python3", "-c", "print('ok')"],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        print("subprocess validation failed", file=sys.stderr)
        return 3

    if args.output == "-":
        for line in output_lines:
            print(line)
    else:
        Path(args.output).write_text("\n".join(output_lines) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
```

### Exercise 2: Test the CLI

Create `tests/test_app.py`:

```python
import subprocess


def test_cli_filters_records() -> None:
    result = subprocess.run(
        ["python3", "tool/app.py", "--input", "sample.ndjson", "--level", "error"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0
    assert '"level": "error"' in result.stdout


def test_cli_rejects_bad_json(tmp_path) -> None:
    bad = tmp_path / "bad.ndjson"
    bad.write_text("{not-json}\n", encoding="utf-8")
    result = subprocess.run(
        ["python3", "tool/app.py", "--input", str(bad), "--level", "error"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode != 0
    assert "invalid json" in result.stderr.lower()
```

Run:

```bash
python3 -m pytest -q
python3 tool/app.py --input sample.ndjson --level warn
```

Expected output:

```text
{"service": "worker", "level": "warn", "message": "slow"}
```

## Validation

- stdin and file modes both work
- invalid JSON returns nonzero with actionable stderr output
- subprocess invocation uses an argument list, not `shell=True`
- output can be redirected safely

## Teardown

```bash
deactivate
rm -rf ~/labs/software-engineering/cli-file-tool
```

## Discussion

This lab covers the practical engineering boundary of Python systems work: argument parsing, streaming files, JSON handling, subprocess safety, and testable CLI behavior.
