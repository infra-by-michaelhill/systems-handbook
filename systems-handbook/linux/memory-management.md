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

# Memory Management

## Key Questions
Questions this page equips you to answer:

1. What exact sequence happens when a process writes to a page after `fork()`, and why can that cause p99 latency spikes?
2. How can a node show plenty of free CPU yet stall due to memory pressure, reclaim, or TLB effects?
3. When should you force HugeTLB pages versus relying on THP, and when should THP be disabled?
4. Why does NUMA imbalance hurt throughput for AI/HPC jobs even when total memory is sufficient?
5. How do `memory.high`, `memory.max`, and `memory.oom.group` change behavior under cgroup pressure?
6. What is the difference between minor and major page faults in practice, and how do you prove which one dominates?
7. Why are TLB shootdowns expensive on many-core systems, and how do PCID and mapping strategy affect that cost?
8. How do `mlock`, `madvise`, and `mremap` change runtime behavior for latency-sensitive services?
9. What evidence distinguishes OOM-killer events from reclaim-induced stalls and from memory bandwidth saturation?
10. Which kernel counters and `/proc` views are the fastest path to root-cause memory regressions in production?

## Mental Model
Linux memory management is a multi-layer control system:

1. Virtual memory gives each process an address-space abstraction.
2. Page tables map virtual pages to physical frames.
3. Allocators manage physical memory for kernel and userspace demands.
4. Reclaim and swap enforce survivability under pressure.
5. NUMA and huge page policies determine locality and translation efficiency.

Most real incidents are not "out of memory" in a binary sense. They are usually one of:

- Translation inefficiency (TLB misses, shootdowns).
- Locality inefficiency (remote NUMA access).
- Reclaim pressure (direct reclaim stalls).
- Policy mismatch (THP/cgroup/OOM settings vs workload behavior).

## Control Flow / Architecture
1. Process allocates memory (`malloc`, `mmap`, stack growth).
2. Kernel creates or updates a VMA (`vm_area_struct`) describing the mapping range and permissions.
3. Access to an unmapped/not-present page triggers a page fault.
4. Fault handler resolves mapping:
   - Populate zero page / file-backed page / CoW page.
   - Update page table entries and TLB state.
5. Under pressure, kernel reclaim path (`kswapd` or direct reclaim) scans LRU lists.
6. If reclaim fails and no usable swap remains, OOM policy selects victim(s).
7. On NUMA systems, balancing and placement decisions influence future access latency and bandwidth.

## Internal Mechanics
### 1) Virtual memory fundamentals
x86-64 canonical address model (common 4-level mode):

- Userspace: roughly 0 to 128 TiB virtual range.
- Kernel: high canonical half (layout varies by kernel config and KASLR).

`/proc/<pid>/maps` fields:

- `addr`: start-end virtual range.
- `perms`: `rwx` + shared/private marker.
- `offset`: file offset for mapped file.
- `dev`: device major:minor.
- `inode`: backing inode.
- `name`: file path or pseudo-name (`[heap]`, `[stack]`, `[vdso]`, etc.).

VMA role:

- `vm_area_struct` represents a contiguous region with same policy/protection/backing semantics.
- Kernel tracks VMAs in per-process memory map metadata and uses them in fault handling and permissions checks.

Page sizes:

- Base page typically 4 KiB.
- Huge pages (2 MiB, 1 GiB on x86-64) reduce TLB pressure for large working sets.

### 2) Page tables and hardware interaction
x86-64 4-level translation:

- PGD -> PUD -> PMD -> PTE -> physical frame.

5-level paging:

- LA57 adds one level to expand virtual address space beyond 128 TiB userspace.

TLB behavior:

- TLB caches recent virtual-to-physical translations.
- TLB miss cost is workload-dependent; ~100 cycles is a useful order-of-magnitude baseline.
- Some entries are effectively process-specific; global mappings can persist across context switches.

TLB shootdown:

- When mappings change, other CPUs running that address space may need invalidation IPIs.
- On large SMP systems, shootdown synchronization can dominate cost for mapping-heavy operations.

PCID (Process-Context Identifiers):

- Tags TLB entries by address-space context.
- Reduces full-TLB flush frequency during context switches, improving translation locality.

### 3) Memory allocation stack
Kernel physical allocator:

- Buddy allocator keeps free lists by order (commonly 2^0 .. 2^10 base pages).
- Splits higher-order blocks for allocation; coalesces buddies on free.
- Susceptible to fragmentation for high-order requests under long uptime/churn.

Kernel object allocator:

- Slab/SLUB caches typed objects (task structs, dentries, inodes, etc.).
- Reduces allocation overhead and fragmentation for frequent object sizes.

Userspace allocation:

- Small allocations often come from heap arenas (`brk`/`sbrk` historically).
- Larger/independent regions typically use `mmap`.
- glibc `malloc` uses arenas and bins; high thread counts can increase fragmentation/footprint.

### 4) `mmap` and memory policy controls
Mapping types:

- Anonymous mappings: not file-backed, often heap-like working memory.
- File-backed mappings: executable/text, shared data files, page-cache-backed regions.

Sharing modes:

- `MAP_PRIVATE`: CoW semantics on write.
- `MAP_SHARED`: writes visible across mappings and can propagate to backing storage.

Latency controls:

- `mlock(2)` / `mlockall(2)`: pin pages to avoid swap-induced page faults.
- `madvise(2)` hints:
  - `MADV_SEQUENTIAL`, `MADV_RANDOM`
  - `MADV_DONTNEED`
  - `MADV_HUGEPAGE`
  - `MADV_DONTFORK`
  - `MADV_POPULATE_WRITE` (pre-fault writable pages for predictable post-fork behavior)
- `mremap(2)`: resize/remap region with less copy pressure than manual realloc+copy paths.

### 5) Copy-on-write (CoW)
`fork()` CoW design:

1. Duplicate page tables, not physical pages.
2. Mark shared writable pages read-only in both parent and child.
3. First write triggers CoW page fault.
4. Kernel allocates/copies page, updates PTE, resumes execution.

Impact:

- Low initial fork cost.
- Deferred write fault cost can cause latency bursts under write-heavy child activity.

### 6) Page faults
Minor fault:

- No disk read needed (for example CoW, demand-zero, already-cached file page, stack growth handling).
- Typically lands in the low-microsecond class on healthy systems; it is visible at scale but not a storage event.

Major fault:

- Requires disk I/O (file page not resident or swap-in).
- Usually jumps into the sub-millisecond to multi-millisecond class depending on backing device and queueing, which is why a handful of major faults can dominate tail latency.

Counters:

- `/proc/<pid>/stat` includes `minflt` and `majflt`.

Stack growth and guard page:

- Stack expands on fault into guard-checked region.
- Access beyond growth rules/guard causes `SIGSEGV`.

### 7) Memory zones and NUMA
Zones (architecture-dependent relevance):

- `ZONE_DMA`
- `ZONE_DMA32`
- `ZONE_NORMAL`
- `ZONE_HIGHMEM` (32-bit legacy)
- `ZONE_MOVABLE`

NUMA model:

- Memory is partitioned into nodes with different access latencies from each CPU.
- Local-node memory is lower latency/higher effective bandwidth than remote-node memory.

Placement controls:

```bash
numactl --membind=0 --cpunodebind=0 <cmd>
numactl --interleave=all <cmd>
cat /proc/<pid>/numa_maps
```

NUMA balancing:

- Kernel may migrate pages or move task placement based on access patterns.
- Can help or hurt depending on workload stability and migration overhead.

### 8) Huge pages
Why huge pages matter:

- Fewer PTEs and fewer TLB entries for same memory footprint.
- Lower page-walk overhead for large contiguous working sets.

Explicit HugeTLB:

- Reserve pool via `/proc/sys/vm/nr_hugepages`.
- Use `MAP_HUGETLB` mappings (strict allocation semantics).

THP (Transparent Huge Pages):

- Opportunistic promotion/collapse to huge pages (with `khugepaged`).
- Controls under `/sys/kernel/mm/transparent_hugepage/`.
- Common tuning via `madvise(MADV_HUGEPAGE)` or policy files (`enabled`, `defrag`).

THP pitfalls:

- Compaction and collapse work can add latency spikes.
- Some latency-sensitive services prefer `madvise` mode or disabling THP.

### 9) Swap and reclaim
Reclaim internals (conceptual):

- LRU-based scanning of active/inactive anon/file lists.
- Background reclaim via `kswapd`.
- Direct reclaim in allocation path when background reclaim cannot keep up.
- `kswapd` tries to keep free memory above zone watermarks; once allocations fall through into direct reclaim, latency-sensitive work is now paying reclaim cost in its own critical path.

Swappiness:

- Influences anon-vs-file reclaim bias.

Compressed swap helpers:

- `zswap`: compressed cache for swapped pages before disk write.
- `zram`: compressed RAM block device used as swap.

Useful counters (`/proc/vmstat`):

- `pgscan_kswapd`, `pgsteal_kswapd`
- `pswpin`, `pswpout`
- also useful: `pgscan_direct`, `pgsteal_direct`, `allocstall`

### 10) OOM killer behavior
OOM trigger path:

- Allocation fails after reclaim attempts and swap options are exhausted/insufficient.

Victim selection:

- `oom_score` reflects kill desirability.
- `oom_score_adj` (`-1000` to `1000`) biases selection (`-1000` means do not kill).

cgroup OOM:

- `memory.oom.group=1` kills cgroup as a unit, often safer for tightly coupled process groups.

Reading OOM events:

- Kernel log (`dmesg`/journal) includes victim PID, memory stats, cgroup context, and kill decision traces.

### 11) Memory pressure signals
`/proc/meminfo` high-signal fields:

- `MemFree`
- `MemAvailable`
- `Cached`
- `Buffers`
- `Dirty`
- `Writeback`
- `SReclaimable`
- Swap usage is typically derived (`SwapTotal - SwapFree`) as "SwapUsed" in dashboards.

PSI:

- `/proc/pressure/memory` with `some` and `full` metrics (avg10/avg60/avg300 + total stalls).
- cgroup-level pressure: `<cgroup>/memory.pressure`.
- cgroup breakdown: `<cgroup>/memory.stat` is the fastest way to separate anon, file cache, slab, and reclaim activity when "memory usage" is too coarse to explain the problem.

### 12) Common performance problems
Page-fault storms after fork:

- Pattern: large parent, many child writes, massive CoW fault wave.
- Mitigation: pre-fault where appropriate (`MADV_POPULATE_WRITE`), reduce post-fork writes, use worker pools.

TLB thrashing:

- Pattern: many small sparse mappings or high page churn.
- Mitigation: mapping consolidation, huge pages where valid, better locality.

NUMA imbalance:

- Pattern: one node full/hot, remote memory traffic high.
- Mitigation: explicit binding/interleave policy, per-socket sharding.

Memory bandwidth saturation:

- Pattern: CPU not fully utilized but LLC miss and memory-controller pressure high.
- Evidence: perf counters and hardware telemetry.

## Operational Relevance
- AI training and inference nodes often fail on memory locality and reclaim behavior before raw capacity limits.
- HPC and quant workloads are sensitive to tail latency from CoW faults, THP compaction, and direct reclaim stalls.
- Containerized environments introduce policy interactions: cgroup limits, OOM grouping, and NUMA constraints can conflict.
- Correct memory policy improves both SLO stability and hardware efficiency.

## Debugging / Failure Scenarios
### 1) "Node is slow but not OOM"
```bash
vmstat 1
cat /proc/meminfo
cat /proc/pressure/memory
cat /proc/vmstat | rg 'pgscan|pgsteal|allocstall|pswp'
```
Interpretation:

- Rising `allocstall` and direct reclaim counters with memory PSI indicates stall pressure, not immediate OOM.

### 2) "Intermittent p99 spikes after deploy"
```bash
pidstat -r -u -p <pid> 1
cat /proc/<pid>/stat
perf stat -p <pid> -e page-faults,minor-faults,major-faults,cache-misses,LLC-load-misses sleep 10
```
Interpretation:

- Elevated minor faults after fork-heavy changes often indicates CoW storm effects.

### 3) "Container OOM kills despite free host memory"
```bash
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.max
cat /sys/fs/cgroup/<group>/memory.high
cat /sys/fs/cgroup/<group>/memory.stat
cat /sys/fs/cgroup/<group>/memory.events
cat /sys/fs/cgroup/<group>/memory.oom.group
```
Interpretation:

- Cgroup hard cap or high-threshold reclaim may trigger local OOM independent of host-level free memory.

### 4) "NUMA regression on multi-socket hosts"
```bash
numactl --show
cat /proc/<pid>/numa_maps | head -n 40
perf stat -p <pid> -e cache-misses,LLC-load-misses sleep 10
```
Interpretation:

- Remote-heavy page placement and increased miss pressure indicate locality failure.

### 5) "THP helped throughput but hurt latency"
```bash
cat /sys/kernel/mm/transparent_hugepage/enabled
cat /sys/kernel/mm/transparent_hugepage/defrag
grep -E 'thp|compact' /proc/vmstat | head -n 40
```
Interpretation:

- Compaction/collapse activity can explain latency spikes; evaluate `madvise` mode or selective disable.

## Observability
Core memory telemetry:

```bash
# Capacity and pressure
cat /proc/meminfo
cat /proc/pressure/memory

# Reclaim and swap behavior
cat /proc/vmstat | rg 'pgscan|pgsteal|allocstall|pswp|oom_kill'

# Process-level mapping and fault signals
cat /proc/<pid>/maps
cat /proc/<pid>/smaps_rollup
cat /proc/<pid>/stat

# Cgroup memory controls and pressure
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.events
cat /sys/fs/cgroup/<group>/memory.pressure
```

Useful active profiling:

```bash
perf stat -e page-faults,minor-faults,major-faults,cache-misses,LLC-load-misses -p <pid> sleep 10
numastat -p <pid>
```

High-signal alert ideas:

- Sustained memory PSI (`some`/`full`) above baseline.
- Rising `allocstall` and direct reclaim counters.
- Unexpected growth in major faults or swap-in/out rate.
- Repeated cgroup `oom_kill` events.

## References
- Linux kernel memory docs index: https://docs.kernel.org/mm/index.html
- Linux kernel admin MM docs: https://docs.kernel.org/admin-guide/mm/index.html
- Linux kernel THP docs: https://docs.kernel.org/admin-guide/mm/transhuge.html
- Linux kernel NUMA memory policy docs: https://docs.kernel.org/admin-guide/mm/numa_memory_policy.html
- Linux kernel cgroup v2 memory controller docs: https://docs.kernel.org/admin-guide/cgroup-v2.html
- Linux kernel `/proc` docs: https://docs.kernel.org/filesystems/proc.html
- Ulrich Drepper, *What Every Programmer Should Know About Memory*: https://akkadia.org/drepper/cpumemory.pdf
- Brendan Gregg Linux performance resources: https://www.brendangregg.com/linuxperf.html
- Brendan Gregg USE method: https://www.brendangregg.com/usemethod.html
- LWN: Transparent huge pages in 2.6.38: https://lwn.net/Articles/423584/
- LWN: AutoNUMA: the other approach to NUMA scheduling: https://lwn.net/Articles/488709/
- LWN: Taming the OOM killer: https://lwn.net/Articles/317814/
- man page: `mmap(2)`: https://man7.org/linux/man-pages/man2/mmap.2.html
- man page: `madvise(2)`: https://man7.org/linux/man-pages/man2/madvise.2.html
- man page: `mlock(2)`: https://man7.org/linux/man-pages/man2/mlock.2.html
- man page: `mremap(2)`: https://man7.org/linux/man-pages/man2/mremap.2.html
- man page: `proc(5)`: https://man7.org/linux/man-pages/man5/proc.5.html
- man page: `numactl(8)`: https://man7.org/linux/man-pages/man8/numactl.8.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Memory Management on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Memory Management is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Memory Management is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
