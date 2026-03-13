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

# File Descriptors

## Key Questions
Questions this page equips you to answer:

1. Why do two processes after `fork()` share file offset state, and how does that create subtle logging or stream-corruption bugs?
2. What is the exact difference between descriptor flags (`FD_CLOEXEC`) and file status flags (`O_NONBLOCK`, `O_APPEND`, etc.)?
3. Why is `open(..., O_CLOEXEC)` safer than `open()` followed by `fcntl(F_SETFD, FD_CLOEXEC)` in multithreaded programs?
4. Why does `epoll` scale better than `select`/`poll` for high-connection services, and what workloads still get it wrong?
5. How do `EPOLLET`, `EPOLLONESHOT`, and `EPOLLEXCLUSIVE` change correctness and tail-latency behavior?
6. When should you use `sendfile`, `splice`, `tee`, or `MSG_ZEROCOPY`, and what are their failure modes?
7. How do you prove an FD leak, identify the leaking code path, and separate per-process (`EMFILE`) from system-wide (`ENFILE`) exhaustion?
8. Where does `io_uring` fit relative to epoll-based architectures for network and storage heavy infrastructure?

## Mental Model
An FD is a process-local integer handle. It is not the file object itself.

At runtime, Linux resolves an FD through layered tables:

1. Per-process FD table (`fd` -> pointer).
2. Open file description (`struct file` in kernel open-file table).
3. Underlying inode/socket/pipe object.

This layering explains most surprising behavior:

- `dup()` aliases the same open file description.
- `fork()` copies FD table entries that still point to shared open file descriptions.
- `open()` creates a new open file description.

## Control Flow / Architecture
1. Creation:
   - `open`, `socket`, `pipe`, `accept`, `eventfd`, `timerfd_create`, etc. allocate a new FD entry.
2. Mapping:
   - FD entry points to a `struct file` with file position, flags, and operations.
3. Sharing:
   - `dup`/`dup2`/`dup3` alias existing `struct file`.
   - `fork` duplicates FD table references; child and parent still share `struct file` state.
4. Eventing:
   - Readiness is polled via `select`/`poll`/`epoll`.
5. Data movement:
   - Standard read/write copies through userspace.
   - Zero-copy paths (`sendfile`, `splice`, `tee`, `MSG_ZEROCOPY`) reduce copies/context switches.
6. Lifecycle:
   - `close` decrements references; object is released when last reference drops.

## Internal Mechanics
### FD table -> `struct file` -> inode/socket
Core data-path model:

- Per-process table maps integers to open-file references.
- `struct file` tracks state for that open description:
  - `f_pos` (file offset)
  - `f_flags` (status flags)
  - `f_op` (file operation callbacks)
  - `f_count` (reference count)
- Final object is inode (regular file/device), socket, pipe, eventfd counter, etc.

Why offset sharing happens:

- `fork()` and `dup()` share the same `struct file`, so they share `f_pos` and status flags.
- Separate `open()` calls get distinct `struct file` objects and independent offsets.

`dup` vs `dup2` vs `open`:

- `dup(oldfd)`: lowest available new FD aliasing `oldfd`'s `struct file`.
- `dup2(oldfd, newfd)`: force alias into exact FD number (closing `newfd` first if needed).
- `open(...)`: allocates a new open file description (new `struct file`).

### FD flags vs file status flags
Descriptor flags (`fcntl(F_GETFD/F_SETFD)`):

- `FD_CLOEXEC`: close FD across successful `execve`.

File status flags (`fcntl(F_GETFL/F_SETFL)`):

- `O_NONBLOCK`
- `O_APPEND`
- `O_ASYNC`
- `O_DIRECT`
- `O_SYNC`
- `O_DSYNC`

Key distinction:

- Descriptor flags are per FD entry.
- File status flags live in the shared open file description (`struct file`) and affect all aliases.
- `F_SETFL` can change only a subset in practice (for example `O_NONBLOCK`, `O_APPEND`, `O_ASYNC`, `O_DIRECT`); creation-time semantics like access mode and sync mode are generally fixed at `open()`.

`O_CLOEXEC` race

- Unsafe pattern: `open(path, ...)` then `fcntl(fd, F_SETFD, FD_CLOEXEC)`.
- In multithreaded code, another thread may `fork/exec` between those calls, leaking FD into child image.
- Safe pattern: set close-on-exec atomically at creation (`open(..., O_CLOEXEC)`, `accept4(..., SOCK_CLOEXEC)`, `pipe2(..., O_CLOEXEC)`, etc.).

### `select`, `poll`, `epoll`
`select`:

- Bitmap (`fd_set`) scanned linearly.
- O(n) scan per call.
- Fixed `FD_SETSIZE` limit (often 1024).

`poll`:

- Array of `pollfd` structs.
- O(n) scan per wait.
- No fixed FD ceiling like `select`, but still linear overhead.

`epoll`:

- Persistent interest set + readiness queue.
- API: `epoll_create1`, `epoll_ctl(ADD/MOD/DEL)`, `epoll_wait`.
- Typical cost tracks number of ready events instead of full FD set size.

`epoll` internals (conceptual):

- Registered interests tracked in an RB-tree keyed by FD/entry.
- Ready entries queued on a ready list consumed by `epoll_wait`.

Level-triggered vs edge-triggered:

- Level-triggered (default): event repeats while condition remains true.
- Edge-triggered (`EPOLLET`): event delivered on state transition; consumer must drain until `EAGAIN`.

Important modes:

- `EPOLLONESHOT`: deliver one event, then require re-arm via `epoll_ctl(..., MOD, ...)`.
- `EPOLLEXCLUSIVE`: reduce thundering herd across multiple waiters on same target.

### Zero-copy data paths
`sendfile(2)`:

- Moves data from file FD to socket FD without userspace bounce buffer.

`splice(2)`:

- Moves data between FDs using a pipe buffer as kernel-side intermediary.

`tee(2)`:

- Duplicates data from one pipe buffer to another without consuming source.

`MSG_ZEROCOPY` (socket send path):

- Asynchronous copy avoidance for large sends; completion notifications arrive on error queue.

When to use:

- High-throughput static content, proxying, log shipping, packet pipelines.
- Measure end-to-end, because syscall count and copy reduction do not always dominate latency.

### Special FD types
`eventfd(2)`:

- 64-bit counter FD for low-overhead notifications, common in event loops and io_uring integration.

`signalfd(2)`:

- Receive signals as readable records; integrates with `epoll` and avoids async handler complexity.

`timerfd_create(2)`:

- Timers as FD readiness events; good for unified event loops.

`memfd_create(2)`:

- Anonymous RAM-backed file with optional sealing (`F_ADD_SEALS`), useful for shared blobs/safe handoff.

`userfaultfd(2)`:

- User-space page fault handling; used in live migration, demand paging, CRIU-like flows.

### Passing FDs via `SCM_RIGHTS`
Mechanism:

- Unix domain sockets + `sendmsg`/`recvmsg` ancillary data (`CMSG`) with `SCM_RIGHTS`.

Operational use cases:

- Privilege separation (broker process opens privileged resource, worker receives FD).
- Socket activation and handoff.
- Capability-style delegation without sharing global namespace permissions.

### Limits and leak detection
System-wide limit:

- `/proc/sys/fs/file-max`

Per-process limit:

- shell `ulimit -n`
- `/proc/<pid>/limits`

Inspection surfaces:

- `/proc/<pid>/fd/`
- `/proc/<pid>/fdinfo/`
- `lsof -p <pid>`

Leak workflow:

1. Sample FD count over time.
2. Break down by type (sockets/files/pipes/eventfds).
3. Correlate growth with traffic pattern and code path.
4. Confirm close path and error handling.

### `io_uring` (brief)
Model:

- Submission Queue (SQ) and Completion Queue (CQ) shared rings between userspace and kernel.
- Batched submission/completion reduces per-I/O syscall overhead (`io_uring_enter`).

Key features:

- Registered files and fixed buffers reduce repeated setup overhead.
- SQPOLL mode allows a kernel polling thread to consume submissions.

Where it helps:

- High-IOPS storage engines.
- Network servers with heavy async I/O and tight tail-latency targets.

Tradeoff:

- Greater complexity and stricter correctness requirements than basic blocking I/O.

## Operational Relevance
- AI and HPC data planes hit FD scaling limits quickly (worker sockets, logs, telemetry streams).
- Quant and low-latency services are sensitive to event-loop mistakes (`EPOLLET` drains, thundering herd).
- Distributed systems often fail first on descriptor hygiene before CPU saturation.
- Privilege-separation and secure FD handoff patterns are central for multitenant control planes.
- io_uring can materially reduce syscall overhead, but only when paired with disciplined architecture and observability.

## Debugging / Failure Scenarios
### 1) `EMFILE` or `ENFILE`
```bash
ulimit -n
cat /proc/sys/fs/file-max
cat /proc/<pid>/limits | rg 'open files'
ls /proc/<pid>/fd | wc -l
lsof -p <pid> | head -n 40
```
Diagnosis:

- `EMFILE`: per-process exhaustion.
- `ENFILE`: system-wide file table exhaustion.

### 2) epoll edge-triggered stall
Symptoms:

- Event loop stops progressing under load.

Checklist:

```bash
strace -ff -e trace=epoll_wait,epoll_ctl,read,write -p <pid>
```

Root cause pattern:

- Handler reads/writes once and returns without draining until `EAGAIN` in `EPOLLET` mode.

### 3) FD leaks across `exec`
Symptoms:

- Child process unexpectedly holds parent sockets/files.

Checklist:

```bash
ls -l /proc/<child_pid>/fd
cat /proc/<child_pid>/fdinfo/<fd>
```

Root cause pattern:

- Missing close-on-exec because FD created without `O_CLOEXEC` (or equivalent atomic API).

### 4) Shared offset corruption after `fork`
Symptoms:

- Interleaved logs or corrupt stream reads across parent/child workers.

Checklist:

- Verify whether workers inherited same FD via `fork` instead of opening independently.
- Use separate opens or `pread/pwrite` style APIs when offset sharing is unsafe.

### 5) Thundering herd on accept/readiness
Symptoms:

- Many workers wake for one event.

Checklist:

- Validate use of `EPOLLEXCLUSIVE` where appropriate.
- Review listener sharding (`SO_REUSEPORT`) and worker model.

## Observability
Core inspection commands:

```bash
# Per-process FD inventory
ls -l /proc/<pid>/fd
ls -l /proc/<pid>/fdinfo
lsof -p <pid>

# Limits
cat /proc/<pid>/limits | rg 'open files'
cat /proc/sys/fs/file-max

# Socket state summary
ss -s
ss -tanp | head -n 40

# Event-loop syscall view
strace -ff -e trace=epoll_wait,epoll_ctl,read,write -p <pid>
```

Signals worth alerting on:

- FD count growth slope per process.
- `EMFILE`/`ENFILE` errors.
- Rising `TIME_WAIT`/`CLOSE_WAIT` with matching FD growth.
- Event-loop stalls where wakeups continue but throughput drops.

## References
- man page: `open(2)`: https://man7.org/linux/man-pages/man2/open.2.html
- man page: `fcntl(2)`: https://man7.org/linux/man-pages/man2/fcntl.2.html
- man page: `dup(2)`: https://man7.org/linux/man-pages/man2/dup.2.html
- man page: `select(2)`: https://man7.org/linux/man-pages/man2/select.2.html
- man page: `poll(2)`: https://man7.org/linux/man-pages/man2/poll.2.html
- man page: `epoll(7)`: https://man7.org/linux/man-pages/man7/epoll.7.html
- man page: `sendfile(2)`: https://man7.org/linux/man-pages/man2/sendfile.2.html
- man page: `splice(2)`: https://man7.org/linux/man-pages/man2/splice.2.html
- man page: `tee(2)`: https://man7.org/linux/man-pages/man2/tee.2.html
- man page: `eventfd(2)`: https://man7.org/linux/man-pages/man2/eventfd.2.html
- man page: `signalfd(2)`: https://man7.org/linux/man-pages/man2/signalfd.2.html
- man page: `timerfd_create(2)`: https://man7.org/linux/man-pages/man2/timerfd_create.2.html
- man page: `memfd_create(2)`: https://man7.org/linux/man-pages/man2/memfd_create.2.html
- man page: `userfaultfd(2)`: https://man7.org/linux/man-pages/man2/userfaultfd.2.html
- man page: `unix(7)` (`SCM_RIGHTS`): https://man7.org/linux/man-pages/man7/unix.7.html
- man pages: `io_uring_setup(2)` and `io_uring_enter(2)`: https://man7.org/linux/man-pages/man2/io_uring_setup.2.html and https://man7.org/linux/man-pages/man2/io_uring_enter.2.html
- liburing project/docs: https://github.com/axboe/liburing and https://github.com/axboe/liburing/wiki
- Cloudflare: io_submit vs epoll context: https://blog.cloudflare.com/io_submit-the-epoll-alternative-youve-never-heard-about/
- Cloudflare: socket balancing and epoll wakeup behavior: https://blog.cloudflare.com/the-sad-state-of-linux-socket-balancing/
- NGINX architecture/performance model: https://www.nginx.com/blog/inside-nginx-how-we-designed-for-performance-scale/
- LWN: io_uring enters mainline: https://lwn.net/Articles/776703/
- LWN: io_uring performance evolution: https://lwn.net/Articles/810414/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from File Descriptors on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where File Descriptors is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where File Descriptors is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
