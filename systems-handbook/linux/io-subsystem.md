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

# I/O Subsystem

## Key Questions
Questions this page equips you to answer:

1. What happens between `write()` returning success and bytes becoming durable on storage?
2. Why can a host with low `MemFree` still serve file reads quickly due to page cache state?
3. When should you pick buffered I/O, `O_DIRECT`, or `mmap` I/O for a production data path?
4. Why can aggressive `fsync` usage collapse throughput even on fast NVMe arrays?
5. How do dirty page thresholds and writeback behavior create latency spikes under bursty writes?
6. How does `epoll` connect to VFS `poll` callbacks, and why does that matter for event-loop correctness?
7. How does `io_uring` reduce syscall overhead, and what tradeoffs come with SQPOLL/fixed buffers?
8. Why did `io_uring` supersede POSIX AIO and libaio for most new Linux async I/O designs?
9. When do `sendfile` and `splice` materially improve performance versus normal read/write loops?
10. Which metrics distinguish block-device saturation from page-cache effects and application-level stalls?

## Mental Model
Linux I/O is a layered pipeline, not a single syscall operation:

1. VFS provides a common object model and file-operation dispatch.
2. Page cache absorbs reads/writes and decouples application I/O from media latency.
3. Writeback and block layer scheduling determine when data reaches devices.
4. Event/async interfaces (`epoll`, `io_uring`) shape submission/completion overhead.

Most production incidents in storage-heavy systems come from mismatch between application assumptions and one of these layers.

## Control Flow / Architecture
1. Application calls I/O API (`read`, `write`, `mmap`, `sendfile`, etc.).
2. VFS resolves file object and dispatches operation through filesystem methods.
3. Buffered path:
   - Reads/writes interact with page cache first.
   - Dirty data is queued for asynchronous writeback.
4. Direct path (`O_DIRECT`):
   - I/O is issued to block layer with alignment/semantics constraints, largely bypassing page cache.
5. Block layer:
   - Requests pass through blk-mq queues and scheduler policy to device driver.
6. Completion:
   - Sync APIs block caller.
   - Async/event APIs (`epoll`, `io_uring`) report readiness/completion.

## Internal Mechanics
### 1) VFS (Virtual Filesystem Switch)
Core VFS objects:

- `superblock`: filesystem instance metadata and operations.
- `inode`: file metadata and inode operations.
- `dentry`: directory-entry cache (`name -> inode` mapping).
- `file`: open file instance (offset, flags, file operations pointer).

Why VFS matters:

- Provides a uniform interface over ext4, XFS, tmpfs, procfs, and others.
- Application code can call `open/read/write` without filesystem-specific logic.

Open path (simplified):

1. Path lookup resolves dentries.
2. Dentry resolves to inode.
3. Kernel allocates `file` object with selected file operations.

### 2) Page cache
Default Linux file I/O is page-cache mediated.

Read path (buffered):

1. Lookup page in cache.
2. Cache hit: copy page data to userspace.
3. Cache miss: fetch from block layer/device, populate cache, then copy to userspace.

Write path (buffered):

1. Copy userspace data into cache pages.
2. Mark pages dirty.
3. Return to caller before media persistence.
4. Flusher/writeback pushes dirty pages to storage later.

Operational implications:

- Page cache is often largest consumer of "free-looking" memory.
- `MemAvailable` is more useful than `MemFree` for capacity reasoning.
- Sequential access benefits from readahead; random access less so.
- A warm page-cache hit is usually on the order of microseconds. A miss that reaches healthy NVMe is usually on the order of `~100 us`, while a miss that falls to HDD is usually on the order of milliseconds. That gap is why page-cache state changes can move p99 latency by orders of magnitude even when application code is unchanged.

Dirty control knobs:

```bash
cat /proc/sys/vm/dirty_ratio
cat /proc/sys/vm/dirty_background_ratio
cat /proc/sys/vm/dirty_expire_centisecs
cat /proc/sys/vm/dirty_writeback_centisecs
```

### 3) Buffered I/O vs Direct I/O vs mmap I/O
| Mode | Cache path | Typical strengths | Typical pitfalls |
|---|---|---|---|
| Buffered (default) | Uses page cache | Great for warm read latency and general-purpose workloads | Double-copy and cache pollution for DBs that manage their own cache |
| Direct (`O_DIRECT`) | Bypasses most page-cache path | Predictable DB-controlled caching; avoids double buffering | Alignment constraints (often 512/4096); can reduce small-I/O efficiency |
| `mmap` (`MAP_SHARED`) | Fault-driven page cache access | Zero explicit userspace copy API path; useful random indexed reads | Fault behavior/latency complexity and writeback semantics surprises |

Practical guidance:

- Buffered for most services.
- `O_DIRECT` when application owns caching strategy (data-systems/log engines).
- `mmap` for read-heavy indexed structures and shared mapping patterns.

### 4) `fsync` durability semantics
- `fsync(2)`: flush data and required metadata for file durability.
- `fdatasync(2)`: flush data and only metadata needed for retrieval.
- `sync(2)` / `syncfs(2)`: broader filesystem/system flush controls.
- `sync_file_range(2)`: range-based writeback control (not full durability equivalent by itself).

Why expensive:

- Forces writeback progress and journal commit coordination.
- Requires ordering/barrier semantics down stack.
- Storage firmware flush/cache policies can add tail latency.

Critical correctness rule:

- Successful `write()` means data reached kernel buffers, not durable media.

### 5) Writeback (`pdflush` history, modern flusher threads)
Historical note:

- `pdflush` was old global writeback machinery.
- Modern kernels use per-backing-device/writeback worker infrastructure (`wb_workqueue` style model).

Behavior:

- Flusher threads push dirty pages on age/threshold triggers.
- If dirty generation outruns flusher throughput, callers may stall in balance/reclaim paths.

High-signal control:

```bash
cat /proc/sys/vm/dirty_writeback_centisecs
```

### 6) Block layer and I/O scheduling
Request path (buffered write/read miss):

- VFS -> page cache -> block layer (blk-mq) -> device driver -> hardware.

Schedulers (device/workload dependent):

- `none` (common with NVMe multi-queue hardware)
- `mq-deadline`
- `bfq`
- `kyber` (availability depends on kernel/device stack)

Cgroup throttling:

- v2 `io.*` controls or legacy v1 `blkio` controllers can enforce IOPS/BW limits.

Useful fields in `iostat -xz`:

- `await` (end-to-end device wait)
- `%util`
- `r/s`, `w/s`
- `svctm` is deprecated and should not drive decisions in modern kernels.

### 7) `epoll` and I/O subsystem interaction
`epoll` is an event mux, not a storage API.

Relationship to VFS:

- `epoll` readiness checks leverage file `poll()` operation hooks exposed through VFS objects.

`epoll_wait` timeout semantics:

- `-1`: block indefinitely.
- `0`: poll/nonblocking check.
- `>0`: timeout in milliseconds.

Deployment patterns:

- Single-threaded loop (nginx style) for connection-heavy services.
- Thread-per-core/event-loop sharding with `EPOLLEXCLUSIVE` to reduce thundering herd.

### 8) `io_uring`
Architecture:

- SQ (submission queue) and CQ (completion queue) rings are shared between userspace and kernel.

Submission flow:

1. Fill `io_uring_sqe`.
2. Advance SQ tail.
3. Enter kernel (`io_uring_enter`) or rely on SQPOLL.

Completion flow:

1. Read `io_uring_cqe` entries.
2. Consume completions by advancing CQ head.

Operation coverage includes:

- file/socket ops: `read`, `write`, `readv`, `writev`, `sendmsg`, `recvmsg`, `accept`, `connect`, `fsync`, poll, timeout, `splice`, `tee`, etc.

Performance features:

- `SQPOLL`: kernel thread polls SQ, reducing submission syscall frequency.
- Fixed buffers/files via `io_uring_register`: lower per-op setup/pinning overhead.
- Linked requests (`IOSQE_IO_LINK`) to chain dependent operations.

Submission-path intuition:

- traditional per-operation syscall paths often spend low microseconds of CPU time once entry, bookkeeping, and wakeup costs are counted
- tuned shared-ring `io_uring` paths can push submission overhead into the low hundreds of nanoseconds for some workloads

Treat those as architecture-dependent ranges, not guarantees. Queue depth, polling mode, CPU pinning, and storage behavior still dominate end-to-end latency.

Performance note:

- Throughput gains (for example multi-million IOPS) are workload/hardware dependent; benchmark with real queue depth, CPU pinning, and storage/network characteristics.
- In tuned lab workloads, SQPOLL designs can reach order-of-magnitude gains (for example ~10M IOPS class) versus much lower synchronous baselines (for example ~1M class), but treat these as architecture-dependent, not guaranteed numbers.

### 9) Async I/O before `io_uring`
POSIX AIO:

- Commonly implemented with helper threads in userspace/libc path.
- Limited value for high-throughput Linux-native async designs.

libaio (native AIO):

- `io_submit` / `io_getevents` model.
- Historically best with `O_DIRECT` and narrower operation coverage.
- Ergonomic and capability limits led to broader migration toward `io_uring`.

Why `io_uring` wins:

- Unified async model across file and socket operations.
- Better batching and shared-ring design.
- Lower overhead and broader modern kernel investment.

### 10) `sendfile` and `splice` zero-copy paths
`sendfile(2)`:

- Common file->socket data path without userspace bounce buffers.
- Widely used in static file serving/proxy paths.

`splice(2)`:

- Moves data between FDs using pipe buffers; at least one side must be a pipe.
- Useful for high-throughput relay/proxy pipelines.

Use case fit:

- Large transfer paths where copy avoidance and syscall reduction improve efficiency.

### 11) Filesystem internals (brief)
See [`filesystem-internals.md`](./filesystem-internals.md) for full detail.

Key concepts:

- Journaling provides metadata consistency via write-ahead logging.
- ext4 modes (`data=ordered`, `data=journal`) change ordering/durability tradeoffs.
- ext4 extents and `flex_bg` improve large filesystem behavior.
- XFS emphasizes scalability, delayed allocation, and strong parallelism traits.

### 12) Observability for I/O
Essential commands:

```bash
iostat -xz 1
iotop -oPa
cat /proc/diskstats
cat /sys/block/<dev>/stat
```

Detailed tracing:

```bash
blktrace -d /dev/<dev> -o - | blkparse -i -

# Example bpftrace sketches
bpftrace -e 'kprobe:vfs_read { @[comm] = count(); }'
bpftrace -e 'tracepoint:block:block_rq_complete { @lat[args->dev] = hist(args->nr_bytes); }'
```

Interpretation priorities:

- Distinguish page-cache hits from device-bound misses.
- Separate queueing (`await`) from pure service time assumptions.
- Correlate per-process write rate with dirty/writeback behavior.

## Operational Relevance
- AI/HPC nodes can be limited by storage path behavior (writeback, queueing, sync policy) before raw CPU or RAM limits.
- Quant and low-latency systems are sensitive to fsync barriers, page faults on mapped files, and scheduler interaction with async I/O.
- Misusing `O_DIRECT` or `mmap` can degrade both latency and throughput despite "advanced" configuration.
- Correct event/async model choice (`epoll` vs `io_uring`) is architecture-level, not micro-optimization.

## Debugging / Failure Scenarios
### 1) "Writes are fast, but data loss on crash"
```bash
strace -f -e trace=write,fsync,fdatasync,sync_file_range -p <pid>
```
Likely causes:

- Application relies on `write()` completion without durability barrier strategy.

### 2) "Storage %util low, but app latency high"
```bash
iostat -xz 1
cat /proc/pressure/io
perf sched record -- sleep 10 && perf sched latency
```
Likely causes:

- Queueing above block layer, lock contention, or scheduler delay, not pure device saturation.
- On healthy local NVMe, sustained `await` above roughly `~5 ms` is already a warning sign that queueing, firmware stalls, or filesystem serialization are dominating.

### 3) "Page cache thrash after workload change"
```bash
cat /proc/meminfo | rg 'MemFree|MemAvailable|Cached|Dirty|Writeback'
cat /proc/vmstat | rg 'pgscan|pgsteal|workingset|pgmajfault'
```
Likely causes:

- Random working set exceeds cache residency; readahead assumptions invalid.

### 4) "O_DIRECT deployment slowed workload"
```bash
strace -f -e trace=open,read,write,pread64,pwrite64 -p <pid>
```
Likely causes:

- Misalignment and small-I/O pattern make direct path less efficient than buffered path.

### 5) "io_uring rollout regressed p99"
```bash
perf stat -e context-switches,cpu-migrations -p <pid> sleep 10
```
Likely causes:

- Poor queue-depth tuning, suboptimal SQPOLL placement, or fixed-buffer registration strategy mismatch.

## Observability
Core host and device signals:

```bash
iostat -xz 1
cat /proc/diskstats
cat /sys/block/<dev>/stat
cat /proc/pressure/io
```

Cache/writeback signals:

```bash
cat /proc/meminfo | rg 'MemAvailable|Cached|Dirty|Writeback'
cat /proc/vmstat | rg 'pgpgin|pgpgout|pswp|nr_dirty|nr_writeback'
```

Per-process and syscall-level:

```bash
pidstat -d 1
strace -f -e trace=read,write,fsync,fdatasync,io_uring_enter -p <pid>
```

Block tracing and flame analysis:

```bash
blktrace -d /dev/<dev> -o - | blkparse -i -
```

First checks:

- `iostat -xz 1` to separate utilization, queueing, and latency
- `blktrace` when you need device-level latency shape instead of application guesses
- `pidstat -d 1` or `/proc/<pid>/io` to confirm the process is issuing the I/O pattern you think it is

## References
- Kernel docs: VFS: https://docs.kernel.org/filesystems/vfs.html
- Kernel docs: filesystem index: https://docs.kernel.org/filesystems/index.html
- Kernel docs: block layer index: https://docs.kernel.org/block/index.html
- Kernel docs: cgroup v2 I/O controller context: https://docs.kernel.org/admin-guide/cgroup-v2.html
- man pages: `open(2)`, `read(2)`, `write(2)`, `fsync(2)`, `fdatasync(2)`, `mmap(2)`, `splice(2)`, `sendfile(2)`, `epoll(7)`: https://man7.org/linux/man-pages/man2/open.2.html, https://man7.org/linux/man-pages/man2/read.2.html, https://man7.org/linux/man-pages/man2/write.2.html, https://man7.org/linux/man-pages/man2/fsync.2.html, https://man7.org/linux/man-pages/man2/fdatasync.2.html, https://man7.org/linux/man-pages/man2/mmap.2.html, https://man7.org/linux/man-pages/man2/splice.2.html, https://man7.org/linux/man-pages/man2/sendfile.2.html, https://man7.org/linux/man-pages/man7/epoll.7.html
- man pages: `io_uring_setup(2)`, `io_uring_enter(2)`, `io_uring_register(2)`: https://man7.org/linux/man-pages/man2/io_uring_setup.2.html, https://man7.org/linux/man-pages/man2/io_uring_enter.2.html, https://man7.org/linux/man-pages/man2/io_uring_register.2.html
- Jens Axboe io_uring documentation/paper: https://kernel.dk/io_uring.pdf
- LWN: io_uring introduction: https://lwn.net/Articles/776703/
- LWN: io_uring performance evolution: https://lwn.net/Articles/810414/
- Brendan Gregg Linux performance resources: https://www.brendangregg.com/linuxperf.html
- Brendan Gregg flamegraphs: https://www.brendangregg.com/flamegraphs.html
- High-performance I/O talk (Kernel Recipes): https://www.youtube.com/watch?v=-5T4Cjw46ys
- Linux Foundation io_uring talk: https://www.youtube.com/watch?v=AaaH6skUEI8
- Linux Storage, Filesystem, Memory-Management, and BPF Summit (program/schedule): https://events.linuxfoundation.org/lsfmm/program/ and https://events.linuxfoundation.org/lsfmm/program/schedule/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from I/O Subsystem on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where I/O Subsystem is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where I/O Subsystem is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
