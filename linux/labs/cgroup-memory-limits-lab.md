---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - linux/namespaces-cgroups.md
---

# Lab: cgroup v2 Memory Limits and OOM Behavior

**Type**: Hands-on Lab
**Section**: linux/namespaces-cgroups.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Linux host with cgroup v2 enabled; `systemd-run`; `python3`; `sudo` access; optional swap enabled for the swap exercise

## Objective

Create transient cgroup v2-backed systemd units with explicit memory controls, then observe three behaviors directly from the kernel interfaces:

- `memory.high` causing reclaim pressure and throttling
- `memory.max` acting as a hard cap that leads to an OOM kill
- `memory.swap.max` determining whether the cgroup may push anonymous memory into swap

The goal is to move this from theory to mechanism: you will watch `memory.current`, `memory.stat`, and `memory.events` change while a process allocates memory, then correlate that with the unit state and kernel logs.

## Prerequisites

### Software

- `systemd-run`
- `systemctl`
- `journalctl`
- `python3`
- standard shell tools: `cat`, `watch`, `grep`, `sed`

### Host requirements

- A modern Linux distribution running cgroup v2
- Root or `sudo` access
- Optional:
  swap enabled if you want to observe `memory.swap.current`

### Prior Reading

- [Namespaces and Cgroups](../namespaces-cgroups.md)

## Setup

Verify cgroup v2 is active:

```bash
mount | grep cgroup2
stat -fc %T /sys/fs/cgroup
```

Expected output highlights:

```text
cgroup on /sys/fs/cgroup type cgroup2 ...
cgroup2fs
```

Check whether swap is enabled:

```bash
swapon --show
```

If the command prints no rows, you can still complete the `memory.high` and OOM exercises, but skip the swap-specific part.

Create a working directory:

```bash
mkdir -p ~/labs/linux/cgroup-memory
cd ~/labs/linux/cgroup-memory
```

Create `hog.py`:

```python
#!/usr/bin/env python3
import argparse
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument("--chunk-mb", type=int, default=8)
parser.add_argument("--target-mb", type=int, default=256)
parser.add_argument("--sleep", type=float, default=0.25)
parser.add_argument("--hold-seconds", type=int, default=30)
args = parser.parse_args()

chunks = []
allocated = 0

try:
    while allocated < args.target_mb:
        b = bytearray(args.chunk_mb * 1024 * 1024)
        for i in range(0, len(b), 4096):
            b[i] = 1
        chunks.append(b)
        allocated += args.chunk_mb
        print(f"allocated_mb={allocated}", flush=True)
        time.sleep(args.sleep)

    print(f"holding_mb={allocated} for {args.hold_seconds}s", flush=True)
    time.sleep(args.hold_seconds)
    print("done", flush=True)
except MemoryError:
    print("python_memory_error", file=sys.stderr, flush=True)
    raise
```

Make it executable:

```bash
chmod +x hog.py
```

## Exercises

### Exercise 1: Observe `memory.high` before a hard limit

Start a transient unit with a soft threshold below its hard limit:

```bash
sudo systemd-run --unit=memhigh-lab \
  -p MemoryHigh=80M \
  -p MemoryMax=300M \
  -p MemorySwapMax=infinity \
  python3 "$PWD/hog.py" --target-mb 160 --hold-seconds 20
```

Capture the cgroup path:

```bash
CGROUP=$(systemctl show -p ControlGroup --value memhigh-lab.service)
echo "$CGROUP"
```

Expected output:

```text
/system.slice/memhigh-lab.service
```

In a second terminal, watch the cgroup counters while the process runs:

```bash
watch -n 0.5 "printf 'memory.current: '; cat /sys/fs/cgroup${CGROUP}/memory.current; \
echo '--- memory.events ---'; cat /sys/fs/cgroup${CGROUP}/memory.events"
```

Tail the service log in another terminal if you want to correlate allocation progress:

```bash
sudo journalctl -u memhigh-lab.service -f
```

Expected observations:

- `memory.current` rises as the script allocates memory
- the process continues running beyond `80M`
- `memory.events` shows a `high` counter greater than `0`
- `oom_kill` remains `0`

Typical `memory.events` snippet after the run:

```text
low 0
high 12
max 0
oom 0
oom_kill 0
```

Interpretation:

- `memory.high` is not a kill threshold
- crossing it causes reclaim pressure and throttling behavior

### Exercise 2: Trigger a hard cgroup OOM with `memory.max`

Now create a much smaller hard limit and disable swap:

```bash
sudo systemd-run --unit=memmax-lab \
  -p MemoryHigh=80M \
  -p MemoryMax=100M \
  -p MemorySwapMax=0 \
  python3 "$PWD/hog.py" --target-mb 256 --hold-seconds 60
```

Get the cgroup path:

```bash
CGROUP_MAX=$(systemctl show -p ControlGroup --value memmax-lab.service)
echo "$CGROUP_MAX"
```

Inspect the unit result:

```bash
systemctl status memmax-lab.service --no-pager
```

Expected output highlights:

```text
Process: ... ExecStart=python3 .../hog.py ...
Main PID: ... (code=killed, signal=KILL)
memmax-lab.service: Failed with result 'oom-kill'.
```

Inspect cgroup memory events:

```bash
sudo cat /sys/fs/cgroup${CGROUP_MAX}/memory.events
```

Expected output highlights:

```text
low 0
high 5
max 42
oom 1
oom_kill 1
```

Inspect the breakdown in `memory.stat`:

```bash
sudo sed -n '1,30p' /sys/fs/cgroup${CGROUP_MAX}/memory.stat
```

Expected fields to notice:

```text
anon ...
file ...
kernel_stack ...
pagetables ...
slab ...
```

Interpretation:

- `anon` is the primary category for the Python allocator here
- `file` would be higher for page cache heavy workloads
- `memory.events` is the clearest cgroup-local proof that the kill came from the memory controller

Confirm with kernel logs:

```bash
sudo journalctl -k -n 50 --no-pager | grep -Ei 'out of memory|killed process|memory cgroup'
```

Expected output usually contains lines like:

```text
Memory cgroup out of memory: Killed process 12345 (python3) total-vm:...
Killed process 12345 (python3) total-vm:...
```

This is the kernel-level confirmation that the cgroup hard limit caused the kill.

### Exercise 3: Compare swap allowed vs swap forbidden

First confirm you actually have swap:

```bash
swapon --show
```

If swap is enabled, run a unit that allows some swap headroom:

```bash
sudo systemd-run --unit=memswap-lab \
  -p MemoryMax=100M \
  -p MemorySwapMax=200M \
  python3 "$PWD/hog.py" --target-mb 160 --hold-seconds 20
```

Get the cgroup path:

```bash
CGROUP_SWAP=$(systemctl show -p ControlGroup --value memswap-lab.service)
echo "$CGROUP_SWAP"
```

Watch both memory and swap counters:

```bash
watch -n 0.5 "printf 'memory.current: '; cat /sys/fs/cgroup${CGROUP_SWAP}/memory.current; \
printf 'memory.swap.current: '; cat /sys/fs/cgroup${CGROUP_SWAP}/memory.swap.current; \
echo '--- memory.events ---'; cat /sys/fs/cgroup${CGROUP_SWAP}/memory.events"
```

Expected observations when swap is available:

- `memory.current` stays near the hard limit
- `memory.swap.current` rises above `0`
- the process may survive longer than the no-swap run

Now compare that with the previous `MemorySwapMax=0` unit. The key difference is not just performance:

- with swap allowed, the cgroup may push anonymous memory into swap
- with swap forbidden, it must reclaim or kill sooner

If your host has no swap enabled, record that the exercise is skipped and explain why `memory.swap.current` cannot increase.

### Exercise 4: Relate the result to Kubernetes

Summarize the mapping in your notes:

- container memory limits ultimately become cgroup memory controls
- `OOMKilled` in Kubernetes is the orchestrator-facing view of the same kernel mechanism you just observed
- `memory.events` and kernel logs explain why a process died more precisely than application logs alone

Optional commands on a Kubernetes node:

```bash
kubectl describe pod <pod>
kubectl get pod <pod> -o jsonpath='{.status.containerStatuses[*].lastState.terminated.reason}'
```

Expected output highlight:

```text
OOMKilled
```

## Validation

Pass criteria:

- `memory.events` for `memhigh-lab.service` shows `high > 0` and `oom_kill = 0`
- `memmax-lab.service` ends with an OOM-related failure result
- `memory.events` for `memmax-lab.service` shows `oom_kill = 1`
- kernel logs contain an OOM-kill message for the Python process
- if swap is enabled, `memory.swap.current` rises above `0` for the swap-enabled run

Useful validation commands:

```bash
systemctl status memhigh-lab.service --no-pager
systemctl status memmax-lab.service --no-pager
sudo cat /sys/fs/cgroup${CGROUP}/memory.events
sudo cat /sys/fs/cgroup${CGROUP_MAX}/memory.events
sudo journalctl -k -n 50 --no-pager | grep -Ei 'out of memory|killed process|memory cgroup'
```

## Teardown

Stop or reset the transient units:

```bash
sudo systemctl stop memhigh-lab.service 2>/dev/null || true
sudo systemctl stop memmax-lab.service 2>/dev/null || true
sudo systemctl stop memswap-lab.service 2>/dev/null || true

sudo systemctl reset-failed memhigh-lab.service 2>/dev/null || true
sudo systemctl reset-failed memmax-lab.service 2>/dev/null || true
sudo systemctl reset-failed memswap-lab.service 2>/dev/null || true
```

Remove the lab directory if you want a clean workspace:

```bash
rm -rf ~/labs/linux/cgroup-memory
```

## Discussion

This lab exposes three kernel truths that matter in production:

- `memory.high` is a pressure signal and throttling boundary, not a hard kill line
- `memory.max` is the boundary that turns memory pressure into a cgroup-local OOM event
- `memory.swap.max` determines whether the kernel can trade latency for survivability by pushing anonymous memory into swap

That maps directly to container operations:

- when a pod is OOM-killed, the kernel made a cgroup decision
- `memory.current`, `memory.stat`, and `memory.events` are the most direct evidence of what happened
- Kubernetes and container runtimes are wrappers around these same mechanisms, not separate memory systems

This lab used `systemd-run` to create clean transient units. If you need lower-level practice later, the same concepts can be exercised by writing directly to `/sys/fs/cgroup/<group>/memory.max`, `memory.high`, `memory.swap.max`, and `cgroup.procs`.
