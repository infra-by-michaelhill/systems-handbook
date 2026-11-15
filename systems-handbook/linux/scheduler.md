---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - linux/foundations.md
---

# Linux Scheduler

## Key Questions

- How does CFS ensure fairness across tasks with different priorities without using a fixed timeslice?
- A latency-critical thread is missing its deadline. You suspect scheduler interference. What do you check first, and in what order?
- A SCHED_FIFO process is starving all other work on a node. What mechanism caused this, and how do you recover without killing the process?
- How does the scheduler handle placement on a 4-NUMA-node, 128-CPU system — what decisions does it make when placing a newly woken task?
- You've pinned a GPU job to specific CPUs with `taskset`, but you're still seeing scheduling jitter. What other sources of interference remain?
- What is the difference between `isolcpus=` and a cpuset cgroup for CPU isolation, and when does each approach fail?
- How does SCHED_DEADLINE admission control prevent CPU overcommit, and what happens when it rejects a new task?
- A process shows high `voluntary_ctxt_switches` but low CPU utilization. What does this indicate and how do you confirm the root cause?
- Two threads in the same process have different nice values. How does CFS account for this at the task group level?
- What is the hidden cost of a context switch beyond the direct register save/restore, and how does it scale with working set size?

---

## Mental Model

The Linux scheduler is not a single algorithm. It is a **priority-ordered set of scheduling classes**, each implementing a distinct policy. Every runnable task belongs to exactly one class. The scheduler always picks from the highest-priority non-empty class.

```
stop_sched_class      ← stop-machine (highest)
  dl_sched_class      ← SCHED_DEADLINE (EDF + CBS)
    rt_sched_class    ← SCHED_FIFO, SCHED_RR
      fair_sched_class ← SCHED_NORMAL, SCHED_BATCH (CFS)
        idle_sched_class ← SCHED_IDLE (lowest)
```

CFS (`fair_sched_class`) handles the vast majority of processes. It does not allocate fixed timeslices. Instead, it tracks **virtual runtime (vruntime)**: how much CPU time each task has consumed, weighted by its priority. The task with the lowest vruntime always runs next. This produces proportional CPU sharing without fixed quantum boundaries.

Each CPU has its own **runqueue** (`struct rq`). Tasks migrate between runqueues via load balancing. Load balancing is topology-aware: it treats SMT sibling threads, physical cores, sockets, and NUMA nodes as concentric domains with increasing migration cost.

---

## Control Flow / Architecture

### Scheduling classes

Each class implements a function pointer table (`struct sched_class`):
- `enqueue_task` / `dequeue_task` — add/remove task from runqueue
- `pick_next_task` — select next task to run
- `task_tick` — periodic accounting (called from timer interrupt)
- `check_preempt_curr` — decide if the current task should yield

The core scheduling function (`__schedule()`) calls `pick_next_task()` on classes in priority order, stopping at the first class with a runnable task.

### CFS runqueue

CFS maintains a **red-black tree** keyed by `vruntime`. The leftmost node is the next task to run. Insertion/deletion is O(log n). The minimum vruntime across all runnable tasks is tracked as `min_vruntime` and used to place waking tasks fairly.

### Per-CPU runqueue (`struct rq`)

```
struct rq {
    struct cfs_rq   cfs;        ← CFS tasks (rb-tree)
    struct rt_rq    rt;         ← RT priority queues
    struct dl_rq    dl;         ← Deadline tasks
    struct task_struct *curr;   ← currently executing task
    unsigned int    nr_running; ← total runnable tasks
    u64             clock;      ← rq-local time
    ...
}
```

One `struct rq` per CPU, protected by a per-rq spinlock. Cross-CPU migrations require locking both source and destination rq in a defined order to avoid deadlock.

### Scheduling triggers

The scheduler runs in response to:
1. **`schedule()` called explicitly** — task blocks on I/O, mutex, or sleep
2. **`scheduler_tick()`** — timer interrupt; updates accounting, may set `TIF_NEED_RESCHED`
3. **Task wakeup** — task becomes runnable; may preempt the current task
4. **`sched_yield()`** — voluntary descheduling

`TIF_NEED_RESCHED` is a per-thread flag. When set, the scheduler runs at the next preemption point (return from interrupt, return from syscall, or explicit `schedule()`), depending on the kernel's preemption model.

---

## Internal Mechanics

### Scheduling classes

`stop_sched_class` is used internally for `stop_machine()` — halting all other CPUs for kernel operations like module loading and hotplug. It has no user-visible tasks.

`dl_sched_class` implements SCHED_DEADLINE. `rt_sched_class` implements SCHED_FIFO and SCHED_RR. Both preempt all CFS tasks unconditionally. A single misconfigured RT or DEADLINE task can starve an entire node.

`fair_sched_class` (CFS) handles SCHED_NORMAL and SCHED_BATCH. SCHED_BATCH is identical to SCHED_NORMAL but with longer wakeup granularity — it sacrifices interactivity for throughput and is suitable for background batch processing.

`idle_sched_class` runs the idle task when no other runnable task exists. The idle task calls `cpu_idle_loop()`, which issues `hlt` or a power-management instruction.

### CFS virtual runtime

```
vruntime_delta = wall_time × (NICE_0_WEIGHT / task_weight)
```

A task at nice 0 (weight 1024) accumulates vruntime 1:1 with wall time. A higher-weight task (lower nice) accumulates vruntime more slowly — it runs proportionally longer before becoming the tree's rightmost node. A lower-weight task accumulates faster and yields sooner.

The weight table (`sched_prio_to_weight[]` in `kernel/sched/core.c`) spaces weights by ~1.25× per nice level:

| nice | weight |
|------|--------|
| -20  | 88761  |
| -10  | 9548   |
|  0   | 1024   |
| +10  | 110    |
| +19  | 15     |

Each nice step changes the CPU share ratio by ~10% under contention. At nice -20 vs nice +19, the weight ratio is ~5900:1.

### CFS scheduling period

CFS targets a **latency period** (`sched_latency_ns`, default 6ms on recent kernels) within which every runnable task gets at least one turn. With `nr_running` tasks, each gets `sched_latency_ns / nr_running`. When this falls below `sched_min_granularity_ns` (default 0.75ms), the minimum granularity takes over, and total scheduling latency grows linearly with task count.

**Sleeper fairness**: when a sleeping task wakes, its vruntime may be far below `min_vruntime`. Without correction, it would monopolize the CPU. CFS catches its vruntime up to approximately `min_vruntime − sched_latency_ns`, giving it one period's worth of catch-up credit.

**Wakeup preemption**: when a task wakes, CFS checks if its vruntime is below the running task's by more than `sched_wakeup_granularity_ns`. If so, it preempts the current task immediately. This threshold prevents excessive preemption ping-pong for tasks that wake frequently.

```bash
cat /proc/sys/kernel/sched_latency_ns
cat /proc/sys/kernel/sched_min_granularity_ns
cat /proc/sys/kernel/sched_wakeup_granularity_ns
```

### nice and priority API

```bash
renice -n 5 -p <pid>             # adjust nice (shell)
setpriority(PRIO_PROCESS, pid, n) # adjust nice (syscall)
sched_setscheduler(pid, policy, &param)  # change class + RT priority
sched_setattr(pid, &attr, 0)     # SCHED_DEADLINE parameters
chrt -f 80 -p <pid>              # set SCHED_FIFO prio 80 (shell)
```

`CAP_SYS_NICE` is required to: decrease nice below 0, set RT or DEADLINE policy, or raise another process's priority.

### Real-time scheduling

**SCHED_FIFO**: runs until it blocks, calls `sched_yield()`, or is preempted by a higher-`rt_priority` task. No timeslice. Equal-priority FIFO tasks do not preempt each other — the first to run keeps the CPU.

**SCHED_RR**: identical to FIFO, but equal-priority tasks share a timeslice (default 100ms, `sched_rr_timeslice_ms`). When the timeslice expires, the task moves to the tail of its priority queue.

`rt_priority` range: 1 (lowest) to 99 (highest). All RT tasks preempt all CFS tasks, regardless of nice value.

**RT throttling**: by default, RT tasks can consume at most 95% of CPU time (`sched_rt_runtime_us = 950000`, `sched_rt_period_us = 1000000`). When an RT task exhausts its period budget, it is throttled until the next period — preventing it from starving kernel threads like `ksoftirqd` and `kworker`. Disabling throttling (`sched_rt_runtime_us = -1`) is dangerous: a stuck RT task can deadlock the machine.

### SCHED_DEADLINE

Based on Earliest Deadline First (EDF) with Constant Bandwidth Server (CBS):

- Each task specifies three parameters: `runtime` (execution budget per period), `deadline` (relative deadline from activation), `period` (repeat interval).
- The CBS enforces that a task cannot exceed its `runtime` budget within its period. If it exhausts its budget before the deadline, it is throttled until the next period begins.
- **Admission control**: the kernel rejects `sched_setattr()` with `EBUSY` if accepting the task would push the sum of `runtime/period` above 1.0 for the scheduling domain. This prevents CPU overcommit at the scheduling class level — unlike CFS, which allows arbitrary oversubscription.
- Requires `CAP_SYS_NICE`. SCHED_DEADLINE tasks cannot be migrated to restricted cpusets without kernel cooperation.

Use cases: audio DSP pipelines, industrial control loops, video encoding where missing a deadline is worse than dropping a cycle.

### Runqueues and load balancing

Load balancing is organized into **scheduling domains**, mirroring hardware topology:

```
NUMA node
  └─ Socket (DIE domain)
       └─ Physical core (MC domain)
            └─ Logical CPU / HT sibling (SMT domain)
```

Balancing is triggered by:
- **`scheduler_tick()`** (periodic): checks for imbalance in the current domain hierarchy
- **Idle CPU pull**: an idle CPU actively steals tasks from the busiest peer in its domain
- **Wakeup placement**: a waking task may be pushed to a less-loaded CPU rather than its previous home

The unit of balance is **load weight** — the sum of task weights on a runqueue, normalized by CPU capacity. CPUs with different frequency states or heterogeneous ISA capabilities (big.LITTLE) are represented with different capacity values, and the balancer accounts for this when comparing load.

Cross-NUMA migrations are expensive and are only triggered when imbalance is severe. The scheduler prefers intra-socket and intra-core balance first.

Practical saturation rule:
- once runnable demand is persistently above CPU supply, scheduler latency becomes a queueing problem.
- As a first triage heuristic, runqueue depth materially above core count means contention is real; above roughly `~2x` core count, latency-sensitive work is usually paying obvious schedule-in delay.

### CPU affinity and isolation

**`sched_setaffinity(2)` / `taskset(1)`**: constrain which CPUs a task may run on. The scheduler will never place the task outside its allowed cpumask.

**`isolcpus=<cpulist>`** (kernel parameter): removes CPUs from the scheduler's general placement pool at boot. Tasks will not be placed on isolated CPUs unless explicitly pinned there. Does not prevent kernel threads from running there unless combined with `rcu_nocbs=` and other parameters.

**`nohz_full=<cpulist>`**: suppresses periodic timer interrupts on specified CPUs (reduces OS noise to approximately one RCU-callback tick per second). Requires `isolcpus=` to be effective.

**IRQ affinity**: `irqbalance` distributes IRQs across CPUs by default. For isolated cores, disable `irqbalance` or configure it to exclude those CPUs, then set `/proc/irq/<n>/smp_affinity` manually to steer all IRQs away from isolated cores.

**`cset shield`** (cpuset tools) automates the combination:
```bash
cset shield --cpu=2-3 --kthread=on
cset shield --exec -- taskset -c 2 chrt -f 80 ./latency_worker
```

### Cgroup CPU quotas
The scheduler can be perfectly fair inside a cgroup that is still under-provisioned.

Common cgroup v2 control:

```bash
cat /sys/fs/cgroup/<group>/cpu.max
```

Interpretation:
- `100000 100000` = budget of one full CPU per `100 ms` period
- `50000 100000` = half a CPU
- `max 100000` = no hard quota

If runqueues are deep but service CPU usage looks strangely capped, check quota throttling before tuning scheduler policy.

### NUMA-aware scheduling

The scheduler prefers to place tasks on CPUs whose local NUMA node holds the task's memory. When a task wakes, it checks whether its previous home CPU is idle or lightly loaded before considering cross-node placement.

**AutoNUMA** (`/proc/sys/kernel/numa_balancing=1`): periodically unmaps pages to generate access faults, then uses those faults to track which NUMA node accesses which pages. It migrates pages toward their accessor and may migrate the task to co-locate it with its working set. AutoNUMA adds fault overhead and can cause latency spikes during migration. For workloads with predictable locality, disable it and use explicit binding:

```bash
numactl --cpunodebind=0 --membind=0 ./workload   # bind to node 0
numactl --interleave=all ./workload               # interleave pages across all nodes
```

### Preemption models

The kernel is compiled with one of:
- **`PREEMPT_NONE`**: preemption only at explicit `schedule()` calls. Lowest latency overhead, highest worst-case latency. Common in server/HPC kernels.
- **`PREEMPT_VOLUNTARY`**: additional preemption points inserted at `might_sleep()` calls. Middle ground.
- **`PREEMPT`** (full preemption): the kernel is preemptible at nearly any point while not holding a spinlock. Reduces scheduling latency but increases context switch overhead.
- **`PREEMPT_RT`** (real-time patch): converts most spinlocks to sleeping mutexes, making virtually the entire kernel preemptible. Achieves bounded worst-case latency in the low tens of microseconds.

The preemption model is a compile-time choice. Check the running kernel:
```bash
uname -v | grep -o 'PREEMPT[^ ]*'
cat /boot/config-$(uname -r) | grep CONFIG_PREEMPT
```

### Context switch mechanics

`context_switch()` calls `switch_to(prev, next)`:
1. Saves general-purpose registers and stack pointer for `prev`
2. Restores registers and stack pointer for `next`
3. Handles FPU/SIMD context: saved lazily — only if `next` has used FPU, or if `prev`'s FPU state is dirty
4. Calls `switch_mm()` if the tasks have different address spaces: loads the new page table base register (CR3 on x86), which on non-PCID hardware triggers a full TLB flush

**Direct cost**: ~1–3 µs for register save/restore on modern hardware.

**Indirect cost** (often larger in practice):
- iTLB cold misses on the first instructions of the new task
- dTLB cold misses as the new task's working set loads
- LLC eviction of the previous task's hot cache lines
- Branch predictor state loss (indirect branch targets, return stack)
- On cross-socket or cross-NUMA migration: all of the above, plus remote memory latency for the new task's first working set accesses

For working-set sizes that fit in L3, indirect overhead is 5–15 µs. For working sets exceeding L3, it can be 50–200 µs or more.

---

## Operational Relevance

### AI / GPU infrastructure

GPU jobs are CPU-bound during data loading and preprocessing. Scheduler interference manifests as **CUDA kernel launch latency jitter**: the CPU thread that issues `cudaLaunchKernel` gets preempted between preparing the command buffer and submitting it to the hardware queue. Mitigations:
- Pin GPU worker threads to dedicated CPUs with `taskset` or cpuset cgroups
- Use `SCHED_FIFO` or `SCHED_RR` for the threads that drive GPU submission
- Combine with `isolcpus=` to eliminate all unrelated scheduling

### HPC / MPI workloads

MPI barrier operations require all ranks to complete their local computation before proceeding. Scheduler jitter on any rank stretches every barrier. Even a single 10ms scheduling preemption on one rank stalls the entire job. Standard mitigations:
- `isolcpus=` + `nohz_full=` on compute CPUs
- Pin MPI ranks explicitly with `mpirun --bind-to core`
- Move system daemons and IRQs to a dedicated housekeeping cpuset

### Quant / low-latency trading

Tail latency targets in the single-digit microsecond range require eliminating all OS jitter:
1. `isolcpus=<cpulist>` — remove CPUs from general scheduler pool
2. `nohz_full=<cpulist>` — suppress timer ticks
3. `rcu_nocbs=<cpulist>` — move RCU callbacks off isolated CPUs
4. Pin all IRQs away from isolated CPUs; disable or tune `irqbalance`
5. `taskset -c <cpu>` — pin the critical process
6. `chrt -f 99` — SCHED_FIFO priority 99
7. Validate with `perf sched latency` and hardware cycle counters

### Thread pool sizing

Oversized thread pools cause runqueue oversubscription: more runnable threads than CPUs means every thread pays scheduling latency between cycles. For CPU-bound work, `nr_threads ≈ nr_cpus` minimizes context switches. For I/O-bound work, the optimal count depends on I/O wait fraction and is best measured empirically.

---

## Debugging / Failure Scenarios

### Scheduling latency spikes

**Symptoms**: P99 latency spikes, `perf sched latency` shows outliers, PSI CPU pressure rising.

```bash
perf sched record -a -- sleep 10
perf sched latency --sort max     # worst-case per-task scheduling delay
perf sched timehist               # per-wakeup timeline with CPU/duration
```

Look for: long runqueue wait times, migrations across NUMA nodes, excessive time in interrupt handlers on the hot CPU.

### RT task starving the system

**Symptoms**: system becomes sluggish or unresponsive; `kworker`, `ksoftirqd`, `rcu_sched` make no progress.

```bash
cat /proc/sys/kernel/sched_rt_runtime_us    # -1 = throttling disabled
ps -eLo pid,tid,cls,rtprio,comm | grep FF   # find SCHED_FIFO tasks
```

**Recovery without kill**:
```bash
chrt -o -p 0 <pid>    # demote to SCHED_OTHER (CFS)
# or re-enable RT throttling if it was disabled:
echo 950000 > /proc/sys/kernel/sched_rt_runtime_us
```

### SCHED_DEADLINE rejection

**Symptoms**: `sched_setattr()` returns `EBUSY`.

**Cause**: admitting the task would push `Σ(runtime/period)` above 1.0 on the target CPUs.

**Diagnosis**: check existing DEADLINE tasks and their utilization:
```bash
ps -eLo pid,cls,comm | grep DLN
cat /proc/<dl_pid>/sched
```

### Unexpected CPU migrations causing cache thrash

**Symptoms**: LLC miss rate increase, NUMA performance regression after scale-out.

```bash
perf stat -e context-switches,cpu-migrations ./workload
cat /proc/<pid>/status | grep ctxt_switches
```

Fix with explicit affinity:
```bash
taskset -cp <cpulist> <pid>
```

### Isolated cores still experiencing jitter

**Symptoms**: task is pinned and RT-scheduled but still shows latency spikes.

```bash
taskset -pc <pid>                               # verify affinity is set
cat /proc/irq/*/smp_affinity_list               # check IRQ routing
cat /sys/bus/workqueue/devices/*/cpumask        # check workqueue CPU masks
```

Common causes: IRQs not redirected, kernel workqueues still running on isolated CPUs, `kworker` threads not excluded.

### load average vs CPU utilization mismatch

Linux load average counts both runnable (R) and uninterruptible (D) tasks. High load with low CPU% means tasks are blocking on I/O or locks, not competing for CPU cycles. Adjusting scheduling policy does not help I/O-bound load.

```bash
vmstat 1        # r column = runnable, b column = uninterruptible
sar -q 1 5      # run queue depth and load
cat /proc/pressure/cpu   # PSI CPU pressure
```

---

## Observability

### /proc interfaces

```bash
/proc/schedstat                  # per-CPU: schedule count, wait time totals
/proc/<pid>/sched                # per-task: vruntime, nr_switches, avg runtime
/proc/<pid>/status               # voluntary_ctxt_switches, nonvoluntary_ctxt_switches
/proc/sys/kernel/sched_latency_ns
/proc/sys/kernel/sched_min_granularity_ns
/proc/sys/kernel/sched_wakeup_granularity_ns
/proc/sys/kernel/sched_rt_runtime_us
/proc/sys/kernel/numa_balancing
```

### perf

```bash
# Scheduling latency distribution
perf sched record -a -- sleep 10
perf sched latency --sort max

# Timeline of context switches with durations
perf sched timehist

# Context switch and migration counts
perf stat -e context-switches,cpu-migrations ./workload

# Wakeup latency flamegraph
perf record -e sched:sched_wakeup -ag -- sleep 10
perf script | stackcollapse-perf.pl | flamegraph.pl > sched.svg
```

### bpftrace

```bash
# Runqueue latency histogram across all tasks
bpftrace -e '
  tracepoint:sched:sched_wakeup { @ts[args->pid] = nsecs; }
  tracepoint:sched:sched_switch {
    $ts = @ts[args->next_pid];
    if ($ts) {
      @lat_us = hist((nsecs - $ts) / 1000);
      delete(@ts[args->next_pid]);
    }
  }'

# Who context-switches most often
bpftrace -e 'tracepoint:sched:sched_switch { @[args->next_comm] = count(); }'

# Context switch rate per second
bpftrace -e '
  tracepoint:sched:sched_switch { @switches = count(); }
  interval:s:1 { print(@switches); clear(@switches); }'
```

### Key tracepoints

| Tracepoint | What it captures |
|---|---|
| `sched:sched_switch` | every context switch: prev/next comm, pid, prev state |
| `sched:sched_wakeup` | task becoming runnable — start of scheduler latency measurement |
| `sched:sched_wakeup_new` | newly forked/exec'd task first becoming runnable |
| `sched:sched_migrate_task` | cross-CPU task migration with source/dest CPU |
| `sched:sched_stat_wait` | time a task spent waiting on a runqueue |
| `sched:sched_stat_sleep` | time a task spent sleeping |

---

## References

- [kernel.org — Completely Fair Scheduler design](https://www.kernel.org/doc/html/latest/scheduler/sched-design-CFS.html)
- [kernel.org — SCHED_DEADLINE](https://www.kernel.org/doc/html/latest/scheduler/sched-deadline.html)
- [kernel.org — Scheduler index](https://www.kernel.org/doc/html/latest/scheduler/index.html)
- [LWN — Ingo Molnár's CFS announcement (2007)](https://lwn.net/Articles/230501/)
- [LWN — CFS group scheduling](https://lwn.net/Articles/240474/)
- [LWN — SCHED_DEADLINE deep dive](https://lwn.net/Articles/575497/)
- [Brendan Gregg — CPU performance analysis methodology](https://www.brendangregg.com/methodology.html)
- [Brendan Gregg — perf examples](https://www.brendangregg.com/perf.html)
- [man 7 sched](https://man7.org/linux/man-pages/man7/sched.7.html)
- [man 2 sched_setscheduler](https://man7.org/linux/man-pages/man2/sched_setscheduler.2.html)
- [man 2 sched_setaffinity](https://man7.org/linux/man-pages/man2/sched_setaffinity.2.html)
- [man 2 sched_setattr](https://man7.org/linux/man-pages/man2/sched_setattr.2.html)
- [Kernel Recipes 2019 — The Linux Scheduler: a Decade of Wasted Cores](https://www.youtube.com/watch?v=1goDo5VNMiE)
- [Linux Plumbers 2022 — Scheduler scalability](https://lpc.events/event/16/contributions/1276/)

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux Scheduler on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux Scheduler is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux Scheduler is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
