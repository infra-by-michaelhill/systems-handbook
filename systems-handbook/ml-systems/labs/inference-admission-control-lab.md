---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/inference-autoscaling-and-admission-control.md
---

# Lab: Inference Admission Control

**Type**: Hands-on Lab
**Section**: ml-systems/inference-autoscaling-and-admission-control.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Python 3.10+

## Objective

Implement a small token-budget admission controller and observe how queue caps and rejection behavior protect tail latency under bursty request mixes.

## Setup

```bash
mkdir -p ~/labs/ml-systems/inference-admission
cd ~/labs/ml-systems/inference-admission
python3 -m venv .venv
source .venv/bin/activate
mkdir -p src tests
touch src/admission.py tests/test_admission.py
```

## Exercises

### Exercise 1: Implement the controller

Create `src/admission.py`:

```python
from dataclasses import dataclass


@dataclass
class Request:
    prompt_tokens: int
    max_new_tokens: int
    tenant: str


class AdmissionController:
    def __init__(self, max_active_tokens: int, max_queue_tokens: int) -> None:
        self.max_active_tokens = max_active_tokens
        self.max_queue_tokens = max_queue_tokens
        self.active_tokens = 0
        self.queued_tokens = 0

    def try_admit(self, request: Request) -> str:
        needed = request.prompt_tokens + request.max_new_tokens
        if self.active_tokens + needed <= self.max_active_tokens:
            self.active_tokens += needed
            return "admit"
        if self.queued_tokens + needed <= self.max_queue_tokens:
            self.queued_tokens += needed
            return "queue"
        return "reject"

    def complete(self, request: Request) -> None:
        released = request.prompt_tokens + request.max_new_tokens
        self.active_tokens = max(0, self.active_tokens - released)
```

### Exercise 2: Add tests

Create `tests/test_admission.py`:

```python
from src.admission import AdmissionController, Request


def test_admit_then_queue_then_reject() -> None:
    ctl = AdmissionController(max_active_tokens=1000, max_queue_tokens=500)
    a = Request(prompt_tokens=400, max_new_tokens=200, tenant="a")
    b = Request(prompt_tokens=300, max_new_tokens=200, tenant="b")
    c = Request(prompt_tokens=400, max_new_tokens=200, tenant="c")
    assert ctl.try_admit(a) == "admit"
    assert ctl.try_admit(b) == "queue"
    assert ctl.try_admit(c) == "reject"


def test_complete_releases_budget() -> None:
    ctl = AdmissionController(max_active_tokens=1000, max_queue_tokens=500)
    req = Request(prompt_tokens=300, max_new_tokens=200, tenant="a")
    assert ctl.try_admit(req) == "admit"
    ctl.complete(req)
    assert ctl.active_tokens == 0
```

Run:

```bash
python3 -m pytest -q
```

Expected output:

```text
2 passed
```

### Exercise 3: Burst simulation

Run:

```bash
python3 - <<'PY'
from src.admission import AdmissionController, Request

ctl = AdmissionController(max_active_tokens=4000, max_queue_tokens=2000)
requests = [
    Request(300, 300, "chat"),
    Request(300, 300, "chat"),
    Request(2000, 1000, "long-doc"),
    Request(300, 300, "chat"),
    Request(300, 300, "chat"),
]

for req in requests:
    print(req.tenant, req.prompt_tokens + req.max_new_tokens, ctl.try_admit(req), ctl.active_tokens, ctl.queued_tokens)
PY
```

Explain why letting the long request queue or admit changes the latency shape for the smaller chat requests.

## Validation

- you can show how token-budget admission differs from naive request-count admission
- queued and rejected work become explicit instead of hidden latency
- the controller protects active capacity from one oversized request mix

## Teardown

```bash
deactivate
rm -rf ~/labs/ml-systems/inference-admission
```

## Discussion

This lab is intentionally simple. The point is to make token-budget admission feel concrete before the control plane adds tenant policy, priorities, and autoscaling.
