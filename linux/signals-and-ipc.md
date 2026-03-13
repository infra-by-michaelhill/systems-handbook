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

# Signals and IPC

## Key Questions
Questions this page equips you to answer:

1. Why can a process ignore `SIGTERM` but never ignore `SIGKILL` or `SIGSTOP`?
2. What is the exact difference between process-directed and thread-directed signal delivery in a multithreaded service?
3. Why is `sigaction` mandatory for reliable production signal handling, and why is `printf` inside a handler unsafe?
4. When should you use `signalfd` or the self-pipe pattern instead of traditional async handlers?
5. How do you design zero-copy IPC using shared memory without introducing correctness bugs from missing synchronization?
6. Why do futex-backed mutexes scale well uncontended but still fail under priority inversion without PI support?
7. When should you choose Unix domain sockets over pipes, POSIX message queues, or shared memory?
8. How do you debug `SIGPIPE`, stuck semaphores, or IPC deadlocks under live production load?
9. What IPC mechanism best matches low-latency quant control paths versus high-throughput AI/HPC data paths?
10. Which kernel/user-space counters prove whether your bottleneck is signaling, copying, lock contention, or scheduler delay?

## Mental Model
Signals and IPC solve different problems:

- Signals are asynchronous control notifications (stop, terminate, reload, fault).
- IPC moves data and synchronization state between execution contexts.

In production systems, correctness depends on separating these responsibilities:

- Use signals for lifecycle and exceptional control flow.
- Use IPC primitives for data transfer and synchronization.
- Keep signal handlers minimal and defer complex work to normal execution context.

## Control Flow / Architecture
1. Signal generation:
   - Kernel or userspace event generates signal (`kill`, fault, terminal event, timer, child exit).
2. Signal queuing/pending:
   - Signal marked pending for thread or thread-group.
3. Delivery point:
   - Kernel checks pending signals on return-to-user path from syscall/interrupt.
4. Handling:
   - Default action, ignore, or user handler (via `sigaction`) executes.
5. IPC path:
   - Data/control exchanged through selected mechanism (pipe, Unix socket, shared memory, queue, semaphore).
6. Synchronization:
   - Futex/semaphore/condition protocols coordinate access, blocking, and wakeups.

## Internal Mechanics
### Part 1: Signals
#### 1) Signal fundamentals
Signal is an asynchronous notification to a process or specific thread.

Common standard signals (Linux x86-64 numbering; verify on target arch):

- `SIGHUP(1)`, `SIGINT(2)`, `SIGQUIT(3)`, `SIGILL(4)`, `SIGTRAP(5)`, `SIGABRT(6)`, `SIGBUS(7)`, `SIGFPE(8)`, `SIGKILL(9)`
- `SIGUSR1(10)`, `SIGSEGV(11)`, `SIGUSR2(12)`, `SIGPIPE(13)`, `SIGALRM(14)`, `SIGTERM(15)`
- `SIGCHLD(17)`, `SIGCONT(18)`, `SIGSTOP(19)`, `SIGTSTP(20)`

Real-time signals:

- Range: `SIGRTMIN .. SIGRTMAX`.
- Unlike many standard signals, real-time signals are queued and can carry payloads (`sigqueue`).

#### 2) Delivery mechanics
Signal state is tracked in kernel task/thread-group structures:

- Standard signals are represented via pending bitmaps in signal-pending state associated with `task_struct` / shared thread-group signal state.
- Real-time signals are queued (FIFO by signal number/priority rules) with optional payload metadata.

Delivery rules:

- Kernel checks pending unblocked signals before returning to userspace.
- Blocked signals remain pending until unmasked.

Masking APIs:

- `sigprocmask(2)` for process context (single-threaded or calling-thread semantics in threaded programs).
- `pthread_sigmask(3)` for thread-specific masks in multithreaded applications.

Unblockable signals:

- `SIGKILL` and `SIGSTOP` cannot be caught, blocked, or ignored.

Thread delivery:

- Process-directed signal: can be delivered to any eligible thread in group.
- Thread-directed signal: targeted thread receives it (`tgkill`).

#### 3) Signal handlers
Always prefer `sigaction(2)` over legacy `signal(2)`.

Important flags:

- `SA_RESTART`: auto-restart many interrupted blocking syscalls.
- `SA_SIGINFO`: extended handler signature with `siginfo_t` (`si_code`, `si_pid`, `si_addr`, etc.).

Async-signal safety:

- Handler must only call async-signal-safe functions.
- `write` is safe; `printf`, `malloc`, and most library calls are unsafe.

Alternatives to heavy handlers:

- Self-pipe trick: handler writes byte to pipe, main event loop consumes and handles safely.
- `signalfd(2)`: consume signals as FD events integrated with `poll`/`epoll`.

#### 4) Common signal patterns
Graceful shutdown:

- `SIGTERM` handler sets atomic flag.
- Main loop checks flag and performs orderly drain/cleanup.

Config reload:

- `SIGHUP` triggers reload path, often via flag/eventfd/pipe notification.

Crash diagnostics:

- `SIGSEGV`/`SIGBUS` with `SA_SIGINFO` capture fault address (`si_addr`) and context.
- Some stacks use `sa_sigaction` plus `backtrace()`/`backtrace_symbols_fd()` for crash breadcrumbs, but keep in mind async-signal-safety constraints; prefer minimal safe output or out-of-process crash reporting when possible.

### Part 2: IPC mechanisms
#### 5) Pipes
Anonymous pipes:

- `pipe(2)` and `pipe2(2)`.
- Unidirectional byte stream.

Buffering:

- Typical default capacity is 16 pages (commonly 64 KiB with 4 KiB pages), kernel/version dependent.
- Resize via `fcntl(F_SETPIPE_SZ)` when permitted.

Blocking behavior:

- `read` blocks when empty.
- `write` blocks when full (unless nonblocking mode).

Broken pipe behavior:

- Writing to pipe/socket with closed reader may raise `SIGPIPE` and/or return `EPIPE`.
- On Linux use `MSG_NOSIGNAL` (or ignore/handle `SIGPIPE`); `SO_NOSIGPIPE` is primarily BSD/macOS.

Named pipes:

- FIFO created with `mkfifo`, persists as filesystem object.

#### 6) Unix domain sockets
Types:

- `SOCK_STREAM`: ordered byte stream.
- `SOCK_DGRAM`: message boundaries preserved.
- `SOCK_SEQPACKET`: ordered records with boundary preservation.

Addressing:

- Filesystem pathname sockets.
- Abstract namespace (Linux-specific, leading NUL byte) with no filesystem inode.

Capabilities:

- Peer credential query (`SO_PEERCRED` on connected sockets).
- FD passing via `SCM_RIGHTS` using `sendmsg`/`recvmsg` + control messages.

Performance profile:

- Usually lower overhead than loopback TCP for local IPC because no full network path.
- Still involves kernel mediation and copying unless combined with shared-memory patterns.

#### 7) Shared memory
Preferred modern approach:

- `mmap(MAP_SHARED)` with file-backed object or `memfd_create`.

POSIX shared memory:

- `shm_open` / `shm_unlink` (typically under `/dev/shm`).

SysV shared memory:

- `shmget` / `shmat` is legacy; maintain only when required by existing stack.

Critical rule:

- Shared memory provides shared bytes, not synchronization.
- Must pair with futex/semaphore/mutex protocol to avoid races/corruption.

#### 8) Futex (Fast Userspace Mutex)
Core design:

- Uncontended path entirely in userspace using atomic operations.
- Kernel involved only on contention (`futex` wait/wake).

Common operations:

- `FUTEX_WAIT`
- `FUTEX_WAKE`
- `FUTEX_WAIT_BITSET`

pthread mapping:

- `pthread_mutex` fast path is user-space CAS; contended path uses futex wait/wake.

Advanced modes:

- Robust futex lists support recovery when owner dies.
- PI futex variants provide priority inheritance to mitigate inversion.
- `FUTEX_WAIT_REQUEUE_PI` is used in advanced lock/condvar requeue patterns.

#### 9) POSIX semaphores
APIs:

- Named: `sem_open`.
- Unnamed: `sem_init` (often stored in shared memory).
- Wait/post: `sem_wait` / `sem_post`.

Use cases:

- Producer-consumer counters.
- Barrier-like synchronization and resource gating.

#### 10) Message queues
POSIX message queues:

- `mq_open`, `mq_send`, `mq_receive`.
- Preserve message boundaries and priorities.
- Blocking/nonblocking behavior configurable.

SysV message queues:

- `msgget`, `msgsnd`, `msgrcv`.
- Legacy API surface, still present in older enterprise systems.

Compared to pipes:

- Preserve message boundaries and can prioritize messages.
- Often better for command/control channels than raw byte streams.

#### 11) IPC mechanism comparison
| Mechanism | Boundaries | Bidirectional | Kernel copy | Sync needed | FD-based |
|---|---|---|---|---|---|
| Pipe | No (byte stream) | No (single pipe direction) | 1 copy path | No (for basic transfer) | Yes |
| Unix socket | Optional (`DGRAM`/`SEQPACKET` preserve) | Yes | 1 copy path | No (for basic transfer) | Yes |
| Shared memory | No | Yes | 0 data copies after mapping | Yes | Yes |
| Message queue | Yes | No (per queue direction) | 1 copy path | No (queue semantics built-in) | Yes |
| Futex | N/A | N/A | 0 in uncontended path | Is synchronization primitive | No |

## Operational Relevance
- Signal misuse causes brittle shutdown/reload behavior and unsafe crash handlers in production daemons.
- Wrong IPC choice creates avoidable tail-latency and throughput loss in AI/HPC control paths.
- Shared memory delivers best copy efficiency but fails catastrophically without synchronization discipline.
- Futex and semaphore behavior strongly affects scheduler contention and p99 latency under load.
- Container/runtime signal forwarding and PID 1 behavior are frequent root causes of stuck rollouts.

## Debugging / Failure Scenarios
### 1) Service ignores graceful shutdown
```bash
strace -f -e trace=rt_sigaction,rt_sigprocmask,rt_sigtimedwait -p <pid>
cat /proc/<pid>/status | rg 'SigBlk|SigIgn|SigCgt|State'
```
Likely causes:

- Signal masked in workers and never handled in control thread.
- Handler unsafe/hanging in non-async-signal-safe code.

### 2) Unexpected process death with `SIGPIPE`
```bash
strace -f -e trace=write,send,sendmsg -p <pid>
```
Likely causes:

- Write to closed peer without `MSG_NOSIGNAL` or explicit `SIGPIPE` handling.

### 3) IPC deadlock on shared memory path
```bash
perf sched record -- sleep 10
perf sched latency
strace -f -e trace=futex -p <pid>
```
Likely causes:

- Missing wakeup protocol, lost wake race, priority inversion, owner death without robust handling.

### 4) Stuck pipeline using pipes/FIFOs
```bash
ls -l /proc/<pid>/fd
cat /proc/<pid>/fdinfo/<fd>
strace -f -e trace=read,write,poll,ppoll,epoll_wait -p <pid>
```
Likely causes:

- Reader/writer imbalance and full/empty buffer blocking.
- FIFO endpoint lifecycle mismatch.

### 5) Unix socket credential/FD handoff failure
```bash
ss -xlpn
strace -f -e trace=sendmsg,recvmsg,getsockopt -p <pid>
```
Likely causes:

- Incorrect CMSG packing/parsing.
- Peer credential expectation mismatch.

## Observability
Core command surfaces:

```bash
# Signal dispositions and masks
cat /proc/<pid>/status | rg 'SigQ|SigPnd|ShdPnd|SigBlk|SigIgn|SigCgt'

# Live syscall view for signal/IPC activity
cat /proc/<pid>/syscall
strace -f -tt -e trace=signal,futex,pipe,read,write,sendmsg,recvmsg -p <pid>

# IPC object visibility
ls -l /dev/shm
ipcs -a
ss -xlpn

# Scheduler impact from IPC contention
perf sched record -- sleep 10
perf sched latency
```

High-signal metrics to track:

- Signal delivery/handling failures during deploy/termination windows.
- Futex wait time and contention rate.
- IPC queue depth/backlog and blocked writer/reader counts.
- `EPIPE`, `EINTR`, `EAGAIN` error rates on IPC syscalls.

## References
- man page: `signal(7)`: https://man7.org/linux/man-pages/man7/signal.7.html
- man page: `sigaction(2)`: https://man7.org/linux/man-pages/man2/sigaction.2.html
- man pages: `sigprocmask(2)`, `pthread_sigmask(3)`, `signalfd(2)`, `tgkill(2)`: https://man7.org/linux/man-pages/man2/sigprocmask.2.html, https://man7.org/linux/man-pages/man3/pthread_sigmask.3.html, https://man7.org/linux/man-pages/man2/signalfd.2.html, https://man7.org/linux/man-pages/man2/tgkill.2.html
- man page: `pipe(7)` and `pipe(2)`: https://man7.org/linux/man-pages/man7/pipe.7.html and https://man7.org/linux/man-pages/man2/pipe.2.html
- man page: `mkfifo(1)`: https://man7.org/linux/man-pages/man1/mkfifo.1.html
- man page: `unix(7)`: https://man7.org/linux/man-pages/man7/unix.7.html
- man pages: `sendmsg(2)`, `recvmsg(2)` (`SCM_RIGHTS`): https://man7.org/linux/man-pages/man2/sendmsg.2.html, https://man7.org/linux/man-pages/man2/recvmsg.2.html
- man pages: `mmap(2)`, `memfd_create(2)`, `shm_open(3)`, `shmget(2)`, `shmat(2)`: https://man7.org/linux/man-pages/man2/mmap.2.html, https://man7.org/linux/man-pages/man2/memfd_create.2.html, https://man7.org/linux/man-pages/man3/shm_open.3.html, https://man7.org/linux/man-pages/man2/shmget.2.html, https://man7.org/linux/man-pages/man2/shmat.2.html
- man page: `futex(2)`: https://man7.org/linux/man-pages/man2/futex.2.html
- man pages: `sem_overview(7)`, `sem_open(3)`, `sem_init(3)`, `sem_wait(3)`, `sem_post(3)`: https://man7.org/linux/man-pages/man7/sem_overview.7.html, https://man7.org/linux/man-pages/man3/sem_open.3.html, https://man7.org/linux/man-pages/man3/sem_init.3.html, https://man7.org/linux/man-pages/man3/sem_wait.3.html, https://man7.org/linux/man-pages/man3/sem_post.3.html
- man pages: `mq_overview(7)`, `mq_open(3)`, `msgget(2)`, `msgsnd(2)`, `msgrcv(2)`: https://man7.org/linux/man-pages/man7/mq_overview.7.html, https://man7.org/linux/man-pages/man3/mq_open.3.html, https://man7.org/linux/man-pages/man2/msgget.2.html, https://man7.org/linux/man-pages/man2/msgsnd.2.html, https://man7.org/linux/man-pages/man2/msgrcv.2.html
- POSIX IPC overview (glibc): https://www.gnu.org/software/libc/manual/html_node/POSIX-MQ-Overview.html
- Ulrich Drepper, *Futexes Are Tricky*: https://akkadia.org/drepper/futex.pdf
- LWN: *A futex overview and update*: https://lwn.net/Articles/360699/
- LWN: *Rethinking the futex API*: https://lwn.net/Articles/823513/
- Brendan Gregg Linux performance resources: https://www.brendangregg.com/linuxperf.html
- Brendan Gregg perf and off-CPU analysis pages: https://www.brendangregg.com/perf.html and https://www.brendangregg.com/offcpuanalysis.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Signals and IPC on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Signals and IPC is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Signals and IPC is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
