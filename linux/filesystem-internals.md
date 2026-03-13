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

# Filesystem Internals

## Key Questions
Questions this page equips you to answer:

1. How does pathname lookup move from a string path to a `struct file`, and where do dcache hits change latency?
2. Why does deleting a file not free space when another process still holds an open FD?
3. What kernel-level differences between ext4 and XFS matter for large parallel write workloads?
4. How do ext4 journal modes (`writeback`, `ordered`, `journal`) change crash-consistency and performance behavior?
5. Why do CoW filesystems enable snapshots and atomic updates, and where do they pay with write amplification?
6. How can inode exhaustion break a system while `df -h` still shows available capacity?
7. When should you choose tmpfs versus disk-backed filesystems for runtime paths like `/run`, `/tmp`, and `/dev/shm`?
8. How do advisory lock semantics differ between `flock`, POSIX `fcntl` locks, and OFD locks?
9. What mount and mkfs options materially change durability and performance behavior in production?
10. Which `/proc`, `/sys`, and filesystem tools give the fastest proof for metadata/cache/path-lookup bottlenecks?

## Mental Model
Linux filesystems are layered:

1. VFS provides a common object and operation model.
2. Concrete filesystems (ext4, XFS, btrfs, tmpfs, procfs, sysfs) implement that model.
3. Page cache and block layer mediate data movement and durability.
4. Names (dentries), metadata (inodes), and open instances (`struct file`) have separate lifecycles.

Most production surprises come from mixing these lifecycles incorrectly, especially around cache, links, and open descriptors.

## Control Flow / Architecture
Typical open path:

1. Userspace calls `open()`.
2. Kernel performs pathname walk (`path_lookupat`/modern path-walk internals).
3. Dentry cache hit/miss determines lookup cost.
4. Permission checks are applied on resolved inode(s).
5. Filesystem-specific inode operations resolve metadata and backing blocks/extents.
6. Kernel allocates `struct file` (per-open state) and returns FD.

Read/write then flows through VFS operations and usually page cache, with eventual block-layer submission for misses/writeback.

## Internal Mechanics
### 1) VFS layer objects (deep dive)
`struct super_block`:

- Filesystem instance-wide state.
- Includes superblock ops (`s_op`) for mount/sync/inode lifecycle coordination.

`struct inode`:

- File metadata: mode/permissions, ownership, timestamps, size, block/extent mapping.
- Inode has no filename; names live in dentries.

`struct dentry`:

- Name -> inode association in a directory context.
- Dentry cache (`dcache`) accelerates path lookup.
- Unused dentries are reclaimed via LRU-like cache pressure behavior.

`struct file`:

- Per-open instance state (offset, flags, ops pointer `f_op`, refcount).
- Multiple FDs/processes can reference the same open file description semantics depending on `dup`/`fork` patterns.

Path lookup notes:

- Dcache hits bypass expensive on-disk metadata walks.
- Misses trigger filesystem lookup and may involve I/O.
- Permission checks happen throughout traversal and final object resolution.

### 2) ext4 internals
Extent-based layout:

- Extents replace legacy block maps for large files.
- Improves contiguous allocation and reduces metadata overhead/fragmentation.

Journal (`jbd2`):

- Write-ahead log for consistency.
- Modes and their crash-consistency/performance tradeoffs:
  - `data=writeback`: metadata is journaled; data writes are not ordered relative to journal commits. Fastest. After a crash, a file that was being written may contain stale (pre-truncation) data blocks even though its size metadata was updated. Acceptable when application-level durability handles consistency.
  - `data=ordered` (default): metadata is journaled; data is written to disk before the associated metadata journal commit. Guarantees that after a crash, any metadata update reflects fully written data. Good balance of safety and performance. Does not protect against torn writes within a single `write()` call.
  - `data=journal`: both data and metadata are written to the journal before final placement. Strongest consistency, highest overhead (data written twice). Useful when application cannot tolerate torn writes; generally too slow for high-throughput workloads.

Crash recovery:

- Journal replay restores metadata consistency after unclean shutdown.
- Commit behavior influenced by mount options (for example `commit=` interval).
- Operational visibility for journaling often comes from `jbd2` procfs entries (for example `/proc/fs/jbd2/<dev>/info`) plus ext4 sysfs nodes under `/sys/fs/ext4/<dev>/`.
- Some environments/documentation reference `/proc/sys/fs/ext4/*` tunables; exact keys are kernel/version dependent.

Allocation and directories:

- Block groups improve locality.
- Group descriptors track allocation metadata.
- `dir_index` uses HTree indexing for large directory scalability.

Delayed allocation (`mballoc`):

- Defers physical block assignment to writeback time to improve extent contiguity.

Online defragmentation:

- `e4defrag` can reduce fragmentation in long-lived workloads.

### 3) XFS internals
Allocation groups (AGs):

- Partition filesystem space into parallel allocation domains.
- Supports higher concurrency on multi-core systems.

B+ tree-heavy metadata:

- Free-space tracking.
- Inode indexing.
- Extent mappings.

Logging:

- Write-ahead metadata log (XLOG), optionally on separate log device.

Delayed allocation:

- Similar principle to ext4 but optimized for high parallel throughput.

Strength profile:

- Large filesystems/files.
- High-throughput concurrent metadata/data operations.
- Online growth and mature repair tooling (`xfs_repair`).

### 4) Copy-on-write filesystems (brief btrfs view)
btrfs design highlights:

- CoW B-tree metadata/data model.
- Subvolumes and snapshots.
- Checksumming and integrated RAID-like capabilities.

Why snapshots work:

- CoW preserves previous blocks and updates pointers atomically.

Tradeoffs:

- Write amplification under rewrite-heavy workloads.
- Fragmentation risk for random-update patterns.

### 5) tmpfs
tmpfs is memory-backed filesystem space:

- Uses RAM pages and can spill to swap.
- Not persistent across reboot.
- Common paths: `/dev/shm`, `/run`, often `/tmp` depending on distro policy.

Sizing:

- Often defaults to about 50% of RAM, configurable at mount time.

### 6) procfs (`/proc`)
procfs is kernel-generated virtual data, not a disk-backed "real" filesystem.

High-signal entries:

- `/proc/<pid>/maps`, `status`, `stat`, `fd/`, `cmdline`, `environ`, `syscall`, `smaps`, `oom_score`
- `/proc/sys/*` for runtime kernel parameter tuning (`sysctl`)
- System-wide views: `/proc/meminfo`, `/proc/vmstat`, `/proc/schedstat`, `/proc/net/*`

### 7) sysfs (`/sys`)
sysfs exports kernel object model state:

- Devices, drivers, buses, power, topology.
- cgroup v2 hierarchy at `/sys/fs/cgroup`.
- Block tuning/state under `/sys/block/<dev>/...` (queue parameters, scheduler exposure).
- THP controls under `/sys/kernel/mm/transparent_hugepage`.

### 8) Inodes, hard links, symlinks, and deletion semantics
Inode identity:

- Inode number is unique within a filesystem.

Hard link:

- Additional dentry pointing to same inode.
- Inode link count tracks number of directory references.

Symlink:

- Special inode (`IFLNK`) containing/pointing to target pathname.

Deletion semantics:

- `unlink` removes directory entry and decrements link count.
- Storage is reclaimed only when link count reaches zero and no open file references remain.

### 9) File locking
Advisory locks:

- `flock(2)`: lock tied to open file description semantics.
- POSIX record locks via `fcntl(2)`: historically per-process/inode-style behavior.

OFD locks:

- Open-file-description locks via `fcntl` commands (`F_OFD_*`) avoid some thread/process semantic pitfalls.

Mandatory locks:

- Legacy/deprecated behavior; avoid in new systems.

Distributed lock context:

- NFS lock management commonly involves `lockd` and related RPC lock services.
- Some clustered/distributed stacks also deploy userspace `flockd`-style lock coordinators; verify lock ownership path when diagnosing cross-node contention.

### 10) Disk format and block devices
Partitioning:

- GPT is modern default; MBR is legacy-limited.

Filesystem creation:

- `mke2fs`/`mkfs.ext4` options influence block size, inode density ratio, journal size.

Mount options (high impact examples):

- `noatime`, `relatime`
- `data=ordered` (ext4 mode)
- `barrier=0` (dangerous: can weaken ordering/durability guarantees)

Loop devices:

- `losetup` enables image-as-block-device workflows for testing/build pipelines.

### 11) Observability foundations
Core tools:

- `df -h`, `df -i`
- `du -sh`
- `stat`
- `debugfs` (ext4 deep inspection)
- `xfs_info`, `xfs_db`
- `/proc/slabinfo` for dentry/inode cache footprint

## Operational Relevance
- Metadata/cache behavior often dominates IO latency in control planes and small-file workloads.
- Filesystem choice (ext4 vs XFS vs CoW FS) directly impacts write amplification, recovery behavior, and scaling limits.
- Link and open-file semantics are frequent causes of "disk full but deleted file" incidents.
- Locking semantics differences cause subtle cross-process bugs and cluster-file-service contention.

## Debugging / Failure Scenarios
### 1) Disk space not reclaimed after file deletion
```bash
lsof +L1
ls -li /proc/<pid>/fd
```
Likely cause:

- File unlinked but still referenced by open FD.

### 2) "No space left" with free GiB visible
```bash
df -h
df -i
```
Likely cause:

- Inode exhaustion rather than block exhaustion.

### 3) Slow pathname-heavy workload
```bash
perf stat -e dcache.references,dcache.misses -a -- sleep 10
cat /proc/slabinfo | rg 'dentry|inode'
```
Likely causes:

- Dcache churn, poor directory structure locality, or namespace/path explosion.

### 4) ext4 crash-recovery uncertainty
```bash
tune2fs -l /dev/<dev> | rg 'Filesystem features|Default mount options|Journal'
dmesg -T | rg -i 'ext4|jbd2|recover'
```
Likely cause:

- Journal replay and mount-mode interactions misunderstood.

### 5) XFS metadata/space anomaly
```bash
xfs_info /mountpoint
xfs_db -r /dev/<dev>
```
Likely causes:

- Allocation-group/free-space topology or metadata consistency requiring targeted repair workflow.

## Observability
Core commands:

```bash
df -h
df -i
du -sh /path/*
stat /path/file
cat /proc/slabinfo | rg 'dentry|inode'
```

Filesystem-specific:

```bash
# ext4
sudo debugfs -R 'stat <inode>' /dev/<dev>
sudo e4defrag -c /mountpoint

# XFS
xfs_info /mountpoint
xfs_db -r /dev/<dev>
```

System interfaces:

```bash
cat /proc/mounts
cat /proc/sys/fs/*
ls /sys/block/<dev>/queue
```

## References
- Kernel docs: VFS: https://docs.kernel.org/filesystems/vfs.html
- Kernel docs: ext4 index: https://docs.kernel.org/filesystems/ext4/index.html
- Kernel docs: ext4 journal internals: https://docs.kernel.org/filesystems/ext4/journal.html
- Kernel docs: XFS index: https://docs.kernel.org/filesystems/xfs/index.html
- Kernel docs: tmpfs: https://docs.kernel.org/filesystems/tmpfs.html
- Kernel docs: procfs: https://docs.kernel.org/filesystems/proc.html
- Kernel docs: sysfs: https://docs.kernel.org/filesystems/sysfs.html
- ext4 wiki (kernel.org): https://ext4.wiki.kernel.org/index.php/Ext4_Howto
- LWN: Pathname lookup in Linux: https://lwn.net/Articles/649115/
- LWN: Pathname lookup in Linux, part 2: https://lwn.net/Articles/710390/
- man pages: `stat(2)`, `open(2)`, `link(2)`, `unlink(2)`, `mount(2)`: https://man7.org/linux/man-pages/man2/stat.2.html, https://man7.org/linux/man-pages/man2/open.2.html, https://man7.org/linux/man-pages/man2/link.2.html, https://man7.org/linux/man-pages/man2/unlink.2.html, https://man7.org/linux/man-pages/man2/mount.2.html
- man pages/tools: `flock(2)`, `fcntl(2)`, `losetup(8)`, `mke2fs(8)`, `e4defrag(8)`, `xfs_info(8)`, `xfs_db(8)`, `xfs_repair(8)`: https://man7.org/linux/man-pages/man2/flock.2.html, https://man7.org/linux/man-pages/man2/fcntl.2.html, https://man7.org/linux/man-pages/man8/losetup.8.html, https://man7.org/linux/man-pages/man8/mke2fs.8.html, https://man7.org/linux/man-pages/man8/e4defrag.8.html, https://man7.org/linux/man-pages/man8/xfs_info.8.html, https://man7.org/linux/man-pages/man8/xfs_db.8.html, https://man7.org/linux/man-pages/man8/xfs_repair.8.html
- Linux Storage, Filesystem, Memory-Management, and BPF Summit program: https://events.linuxfoundation.org/lsfmm/program/
- Linux Foundation LSFMM highlights video: https://www.youtube.com/watch?v=BoBkzouFOUc
- Linux Foundation io_uring summit talk (storage I/O focused): https://www.youtube.com/watch?v=AaaH6skUEI8

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Filesystem Internals on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Filesystem Internals is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Filesystem Internals is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
