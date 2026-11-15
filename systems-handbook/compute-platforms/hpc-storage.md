---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
---

# HPC Storage

## Key Questions
1. A 200 GB checkpoint takes 8 minutes on a large GPU job. How do you determine whether the bottleneck is storage bandwidth, metadata, network, or checkpoint format?
2. When should training data live on shared parallel filesystem vs staged to local NVMe?
3. Why can a filesystem show free capacity yet fail training workloads due to metadata saturation?
4. How do Lustre stripe count and stripe size influence checkpoint throughput?
5. What workload profile justifies GPFS over Lustre?
6. How do you prevent synchronized checkpoint storms from collapsing shared storage performance?
7. When does GPUDirect Storage materially improve end-to-end job time instead of only microbenchmarks?
8. Which metrics prove that small-file dataset layout is the root cause of low GPU utilization?
9. How should object storage be integrated for durability without blocking training progress?
10. What failure mode do you expect from OST outage vs MDS outage, and what is the immediate operator action?

## Mental Model
HPC/AI storage has two dominant planes:

1. Throughput plane: sustained and burst bandwidth for dataset reads and checkpoints.
2. Metadata plane: file open/stat/create/lock operations at scale.

Training jobs fail when either plane saturates. High raw disk bandwidth does not help if metadata path is overloaded.

Design around burst behavior, not averages. Checkpoint traffic is bursty and synchronized; average write rate hides peak stress.

## Control Flow / Architecture
### Data path types
- Training read path:
  - Dataset shards -> shared filesystem/object cache/local NVMe -> data loader -> GPU pipeline.
- Checkpoint write path:
  - Rank-local state -> parallel write to shared storage (or local stage then async copy) -> optional archival to object storage.

### Parallel filesystem architecture patterns
- Lustre:
  - Metadata path via MDS/MDT.
  - Data path striped over OSS/OST targets.
- NFS and scale-out NAS:
  - Namespace served over file protocol endpoints.
  - Controller or cluster head mediates metadata and file access semantics.
- GPFS/Spectrum Scale:
  - Shared-disk architecture with NSD servers and coordinated metadata/data services.
- Modern all-flash disaggregated systems:
  - Transparent data placement and aggressive flash optimization, usually with NFS/S3-compatible interfaces.

### Storage tiering pattern
1. Hot working set near compute (local NVMe or fast shared tier).
2. Active checkpoint tier (high write throughput).
3. Durable archive tier (object storage, lower cost, higher latency).

## Internal Mechanics
### Workload requirements
- Training dataset access:
  - High aggregate read throughput from many ranks.
  - Mix of sequential and random reads depending on dataset format and shuffle strategy.
- Checkpointing:
  - Burst writes every 15-60 minutes, often 100-500 GB per job.
  - Requires predictable write completion to avoid long training stalls.
- Metadata intensity:
  - Millions of small files can overwhelm metadata services.

### Lustre essentials
Architecture components:

- MGS: management service.
- MDS/MDT: metadata services and targets.
- OSS/OST: object storage servers and targets for file data.

Striping behavior:

- Wide striping increases aggregate bandwidth for large files.
- Wrong striping can create hot targets or excess lock traffic.

Useful commands:

```bash
lfs getstripe <file_or_dir>
lfs setstripe -c <count> -S <size> <path>
lfs df -h
lfs quota -u <user> <mount>
lctl get_param obdfilter.*.stats
```

Operational guidance:

- Set directory-level defaults for checkpoint outputs.
- Use large shard files for training data to reduce metadata pressure.
- Avoid tiny-file workloads directly on Lustre when possible.

Failure modes:

- OST failure: partial data path impact depending on layout/redundancy.
- MDS failure: metadata operations stall cluster-wide.
- Fabric issues: clients appear slow/unreliable even if servers are healthy.

### NFS as an HPC or AI storage path
NFS is often underestimated because it looks simple compared with Lustre or GPFS. Operationally, it can still be the right answer for:

- model artifacts
- home and shared software trees
- metadata-light datasets
- moderate-scale inference and preprocessing clusters
- all-flash NAS backends that hide storage complexity behind NFS exports

The important internal distinction is that classic NFS is a file protocol with server-mediated semantics, not a parallel file system with explicit client striping across targets. That means:

- metadata and data paths are more coupled
- server CPU and network head behavior matter more
- namespace simplicity is often better
- extreme fan-out checkpointing is usually worse

NFSv3 versus NFSv4.x matters operationally:

- NFSv3 is simpler and more stateless
- NFSv4.x adds stronger coordinated semantics, delegations, and richer locking behavior
- pNFS can distribute data paths more effectively, but only where server and client stacks are aligned

Common operator failure modes:

- single export or controller hotspot
- mount option mismatch across node images
- stale file handles after backend events
- lock or delegation behavior surprising older tooling

### ONTAP and WAFL-style NAS internals
ONTAP deserves explicit treatment because it is common in serious HPC-adjacent and AI-infra environments, especially where NFS is the dominant file interface.

Operationally important internal ideas:

- WAFL is write-anywhere, so overwrite behavior is really allocate-new-and-repoint metadata
- snapshots are cheap in the steady state because they preserve old block versions via metadata references
- consistency and efficiency depend heavily on how the write path lands in NVRAM/NVRAM-equivalent journaled protection before later disk layout work
- front-end NFS behavior is decoupled from back-end disk placement enough that latency incidents can be controller, network, or aggregate-layout problems rather than "the disks are slow"

Why ONTAP shows up differently from generic NFS servers:

- snapshot-heavy workflows are common and cheap enough to use operationally
- indirect traffic and LIF placement matter
- controller failover and takeover/giveback events can show up as storage stalls at the client layer
- background efficiency work such as compaction or tiering can change latency shape even when capacity looks fine

For AI and HPC operators, ONTAP is strongest when:

- namespace simplicity matters
- snapshotting and data management matter
- metadata load is significant but not at extreme tiny-file-parallel-filesystem scale

It is usually weaker than Lustre-class systems for synchronized wide checkpoint fan-out at very large scale.

### GPFS / Spectrum Scale essentials
- Shared disk model with NSD abstractions.
- Stronger consistency behavior and robust metadata handling for many workloads.
- Useful operations:

```bash
mmdf <fs>
mmlsfileset <fs>
mmrepquota <fs>
mmperfmon config show
```

Common selection cases:

- Metadata-heavy workflows.
- Existing IBM storage ecosystem integration.
- Environments valuing consistency semantics over peak sequential throughput tuning flexibility.

### Modern all-flash parallel storage
Systems like VAST-style architectures emphasize:

- High random read IOPS.
- Lower latency for mixed file size patterns.
- Operational simplification vs manual stripe tuning.

Tradeoff is usually platform cost and ecosystem coupling.

### Local NVMe internals and why they matter
Local NVMe is not just "fast SSD." Its behavior comes from a queue-based command model designed for deep parallelism:

- one admin queue pair for controller management
- multiple I/O submission and completion queue pairs for data path work
- doorbell writes that notify the device of new work
- host-side interrupt and completion behavior that can become CPU-locality sensitive

Operational implications:

- queue depth and submission parallelism change achieved throughput materially
- interrupt placement and NUMA locality matter
- PCIe path quality matters as much as media speed
- the difference between one busy queue and many balanced queues is visible in checkpoint and cache-stage behavior

For cluster operators, local NVMe is usually used as:

- dataset cache
- scratch
- checkpoint stage buffer
- spill space for sort, shuffle, or preprocessing

The real failure modes are not only media failure. They include:

- one namespace or filesystem being overdriven by too few threads
- thermal throttling on dense nodes
- PCIe path issues reducing link width or speed
- uneven per-node cache warmness causing straggler behavior across a job

### Checkpoint strategy mechanics
Checkpoint cost model:

- `checkpoint_time ~= checkpoint_size / effective_write_bandwidth`
- Effective bandwidth depends on data layout, network contention, and metadata overhead.

Strategies:

- Full checkpoints:
  - Simple and reliable.
  - Highest burst I/O pressure.
- Incremental/delta checkpoints:
  - Lower bandwidth but added complexity and restore coupling.
- Distributed sharded checkpoints:
  - Each rank writes shard in parallel.
  - Better scalability if filesystem and metadata path can sustain file counts.

Durability pattern:

- Write fast to shared HPC tier.
- Async copy to object storage for disaster resilience.

### GPUDirect Storage and data path offload
GDS can reduce copy overhead by avoiding some CPU/DRAM staging, but only helps end-to-end if storage backend, driver, and job access pattern are aligned.

### Local NVMe vs shared storage
- Local NVMe:
  - Best per-node latency/bandwidth.
  - Not inherently resilient or globally visible.
- Shared parallel FS:
  - Shared namespace and durability options.
  - Contention and metadata scaling become central concerns.

Common hybrid pattern:

1. Stage dataset shards from shared tier to local NVMe at job start.
2. Train from local cache.
3. Checkpoint to shared tier, then archive asynchronously.

### Choosing between storage types
High-signal operator heuristics:

- NFS or ONTAP:
  - good for shared namespace, software trees, artifacts, moderate-scale file serving, snapshot-heavy workflows
- Lustre:
  - good for wide striped bandwidth and classic large-scale checkpoint or sequential throughput patterns
- GPFS / Spectrum Scale:
  - good for mixed metadata and throughput environments with strong shared-disk semantics
- Local NVMe:
  - best for node-local staging, cache, scratch, and latency-sensitive temporary data

If a workload mixes many tiny-file opens with synchronized multi-node checkpoint bursts, no single storage tier will look good without layout and staging changes.

## Operational Relevance
- Storage behavior directly controls delivered GPU efficiency.
- Poor storage design creates "false compute bottlenecks" where expensive GPUs idle for data or checkpoint completion.
- Most impactful changes are often format/layout changes, not hardware replacement:
  - Convert tiny files to shard containers (for example WebDataset/LMDB-like approaches).
  - Stagger checkpoint windows.
  - Tune stripe policy for checkpoint directories.

Practical diagnosis commands:

```bash
iostat -x 1
pidstat -d 1
lfs df -h
lctl get_param llite.*.stats
nfsstat -m
nfsiostat 1
nvme list
nvme smart-log /dev/nvme0
```

## Debugging / Failure Scenarios
### Scenario: checkpoint phase too long
1. Measure achieved write throughput during checkpoint window.
2. Compare against theoretical path capacity (node NIC + storage target aggregate).
3. Inspect metadata ops latency and create/open rates.
4. Validate stripe policy on checkpoint directory.
5. Check synchronized checkpoint storms from multiple jobs.

Mitigations:

- Increase parallelism of sharded checkpoint writes.
- Tune stripe settings and file layout.
- Stagger checkpoint times across queues.
- Stage locally then async flush if workflow permits.

### Scenario: job fails during async checkpoint offload
When a job writes checkpoint to local NVMe then flushes asynchronously to shared storage, a failure during the flush phase leaves committed state ambiguous:

- The local checkpoint exists but may be inaccessible (node dead, ephemeral storage gone).
- The shared-tier checkpoint is either absent or partially written (torn write).
- A subsequent restart that reads from shared tier may find no checkpoint or a corrupt one, resetting progress further than expected.

Mitigations:
- Write checkpoint to shared tier directly, then optionally stage reads locally. Durability precedes performance.
- If async offload is required, use a two-phase write: write to shared tier under a temp name, sync, then rename atomically. A job failure before rename leaves the prior checkpoint intact.
- Track checkpoint generation in a sidecar metadata file (epoch, step, path). Restart logic reads the metadata file first and validates the checkpoint is complete before restoring.
- Alert on flush queue depth and backpressure; large backlogs at job termination signal high loss-window exposure.

### Scenario: GPUs underutilized during training read
Potential causes:

- Small-file metadata bottleneck.
- Insufficient dataloader workers/prefetch.
- Network contention on storage path.

Actions:

- Profile dataloader wait time.
- Repackage dataset into larger sequential shards.
- Add per-node caching layer on NVMe.

### Scenario: filesystem appears healthy but jobs fail intermittently
Potential causes:

- Target imbalance/hotspots.
- Lock contention on shared files.
- Partial network issues between compute rack and storage tier.

Actions:

- Inspect per-target stats, not only global averages.
- Identify hotspot directories/files.
- Correlate with network error counters and switch telemetry.

### Scenario: ONTAP-backed NFS looks up but latency spikes cluster-wide
Potential causes:

- controller path failover or indirect traffic
- one logical interface or export path hotspotted
- backend tiering or aggregate pressure
- client mount options or slot-table behavior mismatched across nodes

Actions:

- compare client-side `nfsiostat` across healthy and unhealthy nodes
- inspect ONTAP-side NFS op and latency views
- verify data LIF placement and path symmetry

### Scenario: local NVMe cache is slower on one subset of nodes
Potential causes:

- PCIe link downgrade
- thermal throttling
- bad NUMA placement of I/O threads
- namespace or filesystem imbalance

Actions:

- inspect `nvme smart-log`
- confirm negotiated PCIe width and speed
- compare fio-style local baselines or live queue-depth behavior
- correlate node-local storage variance with training step skew

## Observability
### Throughput and latency
- Aggregate and per-target read/write bandwidth.
- Checkpoint duration percentiles per workload class.
- Client-side I/O wait and queue depth.

### Metadata health
- Open/create/stat rates.
- Metadata RPC latency percentiles.
- Lock contention metrics.

### Capacity and durability
- Per-target utilization and imbalance.
- Quota consumption trends.
- Async archive lag to object storage.
- NFS server or controller op mix and latency by export or SVM.
- NVMe SMART health and thermal state by node.

### Training impact indicators
- Data-loader wait time fraction.
- Step-time spikes aligned to checkpoint events.
- GPU idle ratio correlated with storage saturation.

## References
- Lustre documentation (Whamcloud): https://wiki.lustre.org/
- Lustre Operations Manual and performance tuning guides.
- IBM Spectrum Scale documentation: https://www.ibm.com/docs/en/storage-scale
- NetApp ONTAP NFS administration: https://docs.netapp.com/us-en/ontap/nfs-admin/
- Linux kernel NFS admin guide: https://www.kernel.org/doc/html/latest/admin-guide/nfs/index.html
- NVMe base specification: https://www.nvmexpress.org/wp-content/uploads/NVM-Express-Base-Specification-2.0c-2022.10.04-Ratified.pdf
- Linux NVMe documentation index: https://docs.kernel.org/nvme/index.html
- NVIDIA GPUDirect Storage documentation: https://docs.nvidia.com/gpudirect-storage/
- PyTorch Distributed Checkpoint documentation.
- WebDataset documentation: https://github.com/webdataset/webdataset
- LMDB documentation.
- Surveys on deep learning storage and I/O bottlenecks.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Hpc Storage on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Hpc Storage is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Hpc Storage is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
