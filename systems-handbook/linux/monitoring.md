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

# Linux Monitoring

## Key Questions
Questions this page equips you to answer:

1. How do you determine if a host is CPU-bound, memory-bound, disk-bound, or network-bound using only steady-state telemetry?
2. What does `MemAvailable` mean operationally, and why is it usually more useful than `MemFree`?
3. Why can disk `%util` look low while latency is still bad on SSD/NVMe systems?
4. How do you combine USE (infrastructure) and RED (service) to avoid false root-cause conclusions?
5. Which metrics distinguish high utilization from true saturation?
6. How do you detect cgroup CPU throttling versus genuine CPU shortage?
7. Why are PSI metrics often better early-warning signals than utilization alone?
8. How do you detect FD/socket exhaustion before it causes outages?
9. What baseline and percentile strategy should you use before setting alerts?
10. Which node-level metrics should always be present for AI/HPC/quant cluster health dashboards?

## Mental Model
This page is about steady-state visibility, not incident response.

- Use USE for infrastructure resources.
- Use RED for service endpoints.
- Monitor both simultaneously, because service symptoms can be caused by host saturation and host metrics can be healthy while service-level latency is degraded.

For monitoring design, every metric should answer one of three questions:

1. Is the resource busy? (utilization)
2. Is work queued waiting? (saturation)
3. Are requests failing/corrupting? (errors)

## Control Flow / Architecture
Monitoring pipeline for production systems:

1. Inventory resources per host and per cgroup/workload.
2. Instrument USE metrics per resource class (CPU, memory, disk, network, PCIe, FDs).
3. Instrument RED metrics per service endpoint.
4. Establish known-good baselines (time-of-day and workload-phase aware).
5. Alert first on saturation/error, then on utilization drift.
6. Track percentiles and distributions (p50/p99/p999), not only averages.

Interpretation order:

1. Service RED breach detected.
2. Check host/cgroup USE for saturation or errors.
3. If USE is clean, inspect application-level bottlenecks; if USE is bad, prioritize constrained resource.

## Internal Mechanics
### 1) USE Method (formal definition)
USE = Utilization, Saturation, Errors for every resource.

Definitions:

- Utilization: percent busy or percent capacity used.
- Saturation: queued work because resource is already busy.
- Errors: failed operations or corrected/uncorrected fault events.

Resources to include by default:

- CPUs
- memory
- disk I/O
- network interfaces
- bus/interconnect (for example PCIe)
- file descriptors/sockets

Applied examples:

| Resource | Utilization | Saturation | Errors |
|---|---|---|---|
| CPU | `%usr + %sys + %irq + %softirq` | run queue length (`vmstat r`, `nr_running`) | machine-check/ECC, scheduler anomalies |
| Memory | used ratio, anon/file pressure | swap in/out, reclaim stalls, PSI memory | OOM kills, allocation failures |
| Disk | device busy time, throughput | `await`, queue depth, writeback pressure | I/O errors, timeouts, media failures |
| Network | link throughput, packets/s | softnet backlog, socket queues | drops, CRC/frame errors, retransmits |
| PCIe | lane bandwidth usage, link width/speed occupancy | queueing in device/driver path | AER errors, corrected/uncorrected PCIe faults |
| FDs | open FDs vs limits | near-limit growth, socket state buildup | `EMFILE`/`ENFILE`, accept/open failures |

Practical triage rule:

- Workflow: list all resources, measure all three (U/S/E), triage highest-utilization resource first, then confirm with saturation and error evidence.
- High utilization without saturation or errors may still be healthy.

PCIe/bus observability examples (platform-dependent):

```bash
lspci -vv
dmesg | rg -i 'pcie|aer|ecc'
# GPU platforms (example)
nvidia-smi --query-gpu=timestamp,name,pcie.link.gen.current,pcie.link.width.current,ecc.errors.uncorrected.total --format=csv
```

### 2) RED Method (service-level complement)
RED = Rate, Errors, Duration.

- Rate: requests/operations per second.
- Errors: failed requests by class.
- Duration: latency distribution (p50/p95/p99/p999).

Use RED for APIs/jobs; use USE for host/cgroup resources. Treat them as complementary lenses.

### 3) CPU monitoring
Core metrics:

- `%usr`, `%sys`, `%iowait`, `%steal` (VM), `%irq`, `%softirq`, `%idle`

Core commands:

```bash
vmstat 1
mpstat -P ALL 1
pidstat 1
top
```

Run queue and load:

- `vmstat` `r` column: runnable tasks right now.
- `/proc/loadavg`: 1/5/15 minute load averages.
- per-CPU runnable trends from scheduler stats (`nr_running` via scheduler interfaces/tracing).

Important interpretation:

- `%iowait` is CPU idle while tasks wait on I/O, not direct proof CPU is overloaded.
- `%steal` means hypervisor took CPU time from guest; common in noisy shared virtualized environments.

Raw source:

- `/proc/stat` exposes cumulative CPU times in jiffies (`USER_HZ` typically 100).

### 4) Memory monitoring
Key `/proc/meminfo` fields:

- `MemTotal`: total RAM
- `MemFree`: truly unused pages
- `MemAvailable`: estimated memory available without swapping
- `Cached`: page cache
- `Buffers`: block-device metadata buffers
- `Dirty`: pages waiting for writeback
- `Writeback`: pages currently being written
- `SReclaimable`: reclaimable slab (for example dentries/inodes)
- `AnonHugePages`: THP usage

Swap usage:

- `SwapUsed` is derived (`SwapTotal - SwapFree`). Active non-trivial swap in low-latency workloads is usually a warning sign.

Commands:

```bash
free -h
vmstat 1
cat /proc/meminfo
```

Interpretation notes:

- Use `free -h` `available`, not `free`, for practical headroom.
- `vmstat` `si/so` indicates swap in/out pressure.
- `vmstat` `bi/bo` gives block input/output activity context.

PSI (Pressure Stall Information):

- `/proc/pressure/memory`
- `/proc/pressure/cpu`
- `/proc/pressure/io`

Semantics:

- `some`: at least one task stalled.
- `full`: all non-idle tasks stalled.
- `avg10/avg60/avg300`: moving average stall percentages.

### 5) Disk monitoring
Primary command:

```bash
iostat -xz 1
```

Key fields:

- `r/s`, `w/s`, `rkB/s`, `wkB/s`
- `await`, `r_await`, `w_await`
- `%util`

Interpretation:

- `%util` is busy time, not queue depth.
- On SSD/NVMe, saturation can occur before `%util` reaches 100%; latency (`await`) and queueing behavior are stronger signals.

Additional sources:

- `/proc/diskstats`: raw counters for reads/writes/service and queue time.
- `df -h`: capacity exhaustion.
- `df -i`: inode exhaustion (can cause `ENOSPC` even with free bytes).
- `Dirty` + `Writeback` from `/proc/meminfo`: sustained elevation suggests writeback pressure and possible stall risk.

### 6) Network monitoring
Core commands:

```bash
ip -s link
cat /proc/net/softnet_stat
ethtool -S eth0
ss -s
cat /proc/net/dev
```

Signals:

- `ip -s link`: interface bytes/packets/errors/drops.
- `softnet_stat`: per-CPU softirq processing, drops, `time_squeeze` (budget exhaustion).
- `ethtool -S`: driver/hardware counters (`tx_timeout`, `rx_missed_errors`, etc.).
- `ss -s`: socket state summary (including TCP state pressure).
- `iftop`, `nethogs`: bandwidth views (host-level and per-process perspectives).

### 7) File descriptor and socket monitoring
FD pressure appears as availability failures long before CPU saturates.

Key sources:

```bash
cat /proc/sys/fs/file-nr
cat /proc/<pid>/limits
ss -s
lsof -u <user> | wc -l
```

What to watch:

- system-wide open files vs max (`file-nr`).
- per-process `Max open files` (`RLIMIT_NOFILE`).
- socket state growth (`TIME_WAIT`, `CLOSE_WAIT`, `ESTAB` trends).

### 8) Kernel memory and reclaim metrics via `/proc/vmstat`
High-signal fields:

- `pgfault`, `pgmajfault`: minor/major page faults
- `pswpin`, `pswpout`: swap traffic
- `pgsteal_kswapd`, `pgscan_kswapd`: background reclaim pressure
- `nr_dirty`, `nr_writeback`: dirty/writeback page counts
- `allocstall`: direct reclaim stalls (latency risk)
- `oom_kill`: OOM kill events

Interpret deltas over time, not absolute counters.

### 9) cgroup-level monitoring
Host averages hide tenant-level contention; always monitor by cgroup for clustered workloads.

CPU:

```bash
cat /sys/fs/cgroup/<group>/cpu.stat
```

Key fields:

- `usage_usec`
- `throttled_usec`
- `nr_throttled`

Memory:

```bash
cat /sys/fs/cgroup/<group>/memory.current
cat /sys/fs/cgroup/<group>/memory.events
```

Look for `oom` and `oom_kill` increments.

I/O:

```bash
cat /sys/fs/cgroup/<group>/io.stat
```

Key fields include `rbytes`, `wbytes`, `rios`, `wios`.

Per-cgroup PSI:

```bash
cat /sys/fs/cgroup/<group>/cpu.pressure
cat /sys/fs/cgroup/<group>/memory.pressure
cat /sys/fs/cgroup/<group>/io.pressure
```

### 10) Baselines and anomaly detection
Baseline discipline:

1. Record metrics during known-good windows (including batch peaks, checkpoint phases, model load/unload cycles).
2. Separate baseline by role (inference nodes, training nodes, storage gateways, control planes).
3. Alert on sustained deviation from baseline, not single-point spikes.

Use percentiles:

- Track p50/p95/p99/p999 for latency and queueing.

Useful saturation-oriented alert thresholds (starting points):

- run queue `r > 2 * nCPU` sustained
- swap usage > 0 for latency-sensitive workloads
- disk `await` > ~10 ms (HDD) or > ~1 ms (NVMe), sustained and workload-adjusted
- rising PSI `some/full` even when utilization looks moderate

### 11) Essential monitoring tools reference
```bash
vmstat 1           # CPU, memory, swap, I/O summary
iostat -xz 1       # disk I/O detail
mpstat -P ALL 1    # per-CPU breakdown
pidstat 1          # per-process CPU/memory/I/O
sar -n DEV 1       # network interface stats (sysstat)
sar -B 1           # paging stats
dstat              # combined dashboard
nmon               # interactive resource monitor
atop               # system + process resource accounting
```

## Operational Relevance
- AI and GPU clusters: per-cgroup CPU throttling, memory pressure, and PCIe/network contention directly affect throughput and tail latency.
- HPC and quant workloads: tiny queueing increases can violate SLOs even at moderate average utilization.
- Distributed systems: steady-state saturation in one dependency tier appears as latency in another tier; USE + RED correlation prevents misattribution.
- Capacity planning: baseline + percentile tracking gives safer headroom targets than average utilization.

## Debugging / Failure Scenarios
This page is steady-state focused; use [debugging.md](../linux/debugging.md) for incident forensics.

Monitoring-driven scenarios:

1. Rising RED latency with stable rate:
   - Check cgroup CPU throttling and PSI before scaling.
2. CPU utilization high but latency stable:
   - If run queue and PSI are low, system may be healthy at high load.
3. Memory "free" near zero:
   - If `MemAvailable` is healthy and swap is quiet, no immediate memory incident.
4. Disk `%util` moderate but p99 latency rising:
   - Prioritize `await`/queueing and writeback pressure over `%util`.
5. Network throughput stable but request errors rising:
   - Inspect error/drops counters (`ip -s link`, `ethtool -S`, `softnet_stat`).

## Observability
Recommended dashboard composition:

1. Host USE panels: CPU, memory, disk, network, FD, PCIe.
2. Cgroup USE panels: `cpu.stat`, `memory.current/events`, `io.stat`, cgroup PSI.
3. Service RED panels: rate, error, duration percentiles.
4. Cross-layer overlays: RED latency against host/cgroup saturation metrics.
5. Error panels: NIC/disk/kernel/OOM counters and trend derivatives.

Minimal always-on export set:

```bash
cat /proc/stat
cat /proc/loadavg
cat /proc/meminfo
cat /proc/vmstat
cat /proc/diskstats
cat /proc/net/dev
cat /proc/net/softnet_stat
cat /proc/sys/fs/file-nr
```

For AI/HPC platforms, add hardware telemetry for PCIe/ECC/accelerator counters via vendor tooling and node exporters.

## References
- Brendan Gregg USE Method: https://www.brendangregg.com/usemethod.html
- Brendan Gregg Linux Performance page and tools poster links: https://www.brendangregg.com/linuxperf.html and https://www.brendangregg.com/Perf/linux_observability_tools.png
- Kernel `/proc` documentation (`meminfo`, `vmstat`, etc.): https://docs.kernel.org/filesystems/proc.html
- Kernel PSI documentation: https://docs.kernel.org/accounting/psi.html
- Facebook Engineering on production memory pressure and oomd (PSI context): https://engineering.fb.com/2018/07/19/production-engineering/oomd/
- `vmstat(8)` man page: https://man7.org/linux/man-pages/man8/vmstat.8.html
- `iostat(1)` man page: https://man7.org/linux/man-pages/man1/iostat.1.html
- `mpstat(1)` man page: https://man7.org/linux/man-pages/man1/mpstat.1.html
- `sar(1)` man page: https://man7.org/linux/man-pages/man1/sar.1.html
- `pidstat(1)` man page: https://man7.org/linux/man-pages/man1/pidstat.1.html
- Netflix Tech Blog performance posts: https://netflixtechblog.com/tagged/performance

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux Monitoring on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux Monitoring is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux Monitoring is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
