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

# Memory Architecture

## Key Questions
Questions this page equips you to answer:

1. A training job reaches only 60% of theoretical memory bandwidth. What mechanisms cause the gap and what do you measure first?
2. When does DDR5's higher transfer rate outweigh its often higher absolute access latency versus DDR4?
3. How do channels, ranks, and banks map to independent parallelism in the memory subsystem?
4. Why can a workload with modest CPU utilization still be memory-bound?
5. What is per-core memory bandwidth on a 128-core socket, and why does that cap bandwidth-bound inference scaling?
6. How do row-buffer misses (`precharge + activate + read`) inflate real latency beyond CAS latency alone?
7. When should you use NUMA interleaving, and when does it destroy locality and increase tail latency?
8. How do corrected ECC errors differ operationally from uncorrectable errors and MCE events?
9. Why do symmetric DIMM population rules matter for both throughput and predictable latency?
10. Why is HBM now a first-order cost and throughput limiter for large-model training and inference?

## Mental Model
Memory performance is controlled by four interacting constraints:

1. Access latency (time to first word)
2. Sustained bandwidth (bytes/s)
3. Parallelism (channels, banks, ranks, memory-level concurrency)
4. Reliability overheads (refresh, ECC, retry/recovery)

For infrastructure workloads, DRAM and HBM are not just capacity pools. They are throughput fabrics with strict timing and parallelism rules. Most "CPU bottlenecks" in modern systems are memory-system bottlenecks in disguise.

## Control Flow / Architecture
Simplified read path from core to DRAM:

1. Core issues load/store.
2. TLB resolves virtual->physical mapping (or triggers page walk).
3. Caches are probed (L1 -> L2 -> L3).
4. On LLC miss, integrated memory controller schedules DRAM command sequence.
5. Request is routed over a memory channel to DIMM/rank/bank.
6. DRAM serves either:
   - row-buffer hit (lower latency), or
   - row-buffer miss/conflict (`tRP + tRCD + CL` class delays).
7. Data returns to cache hierarchy and then to the core.

Bandwidth scales mostly with channel count and transfer rate. Latency is dominated by DRAM timing, row locality, queueing, and contention.

## Internal Mechanics
### 1) DRAM fundamentals
DRAM cell design:

- one transistor + one capacitor per bit.
- capacitor charge leaks; periodic refresh is required (nominal full-array window around ~64 ms at standard conditions).

Why DRAM is dense but slow:

- read requires detecting a very small analog charge delta with a sense amplifier.
- this analog sensing and restore sequence is slower than SRAM bitcell access.

SRAM comparison:

- SRAM uses roughly 6-transistor bitcells.
- SRAM is much faster but less dense and more expensive per bit.
- therefore SRAM is used for caches, DRAM for main memory capacity.

Operator anchor:
- the cache line on mainstream x86 server CPUs is `64 B`, which is why false sharing, streaming stride, and struct layout bugs often show up on 64-byte boundaries rather than at object boundaries developers expect.

Array structure:

- rows (wordlines)
- columns (bitlines)
- grouped into banks and larger bank-group structures.

### 2) DRAM organization: banks, ranks, channels
Bank:

- a 2D DRAM array with one active/open row at a time per bank.
- switching active row causes precharge/activate overhead.

Rank:

- a set of DRAM chips that together provide one data beat width (typically 64-bit data path, plus ECC bits in ECC DIMMs).

Channel:

- an independent bus between CPU memory controller and DIMM set.
- channels are the primary linear bandwidth scaling dimension.

Bandwidth example:

- `8 channels * 4800 MT/s * 8 bytes = 307.2 GB/s` theoretical peak for DDR5-4800.
- sustained real workloads often see around 70-80% (or sometimes less) due to refresh, protocol overhead, bank conflicts, and access pattern inefficiency.

### 3) DRAM timing parameters
Primary timing terms:

- CL (CAS Latency): column command to first data cycles.
- tRCD: activate-to-read/write delay.
- tRP: precharge (close row) delay before next activate.
- tRAS: minimum active-row time before precharge.

Latency translation example:

- DDR5-4800 data rate implies 2400 MHz command clock (`tCK ~= 0.4167 ns`).
- CL40 CAS component: `40 * 0.4167 ns ~= 16.7 ns`.
- Full random page-miss path includes additional timing (`tRCD`, potential `tRP`, queueing), giving practical main-memory access often in ~60-100 ns class.

Operational implication:

- lower absolute latency timings matter for latency-sensitive workloads (HFT, control-plane critical paths, real-time inference).

### 4) DDR generations: DDR4 vs DDR5
DDR4 (server-era range):

- roughly 1600-3200 MT/s transfer rates
- 64-bit channel data bus
- commonly described with 4-8 bank-group class organization per device generation/configuration, with lower peak transfer than DDR5 generations

DDR5:

- roughly 4800-6400 MT/s (and beyond in newer bins)
- DIMM split into two 32-bit sub-channels for improved command/burst efficiency
- higher peak bandwidth, but absolute access latency behavior depends on timing set and workload locality

ECC basics:

- ECC DIMMs include additional check bits (often conceptualized as one extra byte per 8 data bytes).
- correction is transparent to normal software path.

RDIMM vs LRDIMM:

- RDIMM: registered command/address path, mainstream server choice.
- LRDIMM: load-reduced buffering for higher capacity/rank support, often with small latency penalty.

Population rules:

- populate channels symmetrically by socket.
- mixed DIMM types/speeds/capacities can down-clock or reduce channel efficiency.

### 5) Memory bandwidth math
Peak formula:

- `peak_BW = channels * data_rate_MT/s * bus_width_bytes`

Example:

- 8-channel DDR5-4800:
  - `8 * 4.8e9 transfers/s * 8 bytes = 307.2 GB/s`

Effective bandwidth is lower:

- command overhead
- refresh cycles
- bank conflicts/row conflicts
- controller scheduling and read/write turnarounds

Rule-of-thumb efficiency:

- many streaming workloads land around ~70-80% of peak when tuned.

Per-core share example:

- 307 GB/s across 128 cores gives about `~2.4 GB/s/core` theoretical before overhead.
- effective per-core may be closer to ~1.7-2.0 GB/s/core under real contention.

Implication:

- as core count rises faster than channel count, bandwidth-bound workloads stop scaling.

Measurement anchors:

- STREAM benchmark
- `perf mem` and uncore PMU counters
- vendor telemetry/tooling
- `perf stat -e LLC-loads,LLC-load-misses,cache-misses <cmd>`
- `numastat -p <pid>` when you need to separate DRAM pressure from remote-placement mistakes

Heuristic:
- on cache-sensitive server workloads, LLC miss rates climbing into the low-double-digit percentages are often the point where DRAM latency and bandwidth, not core execution, become the real limiting resource.

### 6) HBM (High Bandwidth Memory)
HBM architecture:

- stacked DRAM dies connected with TSVs.
- very wide, short interfaces to compute package.

Representative bandwidth/capacity classes:

- HBM2e (A100 class): ~80 GB, around ~2 TB/s aggregate class bandwidth.
- HBM3 (H100 SXM class): ~80-96 GB, around ~3.35 TB/s class.
- HBM3e (H200/MI300X class): up to ~141 GB, around ~4.8 TB/s class.

Tradeoff:

- much higher bandwidth and often better energy/bit than GDDR/DDR paths.
- lower total capacity per package than large DDR pools and higher cost/packaging complexity.

Why this dominates AI economics:

- large-model training/inference is frequently memory-bandwidth limited.
- HBM bandwidth and capacity per accelerator are often first-order throughput and cost drivers.

### 7) ECC and reliability
SECDED:

- single-error correct, double-error detect per protected word.

Advanced schemes:

- Chipkill/advanced ECC spreads protection to survive wider fault patterns (including some full-device failures).

Error classes:

- soft errors: transient (radiation/noise).
- hard errors: persistent cell/device faults.

Kernel/error path:

- EDAC subsystem reports correctable and uncorrectable events.
- uncorrectable memory errors typically raise machine-check exceptions and can trigger panic/offline behavior depending on policy.

Monitoring sources:

- `/sys/devices/system/edac/`
- `rasdaemon`
- `mcelog` (legacy on some systems)
- BMC DIMM health/error counters

### 8) Memory interleaving
Interleaving spreads adjacent addresses across hardware domains:

- bank interleaving
- rank interleaving
- channel interleaving

Benefits:

- increases parallel service capacity
- reduces hotspot bank conflicts

Tradeoff:

- improves throughput but can complicate locality assumptions.

NUMA interleaving:

```bash
numactl --interleave=all ./workload
```

Interleaving policy is typically configured by BIOS/firmware and is largely transparent to the OS, but it strongly affects observed throughput and latency.

Useful when working set exceeds one node and remote access is unavoidable, but harmful for node-local workloads that benefit from strict locality.

### 9) Memory zones and kernel allocation (brief)
Linux splits physical memory into zones for allocation constraints:

- DMA zone
- Normal zone
- HighMem (legacy 32-bit systems)

Why it exists:

- some DMA-capable devices require low-addressable physical memory ranges.
- kernel allocator tracks these constraints to satisfy device and subsystem requirements.

For deeper kernel behavior see [linux/memory-management.md](../linux/memory-management.md).

## Operational Relevance
- AI/HPC: throughput is often bounded by memory bandwidth per device/socket, not raw core count.
- Quant/real-time services: latency sensitivity makes DRAM timing, row locality, and NUMA placement first-order design concerns.
- Fleet operations: DIMM population and BIOS memory settings can change effective bandwidth by double-digit percentages.
- Reliability engineering: ECC trends and EDAC telemetry are early-warning signals for host instability.

## Debugging / Failure Scenarios
### 1) Training job stalls at ~60% of expected memory throughput
1. Verify theoretical peak from channel count and configured MT/s.
2. Run STREAM-like microbenchmark to validate node baseline.
3. Inspect NUMA placement and interleave policy.
4. Check for mixed DIMM population/downclocking.
5. Compare achieved read/write mix and bank-conflict behavior via PMU tools.

### 2) Latency regression after memory upgrade
1. Confirm new CL/tRCD/tRP profile and BIOS training outcome.
2. Validate memory frequency and gear mode after boot.
3. Check row-locality and page-hit behavior in workload profile.
4. Re-test with fixed CPU governor and identical thread affinity.

### 3) Repeated corrected ECC spikes on one node
1. Inspect EDAC counters per memory controller/channel.
2. Cross-check BMC DIMM telemetry and slot mapping.
3. Track error slope over time; replace DIMM proactively on persistent growth.
4. Escalate immediately on uncorrectable errors or MCE events.

### 4) Bandwidth collapse after adding sockets/cores
1. Compute per-core bandwidth before/after scale.
2. Confirm workload still has sufficient arithmetic intensity.
3. Evaluate whether added cores only increase contention on fixed channel bandwidth.

### 5) Unexpected cross-node jitter in distributed jobs
1. Verify interleave and NUMA policy consistency across fleet.
2. Ensure channel symmetry and firmware memory settings match baseline.
3. Correlate jitter windows with refresh-heavy or thermal-throttle periods.

## Observability
High-signal memory architecture checks:

```bash
lscpu
numactl --hardware
dmidecode -t memory
cat /proc/meminfo
cat /proc/zoneinfo | rg -n 'Node|zone|managed|present'
cat /sys/devices/system/edac/mc/mc*/ce_count 2>/dev/null
cat /sys/devices/system/edac/mc/mc*/ue_count 2>/dev/null
perf mem record -a -- sleep 10
```

Bandwidth and reliability tooling:

1. STREAM for sustained bandwidth baseline.
2. PMU/perf for cache/TLB/page-walk context around memory stalls.
3. `rasdaemon`/EDAC/BMC for ECC and DIMM fault trends.
4. Vendor memory-controller telemetry for channel utilization and throttling behavior.

## References
- JEDEC DDR5 SDRAM specification: JESD79-5B (JEDEC standards portal: https://www.jedec.org/standards-documents)
- JEDEC DDR4 SDRAM specification: JESD79-4C (JEDEC standards portal: https://www.jedec.org/standards-documents)
- JEDEC HBM3 specification: JESD238A (JEDEC standards portal: https://www.jedec.org/standards-documents)
- DRAM organization and memory-system lectures: Onur Mutlu publications/teaching index: https://people.inf.ethz.ch/omutlu/
- CMU 18-447 (Intro to Computer Architecture) historical course material references (memory-system modules)
- STREAM benchmark documentation: https://www.cs.virginia.edu/stream/
- Linux EDAC documentation: https://docs.kernel.org/driver-api/edac.html
- Micron DRAM products and technical resources: https://www.micron.com/products/dram and https://www.micron.com/products/dram/ddr5-sdram

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Memory Architecture on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Memory Architecture is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Memory Architecture is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
