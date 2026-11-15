---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - observability/continuous-profiling.md
---

# Lab: eBPF CPU Flame Graph with perf and py-spy

**Type**: Hands-on Lab
**Section**: observability/continuous-profiling.md
**Difficulty**: Intermediate
**Time**: 45-75 min
**Requirements**: Linux host; `perf`; `git`; `python3`; `pip`; optional `bpftrace`; browser or SVG viewer

## Objective

Run a CPU-intensive Python workload, capture profiles with two methods, and generate a flame graph that you can interpret mechanically rather than aesthetically. The two profiling paths are:

- `perf` plus Brendan Gregg's FlameGraph tools
- `py-spy` as a runtime-aware profiler for Python

If `bpftrace` is available and your host permits it, you will also capture a stack-sampling view there and compare how the stacks differ. The point is not just to produce an SVG. It is to understand what profiling quality depends on and how to identify the real hot path.

## Prerequisites

### Software

Install the core tools on Debian/Ubuntu-like systems:

```bash
sudo apt-get update
sudo apt-get install -y linux-tools-common linux-tools-generic linux-tools-$(uname -r) git python3 python3-pip
```

Optional:

```bash
sudo apt-get install -y bpftrace
```

Install `py-spy`:

```bash
python3 -m pip install --user py-spy
export PATH="$HOME/.local/bin:$PATH"
```

Clone Brendan Gregg's FlameGraph tools:

```bash
mkdir -p ~/labs/observability
cd ~/labs/observability
git clone https://github.com/brendangregg/FlameGraph.git
```

### Permissions and host notes

- `perf` may require root or a permissive `perf_event_paranoid` setting
- `bpftrace` typically requires root
- if Python stacks look shallow under `perf`, that is part of the lab, not a failure

### Prior Reading

- [Continuous Profiling](../continuous-profiling.md)

## Setup

Create a working directory:

```bash
mkdir -p ~/labs/observability/flamegraph
cd ~/labs/observability/flamegraph
```

Create `cpu_hog.py`:

```python
#!/usr/bin/env python3
import math
import time


def busy_leaf(x):
    total = 0.0
    for i in range(20000):
        total += math.sqrt((i % 997) * x)
    return total


def medium_path():
    acc = 0.0
    for n in range(300):
        acc += busy_leaf(n + 1)
    return acc


def hot_loop():
    while True:
        medium_path()


if __name__ == "__main__":
    print("starting cpu_hog")
    time.sleep(1)
    hot_loop()
```

Make it executable:

```bash
chmod +x cpu_hog.py
```

Start the workload in one terminal:

```bash
python3 cpu_hog.py
```

In a second terminal, find its PID:

```bash
PID=$(pgrep -f cpu_hog.py | head -n 1)
echo "$PID"
```

Sanity-check that it is consuming CPU:

```bash
top -H -p "$PID"
```

Expected output highlight:

```text
PID USER ... %CPU ... COMMAND
12345 you  ... 99.0 ... python3
```

## Exercises

### Exercise 1: Capture a CPU profile with `perf`

Record 30 seconds of stack samples:

```bash
sudo perf record -F 99 -g -p "$PID" -- sleep 30
```

Expected output highlight:

```text
[ perf record: Woken up ... to write data ]
[ perf record: Captured and wrote ... perf.data ... ]
```

Convert the profile into folded stacks:

```bash
sudo perf script > out.perf
~/labs/observability/FlameGraph/stackcollapse-perf.pl out.perf > out.folded
head -n 5 out.folded
```

Generate the SVG flame graph:

```bash
~/labs/observability/FlameGraph/flamegraph.pl out.folded > perf-flame.svg
ls -lh perf-flame.svg
```

Open it in a browser:

```bash
python3 -m http.server 8000
```

Then visit `http://localhost:8000/perf-flame.svg`.

Expected result:

- a flame graph with a small number of dominant Python/native call paths
- if Python user-space frames are incomplete, you may see native interpreter frames dominating

This is still a valid result. It demonstrates symbolization and unwinding limits.

### Exercise 2: Identify the hot path from folded stacks

Find the heaviest folded stacks:

```bash
sort -k2 -nr out.folded | head -n 10
```

Expected output shape:

```text
python3;...;hot_loop;medium_path;busy_leaf  1234
python3;...;hot_loop;medium_path;busy_leaf  1208
```

Questions to answer:

1. Which function is the dominant leaf?
2. Which parent path makes it hot?
3. Is the flame graph wide at the leaf, the middle, or both?

Interpretation guide:

- width represents cumulative sample count
- x-position does not represent time
- a wide middle frame means many hot leaves share that parent path

### Exercise 3: Capture a Python-aware profile with `py-spy`

Record an SVG directly with `py-spy`:

```bash
py-spy record --pid "$PID" --duration 30 --rate 99 -o pyspy-flame.svg
ls -lh pyspy-flame.svg
```

Optional top-like view:

```bash
py-spy top --pid "$PID"
```

Open `pyspy-flame.svg` in the browser and compare it with `perf-flame.svg`.

Expected comparison points:

- `py-spy` often shows clearer Python function names
- `perf` may show more native frames and less interpreter structure
- both should still identify the same dominant logical hot path if profiling worked well

### Exercise 4: Optional `bpftrace` sampling

If `bpftrace` is installed and permitted on your host, run:

```bash
sudo bpftrace -e 'profile:hz:99 /pid == '$PID'/ { @[ustack] = count(); } interval:s:10 { exit(); }' > bpftrace-stacks.txt
head -n 40 bpftrace-stacks.txt
```

Expected result:

- aggregated stack samples printed as stack blocks with counts
- user-space symbols may be partial depending on the environment

This output is not a flame graph yet, but it gives the same conceptual signal:

- repeated stack blocks with high counts are the hot paths

### Exercise 5: Contrast on-CPU profiling with a waiting workload

Stop the CPU hog:

```bash
kill "$PID"
```

Create `sleepy.py`:

```python
#!/usr/bin/env python3
import time

while True:
    time.sleep(0.05)
```

Run it:

```bash
python3 sleepy.py
```

Capture its PID and record with `perf` again:

```bash
SLEEP_PID=$(pgrep -f sleepy.py | head -n 1)
sudo perf record -F 99 -g -p "$SLEEP_PID" -- sleep 15
sudo perf script > sleepy.perf
~/labs/observability/FlameGraph/stackcollapse-perf.pl sleepy.perf > sleepy.folded
~/labs/observability/FlameGraph/flamegraph.pl sleepy.folded > sleepy-flame.svg
```

Expected observation:

- the on-CPU profile is sparse or mostly scheduler/runtime overhead

Interpretation:

- on-CPU profiles answer where scheduled CPU time is spent
- they do not explain latency dominated by waiting

This is the practical reason off-CPU profiling exists.

## Validation

Pass criteria:

- you generated `perf-flame.svg`
- you generated `pyspy-flame.svg`
- you identified the dominant hot function from at least one profile
- you can explain that flame graph width is cumulative sample weight, not elapsed time
- you can explain why the waiting workload produces an unhelpful on-CPU profile

Useful validation commands:

```bash
ls -lh perf-flame.svg pyspy-flame.svg
sort -k2 -nr out.folded | head -n 5
```

## Teardown

Stop any remaining lab processes:

```bash
pkill -f cpu_hog.py || true
pkill -f sleepy.py || true
```

Stop the local HTTP server if you started it:

```bash
pkill -f 'python3 -m http.server 8000' || true
```

Remove the workspace if desired:

```bash
rm -rf ~/labs/observability/flamegraph
```

## Discussion

This lab demonstrates four operational points:

- flame graphs are statistical summaries of stack samples, not execution timelines
- profiling quality depends on symbolization and unwinding quality
- runtime-aware profilers can expose high-level frames that generic profilers miss
- on-CPU profiles are insufficient when the real bottleneck is waiting

In production, the next step is not manually generating SVGs forever. It is deploying continuous profiling so the same evidence is queryable by service, version, and incident window. The point of tools like Parca and Pyroscope is operational continuity, not prettier pictures.
