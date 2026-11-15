---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - linux/foundations.md
---

# Processes and Threads

## Key Questions
Questions this page equips you to answer:

1. What actually happens when a multi-threaded service calls `fork()`, and why can that deadlock or crash if the child does anything except `execve()`?
2. How do `fork()`, `clone()`, and `execve()` divide responsibility for process creation, thread creation, and image replacement?
3. Which `task_struct` fields and `/proc/<pid>/status` fields are most useful for diagnosing scheduler stalls, memory growth, and signal path issues?
4. Why can a process show low CPU usage but still exhibit high latency because of context-switch churn and run-queue contention?
5. How do PID vs TGID semantics affect signal delivery, debugging, and per-thread vs per-process observability?
6. What operational failures produce sustained `D` state tasks, zombie accumulation, or PID exhaustion, and how do you triage each quickly?
7. How do container runtimes use `clone()` namespace flags to build isolation boundaries, and where do those boundaries leak operationally?
8. When should you prefer a dedicated signal-handling thread or `signalfd()` over ad hoc signal handlers in high-concurrency services?

## Mental Model
A Linux process is not just "a program". It is a kernel-managed container for:

- An address-space identity (`mm`).
- A resource-sharing identity (files, FS context, signal handlers).
- One or more schedulable execution contexts (threads/tasks).

A Linux thread is a task that may share most process resources but still has its own scheduler state, registers, stack, and signal mask.

For infrastructure systems, the key model is:

- `fork()` duplicates execution context cheaply using copy-on-write (CoW).
- `clone()` selects which resources are shared vs isolated.
- `execve()` replaces the user-space image while keeping process identity.
- `wait*()` completes lifecycle accounting by reaping exited children.

## Control Flow / Architecture
1. Task creation:
   - `fork()` creates a new process with mostly copied metadata and CoW memory mappings.
   - `clone()` creates a new task with explicit sharing/isolation flags.
2. Thread creation (`pthread_create()` path):
   - glibc maps pthread creation to `clone()` with thread-sharing flags.
3. Program replacement:
   - `execve()` loads new executable image and runtime linker path (`ld.so`) if dynamically linked.
4. Scheduling and execution:
   - Runnable tasks are queued by scheduler class/policy and context-switched on cores.
5. Signal and lifecycle handling:
   - Signals are delivered to a thread or thread-group, depending on source/type.
   - Exiting children remain zombies until parent calls `waitpid()`/`wait4()`/`waitid()`.
6. Container runtime path (high-level):
   - Runtime uses `clone()` namespace flags, sets up cgroups/mounts/network, then `execve()` for container PID 1.

## Internal Mechanics
### `task_struct` and process identity
Key fields that matter operationally:

- `pid`: task ID (thread ID in a thread group).
- `tgid`: thread-group ID (commonly what users call "process ID").
- `mm`: address-space descriptor (`NULL` for kernel threads).
- `files`: file-descriptor table pointer.
- `signal` / `sighand`: shared signal disposition and group signal state.
- `state` / `exit_state`: scheduler-visible run/sleep/exit state.
- Scheduler fields (policy, priority, runtime accounting) driving CPU placement and latency behavior.

PID vs TGID:

- Single-thread process: `pid == tgid`.
- Multi-thread process: each thread has unique `pid` (TID), all share one `tgid`.

Useful `/proc/<pid>/status` fields:

| Field | Why it matters |
|---|---|
| `State` | Fast classification: runnable, sleeping, `D` state, zombie |
| `VmSize`, `VmRSS` | Virtual vs resident memory growth |
| `Threads` | Thread count drift, oversubscription signals |
| `SigBlk`, `SigPnd` | Signal masking and pending-signal diagnostics |
| `voluntary_ctxt_switches`, `nonvoluntary_ctxt_switches` | Blocking vs preempted behavior |

### `fork()` internals and CoW
`fork()` creates a child task with mostly duplicated metadata and shared physical pages via CoW.

What happens conceptually:

1. Kernel allocates child task metadata.
2. Parent page tables are duplicated, but pages are mapped read-only CoW.
3. FD table entries reference same open-file descriptions (shared file offsets/flags).
4. Parent and child diverge lazily on first write fault (CoW page copy).

Why `fork()` is "cheap" but not free:

- Initial memory copy is avoided.
- CoW faults later can create latency spikes if child writes many pages.
- Large address spaces make page-table duplication and TLB/cache effects visible.
- Thread creation via `clone()`/`pthread_create()` is also not free: on modern server systems it is usually in the tens-of-microseconds class, which is why thread churn in hot request paths shows up long before CPU saturates.

What is not inherited from `fork()` (high-signal subset):

- Pending signals.
- Memory locks (`mlock*`).
- Process-associated record locks.
- POSIX timers.
- Outstanding async I/O contexts.

**Forking a multithreaded process**: When `fork()` is called from a multithreaded process, the child gets exactly **one thread** — the one that called `fork()`. All other threads in the parent simply cease to exist in the child. This creates an immediate hazard: if any of those threads held a mutex (e.g., the heap allocator's lock, a logging lock, `libc` internal locks), those mutexes are locked in the child with no thread to unlock them. Calling anything that acquires those locks in the child — including `malloc`, `printf`, or most libc functions — will deadlock.

The only safe operation after forking a multithreaded process is to call `execve()` immediately. If you need to do work in the child before exec, use `pthread_atfork()` handlers to release locks on fork. This constraint is why Python's `multiprocessing` module uses `spawn` (fork + exec) or `forkserver` mode by default on macOS and in 3.12+.

`vfork()` contract:

- Parent is suspended until child calls `_exit()` or `execve()`.
- Child runs in parent's address space; unsafe general-purpose use.
- Use only for immediate exec path with strict discipline.

### `clone()` and sharing model
`clone()` lets user space choose resource sharing explicitly.

Key flags (subset):

- `CLONE_VM`: share address space.
- `CLONE_FS`: share cwd/root/umask context.
- `CLONE_FILES`: share FD table.
- `CLONE_SIGHAND`: share signal handlers.
- `CLONE_THREAD`: same thread group (`tgid`).
- `CLONE_NEWNS`: new mount namespace.
- `CLONE_NEWPID`: new PID namespace.
- `CLONE_NEWNET`: new network namespace.
- `CLONE_NEWUSER`: new user namespace.

`pthread_create()` mapping:

- NPTL uses `clone()` with thread-sharing flags (`CLONE_VM`, `CLONE_FILES`, `CLONE_SIGHAND`, `CLONE_THREAD`, plus TLS/TID bookkeeping flags).

Container runtime mapping:

- Runtime uses `clone()`/`clone3()` with namespace flags, then mount/network/cgroup setup, then `execve()` of container init process.

### `execve()` replacement semantics
`execve()` replaces the current process image.

Replaced:

- Code, data, heap, user stack.
- Most process memory mappings.
- Signal handlers reset to default except ignored signals.

Persisted:

- PID/TGID identity (process continuity).
- Credentials (unless setuid/setgid or LSM policy changes apply).
- Open FDs unless `FD_CLOEXEC`/`O_CLOEXEC` is set.

Execution path (conceptual):

1. Validate executable format and permissions.
2. Load ELF and interpreter (`PT_INTERP`, usually dynamic linker).
3. Build new user stack (`argv`, `envp`, auxv).
4. Apply ASLR layout decisions.
5. Jump to new program entry.

Important edge case:

- If one thread in a multithreaded process calls `execve()`, the other threads are terminated as part of image replacement.

### Thread model, TLS, and stacks
Linux user threading in production is usually NPTL 1:1:

- One user thread maps to one kernel task.
- Scheduler sees and schedules each thread independently.

Green-thread runtimes (M:N or cooperative models):

- Runtime multiplexes user coroutines/fibers on a smaller set of kernel threads.
- Great for concurrency density, but blocking syscalls and CPU pinning must be handled carefully.

TLS and stack:

- TLS is per-thread and used heavily by libc/runtime state.
- Stack size defaults are influenced by `ulimit -s` and runtime policy.
- Guard pages detect stack overflow via fault instead of silent corruption.

### Process states and wait semantics
Common states:

- `R`: running or runnable.
- `S`: interruptible sleep.
- `D`: uninterruptible sleep (usually waiting on I/O/resource).
- `T`: stopped/traced.
- `Z`: zombie (exited, not yet reaped).
- `X`: dead (transient internal terminal state).

Zombie lifecycle:

- Child exits, retains minimal kernel metadata (PID, exit status, accounting).
- Parent must reap with `waitpid()`/`wait4()`/`waitid()`.
- If parent exits, child is reparented to PID 1 or a subreaper.

Subreaper (`PR_SET_CHILD_SUBREAPER`):

- Critical in container/supervisor stacks so intermediary init processes reap descendants reliably.

### Signals in multithreaded processes
Signal delivery model:

- Process-directed signals can be delivered to any eligible unblocked thread in group.
- Thread-directed signals target specific thread (for example synchronous fault signals).
- Signal masks are per-thread.

Constraints:

- `SIGKILL` and `SIGSTOP` cannot be blocked or handled.

Operationally robust patterns:

- Block signals in workers, centralize handling in a dedicated thread.
- Or use `signalfd()` to integrate signals into `epoll` event loops.

### Context switching costs
Kernel context switch includes:

- Save/restore registers, stack pointer, instruction pointer.
- SIMD/FPU state management.
- TLS pointer and scheduler bookkeeping.
- Address-space switch and related TLB implications when switching between processes.

Cost model:

- Direct switch cost is often sub-microsecond to a few microseconds depending on workload and CPU.
- Indirect effects (cache/TLB disruption, NUMA locality loss) dominate tail latency under load.

Useful counters:

- `/proc/<pid>/status`: `voluntary_ctxt_switches`, `nonvoluntary_ctxt_switches`.
- `/proc/stat`: system-wide `ctxt` growth rate.

## Operational Relevance
Why this matters in AI/HPC/quant/distributed infra:

- Fork-heavy launcher paths can bottleneck node startup and worker fan-out.
- Thread oversubscription in compute services inflates context switching and p99 latency.
- PID namespace and subreaper mistakes create zombie leaks inside containers, causing `pids.max` exhaustion.
- `D` state accumulation from networked storage or block-layer stalls can make nodes appear healthy but unschedulable.
- Incorrect signal strategy breaks graceful shutdown, checkpointing, and rolling restart safety.

## Debugging / Failure Scenarios
### 1) Fork/exec storm with latency spikes
Symptoms:
- High context-switch rate, low effective throughput, frequent child churn.

Workflow:
```bash
vmstat 1
pidstat -w -u -r 1
cat /proc/stat | awk '/ctxt/ {print $2}'
perf sched record -- sleep 10 && perf sched latency
```

Actions:
- Confirm whether request path repeatedly forks.
- Move to worker pools or pre-fork model if churn is avoidable.

### 2) Zombie accumulation
Symptoms:
- Growing `Z` count, eventually PID-space pressure or `pids.max` breaches.

Workflow:
```bash
ps -eo pid,ppid,state,cmd | awk '$3 ~ /Z/'
pstree -p
strace -f -e trace=wait4 -p <parent_pid>
```

Actions:
- Fix parent reap logic.
- In containerized services, ensure PID 1 or subreaper behavior is correct.

### 3) Persistent `D` state tasks
Symptoms:
- Tasks unkillable with normal signals, high IO wait, queue backlogs.

Workflow:
```bash
ps -eLo pid,ppid,tgid,tid,state,wchan:32,comm | awk '$5=="D"'
cat /proc/<pid>/stack
dmesg -T | rg -i 'blk|scsi|nvme|nfs|timeout|reset|hung'
```

Actions:
- Localize blocking layer (disk, network filesystem, driver, firmware).
- Treat as infrastructure fault domain issue, not just application bug.

### 4) Signal handling races in multithreaded service
Symptoms:
- Intermittent shutdown hangs, missed reloads, inconsistent interrupt behavior.

Workflow:
```bash
cat /proc/<pid>/status | rg 'Threads|SigBlk|SigIgn|SigCgt'
strace -ff -e trace=rt_sigaction,rt_sigprocmask,rt_sigtimedwait -p <pid>
```

Actions:
- Standardize per-thread masks.
- Use a dedicated signal thread or `signalfd()` model.

### 5) Container process-tree leak / PID exhaustion
Symptoms:
- Pods fail to start children, `fork()` returns `EAGAIN`, cgroup pids at limit.

Workflow:
```bash
cat /sys/fs/cgroup/<cgroup>/pids.current
cat /sys/fs/cgroup/<cgroup>/pids.max
cat /proc/1/status | rg 'Name|Pid|PPid|Threads'
```

Actions:
- Fix init/reaping inside container.
- Tune `pids.max` only after leak root cause is resolved.

## Observability
Host-level signals:

```bash
# System-wide context switch rate
cat /proc/stat | awk '/ctxt/ {print $2}'

# Total tasks and runnable tasks
cat /proc/loadavg

# Fork count since boot
cat /proc/vmstat | awk '/nr_forks/ {print $2}'

# CPU pressure (stall indicator)
cat /proc/pressure/cpu
```

Process-level signals:

```bash
cat /proc/<pid>/status
cat /proc/<pid>/sched
cat /proc/<pid>/wchan
ls /proc/<pid>/fd | wc -l
```

`/proc/<pid>/fd` is the fastest first check when latency or child-process bugs turn out to be descriptor leaks rather than scheduler problems.

Cgroup-level signals:

```bash
cat /sys/fs/cgroup/<group>/pids.current
cat /sys/fs/cgroup/<group>/pids.max
cat /sys/fs/cgroup/<group>/cpu.stat
```

Useful continuous tools:

```bash
pidstat -w -u -r -t 1
ps -eLo pid,ppid,tgid,tid,psr,pcpu,state,comm --sort=-pcpu
perf sched timehist
```

Recommended alerts:

- Sustained zombie count growth.
- `pids.current / pids.max` above threshold.
- Persistent `D` state task count > 0 on critical nodes.
- Sudden increase in nonvoluntary context switches and CPU pressure.

## References
- Linux kernel docs: `/proc` filesystem: https://docs.kernel.org/filesystems/proc.html
- Linux kernel docs: scheduler documentation index: https://docs.kernel.org/scheduler/index.html
- Linux kernel docs: CFS design: https://docs.kernel.org/scheduler/sched-design-CFS.html
- Linux kernel docs: cgroup v2 (pids controller context): https://docs.kernel.org/admin-guide/cgroup-v2.html
- man page: `fork(2)`: https://man7.org/linux/man-pages/man2/fork.2.html
- man page: `clone(2)`: https://man7.org/linux/man-pages/man2/clone.2.html
- man page: `execve(2)`: https://man7.org/linux/man-pages/man2/execve.2.html
- man page: `waitpid(2)`: https://man7.org/linux/man-pages/man2/waitpid.2.html
- man page: `prctl(2)` (`PR_SET_CHILD_SUBREAPER`): https://man7.org/linux/man-pages/man2/prctl.2.html
- man page: `pthread_create(3)`: https://man7.org/linux/man-pages/man3/pthread_create.3.html
- man page: `signalfd(2)`: https://man7.org/linux/man-pages/man2/signalfd.2.html
- LWN: NPTL background: https://lwn.net/Articles/10710/
- LWN: `clone3()` design and documentation work: https://lwn.net/Articles/803209/
- Linux Plumbers talk (process creation path relevance): https://lpc.events/event/16/contributions/1213/
- Brendan Gregg Linux performance methods: https://www.brendangregg.com/linuxperf.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Processes and Threads on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Processes and Threads is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Processes and Threads is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
