---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/foundations.md
---

# Storage Hardware

## Key Questions
Questions this page equips you to answer:

1. An NVMe SSD shows moderate `%util` but p99 write latency spikes every 30 seconds. Is this controller GC, host queueing, or fabric congestion?
2. Why does increasing over-provisioning reduce write amplification, and how does that change endurance and fleet replacement planning?
3. A benchmark reports excellent fresh-drive numbers but poor steady-state throughput. Which NAND/FTL mechanisms explain the gap?
4. When does NVMe-oF improve total cluster efficiency over local NVMe, even after adding network latency?
5. How do NVMe SQ/CQ queue pairs map to CPU cores, and what bottlenecks appear when that mapping is wrong?
6. Why can two SSDs with similar peak bandwidth have very different tail-latency behavior under sustained random writes?
7. When should you choose ZNS over conventional block SSDs for AI/HPC checkpoint and log-structured workloads?
8. For checkpoint storage, when is RAID 10 preferable to RAID 6, and when does distributed erasure coding win?
9. Which SMART/NVMe log fields are the earliest indicators of impending media or controller failure?
10. How do you distinguish NAND endurance exhaustion from firmware, thermal, or host-path bottlenecks?

## Mental Model
Flash storage is a translation system, not a direct-address medium.

1. Host issues logical block I/O.
2. Controller firmware (FTL) maps logical writes onto physical NAND pages/blocks.
3. Garbage collection and wear leveling continuously relocate data.

Performance and endurance are therefore state-dependent. The same drive can behave very differently based on fill level, write pattern, queue depth, temperature, and free-block availability.

## Control Flow / Architecture
Simplified NVMe write path:

1. Host writes command into Submission Queue (SQ) in memory.
2. Host rings NVMe doorbell register.
3. Controller DMA-fetches command and data.
4. FTL allocates free page(s), updates mapping, and stages write.
5. Controller posts completion to Completion Queue (CQ).
6. Background GC/wear leveling later compacts valid pages and erases blocks.

Simplified read path:

1. Host submits read command via SQ.
2. Controller resolves LBA via mapping table.
3. NAND page is read, optionally through controller DRAM/cache path.
4. Completion is posted to CQ.

NVMe-oF path adds fabric transit and remote target processing, but keeps the same SQ/CQ protocol semantics.

## Internal Mechanics
### 1) NAND flash fundamentals
NAND stores data as charge in floating-gate or charge-trap cells.

Cell density vs endurance tradeoff:

- SLC (1 bit/cell): fastest, highest endurance (around ~100,000 P/E cycles), highest cost/GB.
- MLC (2 bits/cell): middle ground.
- TLC (3 bits/cell): mainstream for enterprise/client SSDs (often ~1,000-3,000 P/E cycles class).
- QLC (4 bits/cell): highest density, lowest endurance (often ~300-1,000 P/E cycles class), best for read-heavy/cold tiers.

P/E cycle constraint:

- NAND can only be programmed after block erase.
- each erase degrades cell reliability.
- endurance is finite and workload-dependent.

### 2) Write amplification and wear leveling
Write amplification factor (WAF):

- `WAF = physical_bytes_written_to_flash / logical_bytes_written_by_host`
- ideal is 1.0, real systems are >1.0.

Why WAF rises:

- NAND erase is block-granular (often blocks containing roughly 256-512 pages), but host updates are often small/random.
- controller must copy still-valid pages from partially invalid blocks before erase (GC copy cost).
- metadata updates and internal housekeeping add additional writes.

Garbage collection (GC):

- consolidates valid pages into new blocks
- erases old blocks to replenish free pool
- can run in background (low impact) or foreground (latency spikes)

Over-provisioning (OP):

- reserving extra NAND capacity gives FTL more free blocks.
- lowers GC pressure and usually improves latency stability, endurance, and sustained write throughput.
- cost is lower user-visible capacity.

Wear leveling:

- dynamic: spreads new writes across less-used blocks.
- static: periodically relocates cold/static data to free up blocks and equalize wear.

### 3) NVMe protocol
NVMe is a PCIe-native protocol optimized for low-latency solid-state storage.

Core mechanics:

- host and controller communicate through memory-resident SQ/CQ ring buffers.
- host writes command entries into SQ and rings doorbell MMIO register.
- controller posts completion entries into CQ; host consumes completions.

Scalability model:

- supports up to 65,535 queue pairs and queue depths up to 64K commands.
- enables per-core queueing and minimizes lock contention compared to AHCI.

AHCI contrast:

- AHCI typically one queue, depth 32.
- NVMe queue model better matches SSD internal channel/die parallelism.

Namespaces:

- one controller can expose multiple namespaces.
- enables logical partitioning/isolation on one physical device.

### 4) NVMe latency characteristics
Typical random read latency classes (4K, enterprise):

- NVMe: ~80-150 us
- SATA SSD: ~100-200 us
- HDD: ~5-10 ms

Latency components:

1. Host/software + PCIe transit
2. Controller command processing
3. NAND media access

Write behavior:

- host-observed write latency is often lower than read latency because data can be staged in controller DRAM/write buffer paths.
- durability-sensitive operations (flush/FUA paths) expose true persistence costs.

Write cliff:

- during sustained writes, free-block pool shrinks.
- foreground GC increases tail latency sharply.

Steady-state principle:

- fresh/empty drive benchmarks overstate sustained behavior.
- capacity planning must use preconditioned, full-drive, steady-state tests.

### 5) NVMe over Fabrics (NVMe-oF)
NVMe-oF transports NVMe command model over network fabrics:

- RDMA transports (RoCE/InfiniBand)
- Fibre Channel
- TCP

Goal:

- disaggregate storage from compute while retaining NVMe semantics.

Latency impact (typical class ranges):

- RDMA NVMe-oF: often ~10-20 us over local NVMe path.
- TCP NVMe-oF: often ~100-200 us additional latency.

Linux implementation:

- target: `nvmet`
- initiator: `nvme-fabrics`

Operational fit:

- useful for shared checkpoint/dataset pools and better SSD utilization across AI/HPC fleets.

### 6) ZNS (Zoned Namespace SSDs)
ZNS exposes media in zones with sequential-write rules.

Model:

- similar design intent to SMR-style sequential zone discipline, but for flash media
- host writes sequentially within a zone.
- zone reset reclaims space.
- host, not device firmware, controls append pattern.

Benefits:

- lower device-side GC overhead
- more predictable latency under sustained write pressure
- better endurance and potentially much higher usable capacity efficiency (often cited up to ~2x vs conventional SSD designs for suitable workloads)

Tradeoff:

- software stack must be zone-aware (allocator, LSM engine, filesystem, or object layer).
- examples include ZenFS/RocksDB integrations and zone-aware filesystems.

### 7) RAID and erasure coding concepts
Local RAID tradeoffs:

- RAID 0: striping only, no fault tolerance, max aggregate throughput.
- RAID 1: mirror, high read resiliency, 50% raw capacity efficiency.
- RAID 5/6: parity efficiency, but rebuild and write penalty can be severe on large arrays.
- RAID 10: mirror+stripe, high performance and faster rebuild isolation, higher capacity overhead.

Implementation choices:

- software RAID (`mdadm`): flexible, transparent, CPU cost on host.
- hardware RAID: offload/control-plane convenience, but controller as additional failure domain.
- distributed erasure coding (for example Ceph/HDFS/object stores): better storage efficiency than full replication, with compute/network overhead on encode/decode and recovery.

For AI/HPC checkpoint backends, erasure coding often wins at scale when throughput and recovery design are engineered for it.

### 8) Health telemetry model
High-signal telemetry categories:

- media wear: endurance remaining, data units written/read, percentage used
- integrity: media errors, uncorrectable error counts, end-to-end protection events
- thermal: current and peak temperature, throttle events
- reliability: unsafe shutdowns, controller resets, firmware error logs

Trend analysis matters more than one-time snapshots. Slow drift in wear or error counters is often the earliest warning.

## Operational Relevance
- AI training/checkpoint workloads are often bursty write-heavy streams; GC behavior and OP ratio can dominate tail latency.
- HPC and distributed data services care about predictable p99 much more than headline peak IOPS.
- Storage disaggregation (NVMe-oF) can improve fleet efficiency by reducing stranded SSD capacity, even with modest latency overhead.
- ZNS can materially reduce write amplification for append/log workloads, but requires application or filesystem changes.
- Durability architecture (RAID/EC/replication) is a first-order design variable for checkpoint RPO/RTO and cluster cost.

## Debugging / Failure Scenarios
### 1) p99 write latency spikes every fixed interval
1. Check drive write rate vs free space and OP ratio.
2. Correlate spikes with controller GC activity and temperature.
3. Validate benchmark is in steady-state, not fresh-state.
4. Inspect host queue depth and batching behavior to separate host vs device queueing.

### 2) Endurance burns down faster than expected
1. Calculate effective WAF from host writes vs NAND writes/SMART counters.
2. Identify small-random-write patterns and metadata churn.
3. Increase OP or redesign write path toward larger sequential appends.
4. Validate trim/discard behavior and stale-data cleanup in software stack.

### 3) NVMe-oF path slower than projected
1. Separate target media latency from network latency.
2. Validate transport choice (RDMA vs TCP), MTU, and congestion behavior.
3. Check initiator/target CPU affinity and queue mapping.
4. Confirm target backend is not GC-throttled or rebuild-constrained.

### 4) RAID array rebuild destroys workload latency
1. Quantify rebuild I/O contention and parity compute load.
2. Apply rebuild throttling and priority controls.
3. For write-sensitive tiers, consider RAID 10 or distributed EC with placement tuning.

### 5) Rising media errors without obvious throughput drop
1. Trend SMART/NVMe error counters by time, not single samples.
2. Correlate with thermal history and unsafe shutdown events.
3. Stage firmware checks and proactive replacement before uncorrectable faults.

## Observability
Core NVMe health and performance commands:

```bash
nvme list
nvme id-ctrl /dev/nvme0
nvme smart-log /dev/nvme0
nvme error-log /dev/nvme0
smartctl -a /dev/nvme0
iostat -xz 1 /dev/nvme0n1
cat /sys/block/nvme0n1/stat
```

Useful extensions:

```bash
nvme list-ns /dev/nvme0
nvme get-feature /dev/nvme0 -f 0x7   # number of queues
cat /sys/block/nvme0n1/queue/nr_requests
cat /sys/class/nvme/nvme0/state
```

Interpretation anchors:

- `iostat await` approximates end-to-end device service plus queue delay.
- `%util` can be misleading on fast SSDs; pair with p95/p99 latency and queue-depth context.
- `nvme smart-log` `percentage_used`, `data_units_written`, media error counters, and temperature trend are primary lifecycle signals.

## References
- NVMe specifications (NVM Express): https://nvmexpress.org/specifications/
- NVMe-oF specification page: https://nvmexpress.org/developers/nvme-of-specification/
- Zoned Namespace SSD introduction (zonedstorage.io): https://zonedstorage.io/docs/introduction/zns
- Linux NVMe documentation: https://docs.kernel.org/nvme/index.html
- `nvme-cli` documentation and source: https://github.com/linux-nvme/nvme-cli
- Zoned storage Linux ecosystem: https://zonedstorage.io/
- JEDEC endurance guidance: JESD218 (SSD endurance/workload) and JESD219 (endurance workloads)
- Percona storage performance resources: https://www.percona.com/blog/
- Brendan Gregg Linux performance and latency analysis: https://www.brendangregg.com/linuxperf.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Storage Hardware on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Storage Hardware is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Storage Hardware is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
