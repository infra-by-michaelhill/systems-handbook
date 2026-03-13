---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/collective-communication.md
---

# Incident Drill: NCCL Collective Hang

**Type**: Incident Drill
**Section**: compute-platforms/collective-communication.md
**Time**: 45–60 min
**Environment**: 2+ GPU machine (or 2+ CPU processes with torchrun)

## Scenario

A multi-GPU training job has been running for 2 hours. All monitoring shows GPU utilization dropped to 0%. The training loop has not advanced a step in 15 minutes. There are no error messages in the logs — the process is alive but silent. The on-call engineer has been paged.

**Production analog**: this is the most common large-scale training failure mode. NCCL hangs indefinitely when one rank fails to reach a collective barrier. The failure is invisible without configured timeouts and per-rank health monitoring.

## Prerequisites and Setup

### Software

```bash
pip install torch==2.2.0
```

### Environment

```bash
mkdir -p ~/labs/nccl-hang-drill && cd ~/labs/nccl-hang-drill
```

Create a minimal distributed training loop that will hang when a rank is killed:

```bash
cat > training_loop.py << 'EOF'
"""
Simulated distributed training loop.
Run with: torchrun --nproc_per_node=2 training_loop.py
"""
import os, time, torch, torch.distributed as dist, torch.nn as nn

dist.init_process_group("nccl" if torch.cuda.is_available() else "gloo")
rank = dist.get_rank()
device = f"cuda:{rank}" if torch.cuda.is_available() else "cpu"

model = nn.Linear(1024, 1024).to(device)
optimizer = torch.optim.Adam(model.parameters())

TOTAL_STEPS = 1000
print(f"[rank {rank}] Starting training loop ({TOTAL_STEPS} steps)")

for step in range(TOTAL_STEPS):
    x = torch.randn(64, 1024, device=device)
    loss = model(x).mean()
    loss.backward()

    # Simulate one rank dying partway through training
    if rank == 1 and step == 5:
        print(f"[rank {rank}] Simulating process crash at step {step}")
        os._exit(1)  # Hard kill — skips Python cleanup, rank 0 will hang at next AllReduce

    # AllReduce gradient for param 0 (represents DDP gradient sync)
    grad = list(model.parameters())[0].grad
    if grad is not None:
        dist.all_reduce(grad)

    optimizer.step()
    optimizer.zero_grad()

    if rank == 0 and step % 2 == 0:
        print(f"[rank {rank}] Step {step} complete  loss={loss.item():.4f}")

dist.destroy_process_group()
EOF
```

## Fault Injection

Launch the training job. Rank 1 will hard-exit at step 5, leaving rank 0 hanging at the next `all_reduce`:

```bash
torchrun --nproc_per_node=2 training_loop.py
```

You will see output up to step 4, then rank 0 stops printing entirely. The process does not exit.

Expected output before hang:
```
[rank 0] Starting training loop (1000 steps)
[rank 1] Starting training loop (1000 steps)
[rank 0] Step 0 complete  loss=0.0023
[rank 0] Step 2 complete  loss=0.0021
[rank 0] Step 4 complete  loss=0.0019
[rank 1] Simulating process crash at step 5
```

Then silence. Rank 0 is now blocked in `dist.all_reduce()` waiting for rank 1, which no longer exists.

**Leave this process running** in the first terminal. Open a second terminal for diagnosis.

## Symptoms

In the second terminal, observe the symptoms:

```bash
# GPU utilization
nvidia-smi

# Expected: 0% SM utilization, non-zero memory (model is loaded)
# +---------+-----------------------+----------------------+
# | GPU  0  | ...                  |                      |
# |   0%    22W | 2131MiB / 80GB    |     0%      Default |
```

```bash
# Process is alive (rank 0 still running)
ps aux | grep training_loop | grep -v grep

# Expected: one Python process alive (rank 0)
# michaelhill  12345  99.0  0.1  python training_loop.py
```

```bash
# Training has not advanced
# (In a real job: check your metrics dashboard — loss curve flat, step counter frozen)
```

Key symptom pattern: **process alive, GPU utilization 0%, no output, no error**. This is the NCCL hang signature.

## Investigation

### Step 1: Confirm which rank is alive

```bash
# Count running training processes
ps aux | grep "training_loop.py" | grep -v grep | wc -l
```

Expected: `1` (only rank 0 alive; rank 1 has exited).

In a real multi-node cluster:
```bash
# SSH to each node and check
for node in node01 node02 node03 node04; do
    echo "=== $node ==="
    ssh $node "ps aux | grep python | grep -v grep | wc -l"
done
```

### Step 2: Check GPU utilization per rank

```bash
nvidia-smi --query-gpu=index,utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits
```

Expected:
```
0, 0, 2131, 81920
```

0% SM utilization with memory allocated = process is alive but doing no compute. It is blocked on a collective.

In a real cluster: check all nodes. The node with `memory.used=0` (or missing entirely) is the dead rank.

### Step 3: Identify the blocked collective with NCCL_DEBUG

Kill the hung process first, then relaunch with debug logging:

```bash
# Kill the hung process (Ctrl+C in first terminal, or:)
pkill -f training_loop.py

# Relaunch with NCCL debug logging
NCCL_DEBUG=INFO torchrun --nproc_per_node=2 training_loop.py 2>&1 | tee nccl_debug.log
```

While it's running, look for the collective it hangs on. After rank 1 exits, rank 0 will continue to the next `all_reduce` and block. In the debug log:

```bash
grep -E "NCCL INFO|all_reduce|Rank|hang" nccl_debug.log | tail -30
```

Expected relevant lines before the hang:
```
NCCL INFO Comm 0x55a1b2c3d4e0 rank 0 nranks 2 cudaDev 0
NCCL INFO AllReduce: opCount 5 sendbuff 0x...  count 1048576 datatype 0 op 0
```

After rank 1 dies, no further NCCL INFO lines appear for rank 0 — it is waiting for the peer.

### Step 4: Check network connectivity (inter-node scenario)

For multi-node hangs, verify IB link health:

```bash
# InfiniBand port state (should be "Active")
ibstat | grep -A2 "Port 1"

# Expected healthy:
# Port 1:
#     State: Active
#     Physical state: LinkUp

# Expected failed:
# Port 1:
#     State: Down
#     Physical state: Polling
```

```bash
# Check for IB errors (symbol errors, link-down events)
perfquery 2>/dev/null || echo "perfquery not available — use ibstat"

# High SymbolErrors or LinkDownedCounter indicates link instability
```

```bash
# Check for TCP connectivity issues (if using IP-based NCCL transport)
ss -tnp | grep 12355   # MASTER_PORT

# If NCCL fell back to TCP and the connection is stuck:
# ESTABLISHED with no data moving = hung TCP collective
```

### Step 5: Check for OOM kill (rank killed by kernel)

```bash
dmesg | tail -50 | grep -E "Killed|oom_kill|Out of memory"

# If a rank was OOM-killed:
# [123456.789] Killed process 12346 (python) total-vm:12345678kB, ...
```

OOM kill is silent from the surviving rank's perspective — same hang symptoms.

### Step 6: Verify NCCL timeout is not configured

```bash
# Check if NCCL_TIMEOUT is set
echo "NCCL_TIMEOUT=${NCCL_TIMEOUT:-not set}"

# If not set: the job will hang forever.
# If set to e.g. 1800: the job will abort after 30 minutes with:
# NCCL WARN timeout in ncclAllReduceRing
```

## Resolution

### Immediate: terminate the hung job

```bash
pkill -f training_loop.py
# Or on a cluster: scancel <job_id> / qdel <job_id>
```

### Remediation 1: Add NCCL timeout

Relaunch with a timeout so future hangs self-terminate:

```bash
NCCL_TIMEOUT=300 torchrun --nproc_per_node=2 training_loop.py
```

With timeout=300 (5 minutes), when rank 1 dies, rank 0 will abort after 5 minutes with:
```
NCCL WARN Timeout in ncclAllReduce
terminate called after throwing an instance of 'std::runtime_error'
  what(): NCCL error in: ../torch/csrc/distributed/c10d/ProcessGroupNCCL.cpp:1375,
  unhandled system error (run with NCCL_DEBUG=INFO for details)
```

This is far better than a silent hang: the job fails fast, the error is logged, and checkpoints can be validated for restart.

### Remediation 2: Add a watchdog barrier check

```bash
cat > training_loop_hardened.py << 'EOF'
import os, time, threading, torch, torch.distributed as dist, torch.nn as nn

dist.init_process_group("nccl" if torch.cuda.is_available() else "gloo")
rank = dist.get_rank()
device = f"cuda:{rank}" if torch.cuda.is_available() else "cpu"

# Watchdog: if no step completes within 60s, assume hang and exit
last_step_time = [time.time()]
WATCHDOG_TIMEOUT = 60

def watchdog():
    while True:
        time.sleep(10)
        if time.time() - last_step_time[0] > WATCHDOG_TIMEOUT:
            print(f"[rank {rank}] WATCHDOG: no step in {WATCHDOG_TIMEOUT}s, aborting", flush=True)
            os._exit(1)

threading.Thread(target=watchdog, daemon=True).start()

model = nn.Linear(1024, 1024).to(device)
optimizer = torch.optim.Adam(model.parameters())

for step in range(20):
    x = torch.randn(64, 1024, device=device)
    loss = model(x).mean()
    loss.backward()

    grad = list(model.parameters())[0].grad
    if grad is not None:
        dist.all_reduce(grad)

    optimizer.step()
    optimizer.zero_grad()
    last_step_time[0] = time.time()

    if rank == 0:
        print(f"[rank {rank}] Step {step} complete  loss={loss.item():.4f}")

dist.destroy_process_group()
EOF

# This version completes cleanly (no injected fault)
torchrun --nproc_per_node=2 training_loop_hardened.py
```

### Verify the fix

```bash
# Confirm NCCL timeout environment variable is propagated to all ranks
NCCL_TIMEOUT=300 NCCL_DEBUG=WARN torchrun --nproc_per_node=2 training_loop.py 2>&1 | \
    grep -E "NCCL WARN Timeout|Step|crash"
```

Expected: rank 1 crashes at step 5, then after ~5 minutes rank 0 times out with `NCCL WARN Timeout` instead of hanging forever.

## Post-Drill Review

**What monitoring would have caught this earlier?**

1. **Per-step heartbeat metric**: emit a counter increment after each successful training step. Alert if the counter has not incremented in > 2× the expected step time. This catches hangs within minutes rather than hours.

2. **Per-rank GPU utilization**: alert if any rank drops to 0% SM utilization during expected training time. A brief dip is normal (data loading, checkpointing); sustained 0% is not.

3. **Per-rank process health check**: a sidecar process that verifies all rank PIDs are alive every 30 seconds. If any rank is missing, alert and optionally kill the job.

4. **NCCL barrier timing histogram**: log the time each rank spends blocked at the AllReduce barrier per step. A rank consistently at 0ms (never waiting) and another rank consistently at 50ms (always waiting) identifies the straggler before it becomes a hang.

**What runbook entry would you write?**

```
Symptom: Training job frozen, GPU util 0%, no error, process alive
1. Check process count per node (expected: ranks_per_node processes per node)
2. Check `dmesg` for OOM kills on all nodes
3. Check IB port state with `ibstat` on all nodes
4. Kill job; relaunch with NCCL_TIMEOUT=1800 and NCCL_DEBUG=WARN
5. On next hang: grep logs for "NCCL WARN" to identify failing rank
6. File ticket for hardware inspection if IB errors > 0
```

**What automation would prevent manual intervention?**

- Set `NCCL_TIMEOUT=1800` as a cluster-wide default in the job submission wrapper.
- Add a Kubernetes Pod liveness probe that checks the heartbeat metric; automatically restart the job on failure.
- Use a fault-tolerant training framework (TorchElastic / `torch.distributed.elastic`) that can restart individual failed ranks rather than aborting the whole job.
