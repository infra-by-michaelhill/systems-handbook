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

# Syscalls

## Key Questions
Questions this page equips you to answer:

1. What exactly happens between `write()` in userspace and execution of kernel code on x86-64?
2. Why is `clock_gettime()` often much faster than a normal syscall path?
3. How do Spectre/Meltdown mitigations change syscall cost profiles on real fleets?
4. When does syscall overhead matter enough to justify batching (`io_uring`) or API redesign?
5. How do `SA_RESTART` and restartable syscalls change error handling behavior under signals?
6. What is the practical difference between `fork`, `clone`, and `execve` in modern containerized systems?
7. How can you trace a production process's syscall behavior without causing unacceptable overhead?
8. How do seccomp filters interact with performance and compatibility for container workloads?
9. Why do some "permission denied" incidents come from capabilities/seccomp rather than filesystem ACLs?
10. Which syscall semantics are most commonly misunderstood in distributed systems and low-latency services?

## Mental Model
A syscall is the controlled interface between unprivileged process code and privileged kernel services.

- User code runs in ring 3 and cannot execute privileged instructions or directly drive hardware.
- Kernel code runs in ring 0 and owns device access, memory management, scheduler, and security enforcement.
- Syscalls are the normal kernel entry path for user-originated service requests.

In production terms, syscalls are both:

- The mechanism that gives applications power.
- A major source of latency/overhead/visibility for hot paths.

## Control Flow / Architecture
x86-64 syscall path (high level):

1. Userspace places syscall number in `rax` and args in `rdi`, `rsi`, `rdx`, `r10`, `r8`, `r9`.
2. `SYSCALL` instruction transfers control to kernel entry address in `MSR_LSTAR` (`entry_SYSCALL_64`).
3. Kernel entry code saves user context, switches to kernel stack/context, validates syscall number.
4. Dispatch to handler (conceptually `sys_call_table[rax]`, plus wrappers/audit/trace hooks).
5. Handler returns result:
   - non-negative value for success
   - negative errno for failure in kernel convention
6. Exit path restores state and returns to userspace (`SYSRET`/iret path depending on conditions).

Fast-path exception:

- Some time-related calls can be satisfied via vDSO userspace code without full ring transition.

## Internal Mechanics
### 1) What a syscall is
Privilege separation is enforced by CPU and kernel policy.

- User processes cannot safely/legally access hardware MMIO, privileged MSRs, or scheduler internals directly.
- Syscalls provide validated, permission-checked operations (`open`, `mmap`, `futex`, etc.).
- For user-originated work, this syscall path is the legitimate kernel service interface (as opposed to faults, traps, or interrupts raised by exceptional conditions).

### 2) x86-64 syscall mechanism details
Key points:

- Entry instruction: `SYSCALL`.
- Hardware loads kernel `CS/SS` selectors from syscall MSR state and jumps to target from `MSR_LSTAR` (`entry_SYSCALL_64`).
- `rcx` and `r11` are clobbered by the ABI during entry/exit path.
- Argument register order differs from normal C-call ABI after third arg (`r10` instead of `rcx`).
- Exit returns through `SYSRET`-style path when safe, restoring user context and dropping back to ring 3.

Common pitfall:

- Inline assembly syscall wrappers that use wrong register assignments or forget clobbers.

### 3) vDSO (virtual Dynamic Shared Object)

The kernel maps a small read-only page of executable code and data into every process's address space. This is the vDSO. User code (via libc) calls functions in this page directly — no `SYSCALL` instruction, no ring transition, no kernel stack switch.

**Mechanism**:
1. During process creation, the kernel maps the vDSO page at a randomized address (ASLR applies to vDSO too).
2. The kernel communicates the vDSO address via the ELF auxiliary vector: `AT_SYSINFO_EHDR` contains the address of the vDSO ELF header.
3. `ld.so` reads the auxvec, parses the vDSO ELF, and installs function pointers for the exported symbols.
4. When libc calls `clock_gettime()`, it uses the vDSO implementation which reads the kernel's shared `vvar` page (a read-only mapping of kernel variables like the current time and clocksource) and computes the result entirely in userspace.

**What runs via vDSO** (architecture-dependent): `clock_gettime`, `clock_getres`, `gettimeofday`, `getcpu`.

**Why it matters**: A full `clock_gettime` syscall costs ~100-200ns. The vDSO path costs ~10-20ns — an order of magnitude cheaper for high-frequency timing queries (trading loop tick counters, GPU kernel launch timing, span start/end timestamps).

```bash
# See the vDSO mapping in a process's address space
cat /proc/<pid>/maps | grep vdso
cat /proc/<pid>/maps | grep vvar      # the shared kernel variable page

# Disassemble the vDSO (dump it out of the process)
dd if=/proc/<pid>/mem bs=4096 skip=$((0x7fff_ffff_0000 / 4096)) count=1 of=/tmp/vdso.so 2>/dev/null
objdump -d /tmp/vdso.so
```

### 4) vsyscall (legacy)
Legacy vsyscall characteristics (x86-64):

- Historically fixed mapping at `0xffffffffff600000`.
- Replaced by vDSO due security/perf flexibility concerns.
- Fixed address undermined ASLR assumptions.
- Modern kernels typically emulate (`vsyscall=emulate`) or disable (`vsyscall=none`).

### 5) Syscall overhead and optimization

A full syscall on modern x86-64 costs roughly **100–200ns** in the absence of mitigations. The components:
- `SYSCALL` instruction: saves `rip`, `rflags`, `rcx`, `r11`; sets kernel `CS/SS`; jumps to `MSR_LSTAR`
- Kernel entry: save all user registers, switch to kernel stack, call handler
- `SYSRET`: restore user registers, drop back to ring 3

**Spectre/Meltdown mitigations significantly increase this cost** on affected hardware generations:

| Mitigation | What it does | Overhead |
|---|---|---|
| **KPTI** (Kernel Page Table Isolation) | Maintains separate page tables for user and kernel mode; flushes TLB on every kernel entry/exit | +50–100ns on non-PCID hardware; much less with PCID |
| **Retpoline** | Replaces indirect branch instructions with return trampolines to prevent speculative execution of attacker-controlled targets | ~10–30ns per affected indirect branch in the syscall path |
| **IBRS/eIBRS** | Restricts indirect branch speculation across privilege level transitions | eIBRS (enhanced, hardware-supported) has ~5–10ns overhead; original IBRS was 50–100ns |
| **STIBP** | Prevents cross-thread branch target injection (SMT) | Enabled per-task or globally; minimal to moderate overhead |

To check which mitigations are active:
```bash
cat /sys/devices/system/cpu/vulnerabilities/*
grep . /sys/devices/system/cpu/vulnerabilities/spectre_v2
```

**Measuring syscall overhead**:
```bash
# Count syscalls and measure time
perf stat -e syscalls:sys_enter_read -a -- sleep 10

# Measure clock_gettime vDSO vs syscall path (via LD_PRELOAD tricks or perf)
perf stat -e syscalls:sys_enter_clock_gettime ./workload   # should be near-zero if vDSO active
```

**Optimization patterns**:
- Batch I/O with `io_uring` — amortize syscall cost across many operations; SQPOLL mode eliminates syscalls entirely for the submission path
- Use `recvmmsg`/`sendmmsg` for UDP workloads — receive/send multiple messages per syscall
- Design event loops around `epoll_wait` blocking calls rather than tight-loop non-blocking reads
- Keep seccomp filters efficient — every syscall pays the BPF filter evaluation cost when seccomp is active

Throughput intuition:

- a busy service can easily issue `50k-200k` syscalls per second
- if the hot path is dominated by tiny `read`/`write` calls, batching APIs such as `writev`, `sendmmsg`, or `io_uring` usually buy more than micro-optimizing handler internals

### 6) Anatomy of a syscall handler

**Kernel source convention**: handlers are defined with `SYSCALL_DEFINE` macros that handle argument count and marshaling:

```c
SYSCALL_DEFINE3(read, unsigned int, fd, char __user *, buf, size_t, count)
{
    /* handler body */
}
```

This generates `sys_read()` and registers it in `sys_call_table`. The macros also insert argument copy validation and tracing hooks.

**Error semantics**: the kernel returns a negative `errno` value (e.g., `-EINVAL`, `-ENOENT`). The libc wrapper detects a negative return value, negates it, stores it in `errno`, and returns `-1` to the caller.

**Restartable syscalls and ERESTARTSYS**: when a blocking syscall is interrupted by a signal, the kernel must decide what to return to userspace. The flow:

1. Process calls a blocking syscall (e.g., `read()` on a socket waiting for data).
2. A signal arrives and is delivered to the process.
3. The kernel needs to unblock the syscall to deliver the signal.
4. The syscall handler returns `ERESTARTSYS` (not a real errno — it's an internal kernel code).
5. The kernel's signal delivery code checks `ERESTARTSYS`:
   - If the signal handler was installed with `SA_RESTART`: the kernel transparently re-enters the syscall after the signal handler returns. From userspace's perspective, the syscall never failed.
   - If the handler was **not** installed with `SA_RESTART`: the kernel converts `ERESTARTSYS` to `EINTR` and returns `-1` to userspace. The application must explicitly retry.

Not all syscalls use `ERESTARTSYS`. Some use `ERESTARTNOHAND` (never restarted) or `ERESTART_RESTARTBLOCK` (requires special restart handling, used by `nanosleep`/`clock_nanosleep` to restart with remaining time).

```bash
# See whether SA_RESTART is set for a given signal handler
cat /proc/<pid>/status | grep SigCgt   # signals with handlers set
# SA_RESTART is a per-handler flag, not visible directly in /proc — check source or use gdb
```

### 7) Key syscalls every systems engineer should know
Process syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `fork` | Create child process | CoW address space; child gets copied FD table refs | Using `fork` heavily in multithreaded services without exec discipline |
| `clone` | Create task with selected sharing/isolation | `CLONE_VM`, `CLONE_THREAD`, `CLONE_NEW*` define behavior | Misusing namespace flags and breaking isolation/reaping |
| `execve` | Replace process image | PID remains; memory image replaced; CLOEXEC FDs closed | Assuming process identity resets after exec |
| `exit` | Terminate calling process/thread group context | Exit code consumed by parent wait | Not flushing/closing critical state paths |
| `wait4` | Reap child and collect status/resource usage | Blocking/nonblocking wait variants | Zombie leaks due missing wait path |
| `getpid` | Get TGID process ID | vDSO/cache interactions in libc possible | Assuming PID uniqueness across namespaces |
| `getppid` | Get parent PID | Namespace-aware parent view | Misreading PPID in nested PID namespaces |

Memory syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `mmap` | Map memory/file region | `MAP_PRIVATE` vs `MAP_SHARED`, protections, alignment rules | Mapping with wrong sharing/protection and causing CoW explosions |
| `munmap` | Unmap mapped range | Range must match mapping granularity | Unmapping partial regions incorrectly |
| `mprotect` | Change mapping permissions | Permission transitions can trigger shootdowns | Frequent permission flips on hot path |
| `mlock` | Pin pages in RAM | Subject to limits/caps | Locking too much memory and starving reclaim |
| `madvise` | Provide usage hints | Behavior varies by hint; advisory not absolute | Treating hints as strict guarantees |
| `brk` | Adjust process heap end | Legacy allocator mechanism | Assuming modern allocators rely exclusively on `brk` |

File I/O syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `open` | Open file and create FD | `O_CLOEXEC`, `O_NONBLOCK`, `O_DIRECT` etc. | `open` + later `fcntl(FD_CLOEXEC)` race |
| `read` | Read bytes from FD | May return short reads | Assuming full-size reads always |
| `write` | Write bytes to FD | May return short writes | Ignoring partial writes / `EINTR` |
| `pread64` | Positional read | Does not change shared file offset | Mixing with shared-offset logic incorrectly |
| `pwrite64` | Positional write | Offset-explicit write | Assuming atomic multi-writer semantics by default |
| `close` | Release FD reference | Final close may trigger flush/errors | Ignoring close errors on critical data paths |
| `lseek` | Move file offset | Invalid on many non-seekable FDs | Calling on sockets/pipes |
| `fsync` | Flush file data+metadata | Stronger durability semantics | Overusing fsync and killing throughput |
| `fdatasync` | Flush data + required metadata | Usually less metadata flush than fsync | Assuming identical guarantees to fsync everywhere |
| `stat` | Path metadata query | Path-based lookup | TOCTOU race when used for authorization |
| `fstat` | FD metadata query | FD-based avoids path race | Forgetting FD may refer to changed file object |

Advanced I/O syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `sendfile` | Kernel-side file->socket transfer | Avoid user copy for common path | Assuming works for all FD combinations |
| `splice` | Move data via pipe buffers | Flexible kernel data plumbing | Using without understanding blocking behavior |
| `io_uring_setup` | Create io_uring instance | Configures SQ/CQ rings | Ignoring feature/probe compatibility checks |
| `io_uring_enter` | Submit/wait operations | Batching reduces syscall frequency | Tiny batches that lose benefits |
| `io_uring_register` | Register resources | Fixed buffers/files for lower overhead | Registration churn that cancels gains |

FD/sys multiplexing syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `dup` | Duplicate FD to lowest free number | Aliases same open file description | Assuming independent file offset |
| `dup2` | Duplicate onto specific FD | Atomically replaces target FD | Clobbering important FD accidentally |
| `dup3` | `dup2` + flags (`O_CLOEXEC`) | Atomic CLOEXEC setup | Not using CLOEXEC where needed |
| `fcntl` | FD and file status control | `F_GETFD/F_SETFD`, `F_GETFL/F_SETFL`, locks | Confusing FD flags vs file flags |
| `ioctl` | Device/socket-specific control | Command-specific ABI | Portability issues and weak validation |
| `select` | FD readiness bitmap | O(n), FD_SETSIZE limit | Using at large FD counts |
| `poll` | FD readiness array | O(n) scalable beyond FD_SETSIZE | High overhead at massive connection counts |
| `epoll_create1` | Create epoll instance | Event-driven readiness model | Not using CLOEXEC |
| `epoll_ctl` | Register/modify/remove interests | `ADD/MOD/DEL` semantics | Edge-trigger misuse (not draining to EAGAIN) |
| `epoll_wait` | Wait for readiness events | Returns ready list | Assuming one event means all data consumed |

Socket syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `socket` | Create socket endpoint | Domain/type/protocol selection | Wrong domain/type causing subtle behavior |
| `bind` | Bind local address/port | Required for servers and some clients | Port conflicts / wildcard misuse |
| `listen` | Mark socket passive | Backlog semantics with kernel queues | Mis-sizing backlog |
| `accept4` | Accept incoming connection | Can atomically set flags (NONBLOCK/CLOEXEC) | Using `accept` then racing on `fcntl` |
| `connect` | Initiate connection | Blocking/nonblocking connect semantics | Mis-handling `EINPROGRESS` |
| `send` | Send data | Flags affect behavior (`MSG_DONTWAIT`, etc.) | Assuming full send completion |
| `recv` | Receive data | May return short reads/EOF | Treating 0 as transient instead of peer close |
| `sendmsg` | Scatter-gather + ancillary data send | Needed for `SCM_RIGHTS`, advanced control | Complex CMSG formatting bugs |
| `recvmsg` | Receive message + ancillary data | Control message parsing required | Ignoring truncated control data |
| `setsockopt` | Configure socket behavior | TCP/UDP/socket-level options | Unsafe defaults for latency/throughput |

Sync/time syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `futex` | Fast userspace locking primitive | Kernel wait/wake on contention only | Misaligned futex word / incorrect state protocol |
| `nanosleep` | Relative sleep | Signal interruption possible | Ignoring remaining time on EINTR |
| `clock_nanosleep` | Absolute/relative sleep on chosen clock | Absolute mode avoids drift | Using relative sleeps in periodic loops and accumulating jitter |

Capability/security syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `setuid` | Set user ID | Privilege transitions with security constraints | Irreversible drops handled incorrectly |
| `setgid` | Set group ID | Credential transition | Group privilege assumptions wrong |
| `setresuid` | Set real/effective/saved UIDs | Fine-grained credential control | Leaving a privileged saved UID unintentionally |
| `prctl` | Process control misc API | `PR_SET_NO_NEW_PRIVS`, naming, seccomp prereqs | Using broad prctl without compatibility checks |
| `seccomp` | Install/query seccomp state | Filter mode with BPF | Blocking needed syscalls in production |
| `capset` | Set capability sets | Works with capability model and bounding limits | Misunderstanding effective vs permitted sets |

Namespace/cgroup-related syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `clone` (`CLONE_NEW*`) | Create task in new namespace(s) | PID/mount/net/user/etc. isolation | Namespace setup order bugs |
| `unshare` | Detach current task into new namespace(s) | Per-namespace constraints apply | Assuming all namespaces can be unshared in any context |
| `setns` | Join existing namespace | Requires FD to namespace object | Joining wrong namespace and corrupting diagnostics |

Signal syscalls:

| Name | Purpose | Key flags/semantics | Common mistakes |
|---|---|---|---|
| `kill` | Send signal to process/group | PID semantics include groups and special values | Sending to process group accidentally |
| `tgkill` | Send signal to specific thread in TGID | Thread-targeted delivery | Using `kill` when thread precision is required |
| `sigaction` | Install signal handlers | Flags like `SA_RESTART`, `SA_SIGINFO` | Unsafe handler code paths |
| `sigprocmask` | Block/unblock signal masks | Per-thread mask behavior | Forgetting thread-local semantics |
| `signalfd` | Receive signals via FD | Integrates with `epoll` loops | Not blocking signals before signalfd consumption |

### 8) Tracing syscalls
`strace`:

- High fidelity, high overhead relative to tracepoint/eBPF methods.
- Common options:
  - filtering: `-e trace=...`
  - timing: `-T`
  - summary: `-c`

`perf trace`:

- Lower-overhead syscall tracing path using kernel instrumentation.
- Better suited for continuous sampling than naive full strace on busy services.

Rule of thumb:

- `strace` can perturb a hot process by `10-100x`
- `perf trace` is usually materially lighter and is the better first move once the process is busy enough that ptrace overhead changes behavior

`bpftrace`:

- Flexible tracing via syscall tracepoints.
- Example pattern: `tracepoint:syscalls:sys_enter_*`.

Live syscall of a thread:

- `/proc/<pid>/syscall` shows current syscall number/args for running task context.

### 9) Syscall filtering with seccomp
Mechanism:

- `SECCOMP_SET_MODE_FILTER` installs BPF-based allow/deny logic.
- Usually deployed with `no_new_privs` and profiles generated via libseccomp/runtime tooling.

Operational reality:

- Docker and Kubernetes defaults block risky syscalls while allowing common runtime needs.
- Policy drift across kernel versions and workload upgrades is a frequent failure source.

## Operational Relevance
- High-frequency syscall paths (`read/write/poll/clock`) shape latency ceilings in networking and storage-heavy services.
- Syscall policy (`seccomp`, capabilities) is a major component of container hardening and blast-radius control.
- Incorrect syscall assumptions cause production incidents: leaked FDs across exec, short-read/write bugs, futex lock path failures, and unsafe signal handling.
- In AI/HPC clusters, syscall overhead and wakeup behavior affect control-plane throughput and node-level scheduling responsiveness.

## Debugging / Failure Scenarios
### 1) Service is slow under load but CPU looks available
```bash
strace -f -tt -T -p <pid>
perf trace -p <pid>
cat /proc/<pid>/syscall
```
Likely causes:

- Blocking syscall hotspots, excessive tiny syscalls, lock/futex contention.

### 2) New container image crashes with `EPERM`
```bash
cat /proc/<pid>/status | rg '^Seccomp|^Cap'
journalctl -k -b | rg -i seccomp
```
Likely causes:

- Seccomp profile blocks required syscall.
- Capability set missing for requested operation.

### 3) Intermittent `EINTR` failures in IO loops
```bash
strace -f -e trace=read,write,recvfrom,sendto,nanosleep -p <pid>
```
Likely causes:

- Signal interruptions not handled or restart policy misunderstood.

### 4) Zombie accumulation after deploy
```bash
strace -f -e trace=clone,fork,vfork,execve,wait4 -p <parent_pid>
ps -eo pid,ppid,state,cmd | awk '$3 ~ /Z/'
```
Likely causes:

- Parent not calling `wait*` reliably after child exits.

### 5) High syscall rate causing throughput collapse
```bash
perf stat -e syscalls:sys_enter_* -a -- sleep 10
perf trace --sort comm
```
Likely causes:

- Small unbatched operations, inefficient API usage, missing event/batching design.

### 6) Repeated failing `open()` or `connect()` in traces
```bash
strace -c -p <pid>
perf trace -p <pid>
ausyscall --dump | head
```
Likely causes:

- path, DNS, permission, or configuration failure rather than kernel slowness

## Observability
Core syscall observability commands:

```bash
# Attach focused syscall tracing
strace -f -e trace=network,read,write -T -p <pid>

# Summary mode
strace -c -p <pid>

# Lower-overhead tracing
perf trace -p <pid>

# Syscall currently executing
cat /proc/<pid>/syscall

# bpftrace syscall entry distribution
bpftrace -e 'tracepoint:syscalls:sys_enter_* { @[probe] = count(); }'
```

Signals worth tracking in production:

- Syscall rate per request/operation.
- Top syscall latency distribution (`read`, `write`, `futex`, `epoll_wait`, `connect`).
- Seccomp deny counts after policy/image updates.
- `EINTR`, `EAGAIN`, `EMFILE`, `ENFILE`, `EPERM` error-rate changes.

## References
- Linux syscall table (x86-64): https://filippo.io/linux-syscall-table/
- Alternate syscall table explorer: https://syscalls.mebeim.net/?table=x86/64/x64/latest
- Linux kernel x86-64 entry path docs: https://docs.kernel.org/arch/x86/entry_64.html
- Linux kernel ELF auxvec docs (vDSO discovery context): https://docs.kernel.org/arch/x86/elf_auxvec.html
- man page: `vdso(7)`: https://man7.org/linux/man-pages/man7/vdso.7.html
- man page: `syscall(2)`: https://man7.org/linux/man-pages/man2/syscall.2.html
- man page: syscall overview `intro(2)`: https://man7.org/linux/man-pages/man2/intro.2.html
- man page: `seccomp(2)`: https://man7.org/linux/man-pages/man2/seccomp.2.html
- man page: `strace(1)`: https://man7.org/linux/man-pages/man1/strace.1.html
- man page: `perf-trace(1)`: https://man7.org/linux/man-pages/man1/perf-trace.1.html
- man page: `signal(7)`: https://man7.org/linux/man-pages/man7/signal.7.html
- man pages: `io_uring_setup(2)`, `io_uring_enter(2)`, `io_uring_register(2)`: https://man7.org/linux/man-pages/man2/io_uring_setup.2.html, https://man7.org/linux/man-pages/man2/io_uring_enter.2.html, https://man7.org/linux/man-pages/man2/io_uring_register.2.html
- Docker seccomp defaults: https://docs.docker.com/engine/security/seccomp/
- Kubernetes seccomp tutorial/defaults: https://kubernetes.io/docs/tutorials/security/seccomp/
- LWN: On vsyscalls and the vDSO: https://lwn.net/Articles/446528/
- LWN: Meltdown/Spectre mitigation details: https://lwn.net/Articles/744287/
- LWN: io_uring introduction: https://lwn.net/Articles/776703/
- Brendan Gregg Linux performance resources: https://www.brendangregg.com/linuxperf.html
- Brendan Gregg perf tracing primer: https://www.brendangregg.com/blog/2014-06-22/perf-cpu-sample.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Syscalls on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Syscalls is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Syscalls is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
