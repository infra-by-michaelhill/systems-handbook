---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - service-architecture/foundations.md
  - service-architecture/timeouts-retries-idempotency.md
---

# Lab: Deadline Budgets and Bounded Retries

**Type**: Hands-on Lab
**Section**: service-architecture/timeouts-retries-idempotency.md
**Difficulty**: Intermediate
**Time**: 60-90 min
**Requirements**: Python 3.10+; CPU-only

## Objective
Build a tiny two-hop service path in Python and observe how unbounded waits differ from explicit deadlines, bounded retries, and jittered backoff.

## Prerequisites

### Software
- `python3 --version` (3.10+)

### Prior Reading
- [Service Architecture Foundations](../foundations.md)
- [Timeouts, Retries, and Idempotency](../timeouts-retries-idempotency.md)

## Setup

```bash
mkdir -p ~/labs/service-architecture/deadline-budget
cd ~/labs/service-architecture/deadline-budget
python3 -m venv .venv
source .venv/bin/activate
mkdir -p app
touch app/downstream.py app/client.py
```

Create `app/downstream.py`:

```python
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from time import sleep


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path == "/fast":
            delay = 0.05
            code = 200
        elif self.path == "/slow":
            delay = 1.20
            code = 200
        elif self.path == "/flaky":
            delay = 0.40
            code = 503
        else:
            delay = 0.02
            code = 404

        sleep(delay)
        self.send_response(code)
        self.end_headers()
        self.wfile.write(f"{self.path} {code}\n".encode())


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8081), Handler).serve_forever()
```

Create `app/client.py`:

```python
import random
import time
import urllib.error
import urllib.request


def fetch(path: str, timeout: float) -> tuple[int, str]:
    started = time.monotonic()
    req = urllib.request.Request(f"http://127.0.0.1:8081{path}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode().strip()
            return resp.status, f"{body} in {time.monotonic() - started:.2f}s"
    except urllib.error.HTTPError as exc:
        return exc.code, f"http {exc.code} in {time.monotonic() - started:.2f}s"
    except Exception as exc:
        return 599, f"{type(exc).__name__} in {time.monotonic() - started:.2f}s"


def call_with_budget(path: str, total_budget: float, retries: int) -> None:
    deadline = time.monotonic() + total_budget
    attempt = 0
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            print(f"{path}: budget exhausted before attempt {attempt + 1}")
            return

        per_hop = min(remaining, 0.35)
        attempt += 1
        status, detail = fetch(path, per_hop)
        print(f"{path}: attempt={attempt} status={status} {detail}")

        if status == 200:
            return
        if attempt > retries:
            return

        sleep_for = min(0.05 * (2 ** (attempt - 1)), 0.20)
        sleep_for += random.uniform(0.0, 0.03)
        time.sleep(sleep_for)


if __name__ == "__main__":
    print("No budget:")
    print(fetch("/slow", 2.0))
    print(fetch("/flaky", 2.0))
    print("\nBounded budgets:")
    call_with_budget("/slow", total_budget=0.80, retries=1)
    call_with_budget("/flaky", total_budget=0.80, retries=1)
```

Run the downstream service in one terminal:

```bash
python3 app/downstream.py
```

Run the client in another:

```bash
python3 app/client.py
```

## Exercises

### Exercise 1: Observe the baseline
- Run the client exactly as written.
- Notice that `/slow` consumes most of the caller budget in a single attempt.
- Notice that `/flaky` fails fast enough that one bounded retry fits inside the total deadline.

### Exercise 2: Remove the budget discipline
- In `call_with_budget`, change `per_hop = min(remaining, 0.35)` to `per_hop = 2.0`.
- Rerun the client.
- Observe how a single slow attempt destroys the end-to-end budget and makes retries meaningless.

### Exercise 3: Turn retries into amplification
- Change `retries=1` to `retries=4`.
- Lower the backoff cap or remove jitter.
- Rerun the client several times.
- Observe how the attempt count grows while success probability does not improve.

### Exercise 4: Add local concurrency control
- Wrap the `fetch` call behind a `threading.Semaphore(2)`.
- Start several client processes against `/slow`.
- Compare bounded local concurrency against an unbounded loop of callers.

## Validation
- `/slow` should demonstrate budget exhaustion before many attempts are possible.
- `/flaky` should show that bounded retries are useful only when the total deadline remains intact.
- Larger retry counts should increase attempt rate more than they increase success rate.
- Adding a semaphore should reduce local pile-up compared with unbounded concurrent callers.

## Teardown

```bash
deactivate
rm -rf ~/labs/service-architecture/deadline-budget
```

## Discussion
The point of this lab is not Python HTTP mechanics. The point is to make deadline budgeting visible. A retry policy is only healthy when it spends a shared budget and stops before failed work multiplies into more failed work.
