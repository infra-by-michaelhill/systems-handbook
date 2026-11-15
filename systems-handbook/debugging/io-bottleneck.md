---
type: playbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - linux/foundations.md
  - observability/foundations.md
---

# Io Bottleneck

## Scenario
Elevated `iowait`, increased request latency correlated with disk operations, and degraded storage throughput/latency (`iostat` high `await`, high `%util`, or NVMe health anomalies).

## Fast Triage
- First 5 minutes:
  - Confirm whether bottleneck is actually storage I/O.
  - Identify affected device(s) and workload process(es).
- First 15 minutes:
  - Determine I/O pattern (random/sequential, read/write, buffered/direct).
  - Check writeback/page-cache pressure and fsync hotspots.
- First hour:
  - Confirm root cause class (device saturation, fsync path, cache storm, filesystem/journal, hardware health).
  - Apply mitigation and protect data durability.

## Decision Tree
1. True block device saturation.
2. Writeback/page-cache storm misattributed as app slowness.
3. Fsync/journal overhead in hot path.
4. NVMe media/controller degradation or thermal throttling.
5. Application I/O pattern regression (small random sync writes).
6. Filesystem or scheduler misconfiguration.

## High-Signal Commands
1. Verify iowait context.

```bash
vmstat 1 5
```

High `wa` alone is not proof. Continue with device-level metrics.

2. Identify device pressure.

```bash
iostat -xz 1 10
```

Interpretation:
- High `await` + sustained queue depth (`aqu-sz`) indicates latency pressure.
- `%util` near 100% suggests saturation for some devices; for NVMe multi-queue, trust latency and queue depth more than `%util`.
- Healthy local NVMe often sits around `~100us` average latency with p99 still below the low-millisecond range; if `await` is above `~2ms` on NVMe, treat that as abnormal until proven otherwise.

3. Identify top I/O processes.

```bash
iotop -oPa
pidstat -d 1 5
```

If one process dominates I/O, scope to that service first.

4. Determine read/write and block-size characteristics.

```bash
iostat -xk 1 5
```

Compare `r/s`, `w/s`, `rkB/s`, `wkB/s`, `r_await`, `w_await`.
If write latency dominates, inspect fsync/journal path.

5. Check page cache and writeback pressure.

```bash
free -h
grep -E 'Dirty|Writeback|Cached' /proc/meminfo
```

If Dirty/Writeback high and growing, writeback storm likely impacting latency.

6. Inspect syscall-level I/O behavior for suspect process.

```bash
strace -tt -T -p <pid> -e trace=read,write,pread64,pwrite64,fsync -f
```

If frequent `fsync()` calls with high latency, app durability policy is hotspot.

7. Inspect open files and hot paths.

```bash
lsof -p <pid> | head -n 50
```

If logging/temp files dominate writes, investigate log volume/rotation path.

8. NVMe health and media checks.

```bash
nvme smart-log /dev/nvme0
```

If media errors, critical warnings, temperature or throttling indicators appear, hardware path is suspect.

9. Check filesystem and scheduler settings.

```bash
cat /sys/block/nvme0n1/queue/scheduler
mount | egrep ' xfs | ext4 '
```

Mismatch between workload and scheduler/fs mount options can amplify latency.

Periodic spike clue:
- Latency spikes on a fixed cadence such as `~5s`, `30s`, or `60s` often implicate journal commits, checkpoint flushes, or batched writeback rather than random device wear.

10. Optional deep block tracing (targeted window only).

```bash
blktrace -d /dev/nvme0n1 -w 10 -o - | blkparse -i - | head -n 200
```

Use when prior steps cannot distinguish app vs device queue behavior.

11. Compare against a known-good baseline only on drained or isolated nodes.

```bash
# BPF path, if available
biosnoop

# Never run a synthetic load test on a hot production volume
fio --name=randread-baseline --filename=/dev/nvme0n1 --rw=randread --bs=4k --iodepth=32 --runtime=30 --time_based
```

Use `biosnoop` to separate a few very slow requests from a uniformly slow device. Use `fio` only to compare a suspicious device against a known baseline when the node is already out of service.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Device queue saturation | High `await` and queue depth under sustained load | Throttle workload, scale devices, tune concurrency | Capacity planning with queue-depth SLO |
| Writeback storm | High Dirty/Writeback memory and latency spikes | Tune flush behavior, smooth write bursts | Write pattern and cache policy controls |
| Fsync in hot path | `strace` shows frequent slow `fsync` | Batch/async durability, WAL tuning | Durability design review and benchmarks |
| NVMe degradation | SMART warnings/errors, thermal throttling | Drain node/device, replace hardware | SMART alerting and lifecycle replacement |
| Small random sync writes | High IOPS, low throughput, poor latency | Redesign I/O batching/layout | Workload-aware storage design |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Latency remains above SLO >15 minutes and device health uncertain.
- Potential hardware degradation or data integrity risk.
- Storage issue impacts multiple services/tenants.

Escalate to:
- Storage/platform team for device and filesystem actions.
- Service owner for write-pattern and fsync policy changes.
- Hardware operations for NVMe replacement/escalation.

Bring:
- `iostat` time series.
- `iotop/pidstat` process attribution.
- `nvme smart-log` output.
- Filesystem/scheduler config and hypothesis status.

## Debrief
- Was iowait misinterpreted initially?
- Which metric gave earliest reliable detection (`await`, queue depth, writeback)?
- Did logging or checkpoint bursts contribute?
- Were fsync/durability settings appropriate for SLO?
- What capacity/model updates are required?

## References
- [linux/io-subsystem.md](../linux/io-subsystem.md)
- [linux/filesystem-internals.md](../linux/filesystem-internals.md)
- [hardware/storage-hardware.md](../hardware/storage-hardware.md)
- [compute-platforms/hpc-storage.md](../compute-platforms/hpc-storage.md)
