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

# Hardware Observability

## Key Questions
Questions this page equips you to answer:

1. An H100 node is being drained. Which signals tell you if the fault is GPU ECC, NVLink, PCIe, host DRAM, or motherboard power?
2. `turbostat` shows rising SMI count and latency jitter. What does that imply, and what do you inspect next?
3. How do you use PMU-derived IPC/CPI and cache/TLB miss rates to separate compute stalls from memory stalls?
4. When `perf` multiplexes counters, how much trust should you place in derived metrics, and when do you rerun with fewer events?
5. AER logs show recurrent correctable errors. Which patterns predict future hard failure versus benign noise?
6. How do you distinguish software memory corruption from real GPU HBM ECC degradation?
7. Why can node-level metrics look healthy while BMC SEL and MCE logs show imminent hardware failure?
8. How should scrape cadence and alert thresholds differ for slowly drifting hardware health vs bursty performance counters?
9. Which telemetry must be correlated to prove causation between throughput loss and thermal/power throttling?
10. How do you design a fleet pipeline that captures rare fatal events without drowning in low-value counter noise?

## Mental Model
Hardware observability has three planes:

1. Performance counters (PMU/GPU PMU): quantify utilization and microarchitectural bottlenecks.
2. Reliability/error telemetry (EDAC, MCE, AER, ECC/NVLink): detect component degradation and hard faults.
3. Platform telemetry (BMC/IPMI/Redfish): monitor board-level thermals, power, and event history independent of OS health.

Effective diagnosis requires cross-plane correlation. Single-source metrics are usually insufficient for root cause.

## Control Flow / Architecture
Typical observability flow:

1. Hardware events are counted or logged in silicon/firmware subsystems.
2. Kernel drivers expose data via sysfs, tracepoints, perf interfaces, or log channels.
3. Tools (`perf`, `turbostat`, `dcgmi`, `ipmitool`, `rasdaemon`) collect and normalize signals.
4. Exporters ship metrics/events into time-series storage and alerting systems.
5. Fleet automation correlates hardware anomalies with workload outcomes (latency, throughput, node eviction).

Critical distinction:

- counters describe rate and behavior over intervals.
- event logs describe discrete fault transitions with high forensic value.

## Internal Mechanics
### 1) Performance Monitoring Unit (PMU)
PMU is hardware counter logic in CPU cores/uncore blocks for microarchitectural events.

Common events:

- cycles, instructions retired
- cache references/misses (L1/L2/L3 classes)
- TLB misses
- branch instructions/mispredictions
- stall cycles/back-end/front-end pressure
- uncore memory-controller transactions for DRAM bandwidth estimation

Access paths:

- kernel interface: `perf_event_open(2)`
- tools: `perf stat`, `perf record`, Intel VTune, AMD uProf

Multiplexing caveat:

- hardware has finite counter slots.
- requesting more events than available causes time-multiplexing.
- derived metrics gain sampling error; use `perf stat` scaling percentages and repeat runs.

Derived metrics:

- `IPC = instructions / cycles`
  - `< 1.0` often indicates heavy stalls/latency limits.
  - `> 3` can be strong for modern OoO server cores on suitable code.
- `CPI = cycles / instructions = 1 / IPC`
- cache miss rate: `cache-misses / cache-references`
- memory bandwidth proxy:
  - e.g. `perf stat -e uncore_imc/cas_count_read/,uncore_imc/cas_count_write/`
  - convert CAS counts to bytes using memory controller semantics/platform docs, and cross-check with Intel MLC or AMD bandwidth tooling.

### 2) MSRs (Model-Specific Registers)
MSRs are privileged CPU registers for config/status/telemetry.

Access:

- ring 0 only
- `rdmsr`/`wrmsr` via `msr` kernel module
- device files: `/dev/cpu/N/msr` (per-core instances)

Important Intel examples:

- `IA32_PERF_STATUS (0x198)`: effective frequency/P-state info.
- `IA32_THERM_STATUS (0x19C)`: thermal margin and throttle flags.
- `MSR_PKG_ENERGY_STATUS (0x611)`: package energy counter (RAPL).
- `IA32_FIXED_CTR0/1/2`: fixed counters for instructions, core cycles, reference cycles.
- `MSR_SMI_COUNT (0x34)`: firmware SMI activity.

Tooling:

- `turbostat` aggregates multiple MSRs into operator-friendly tables.
- `rdmsr` for low-level validation and scripting.

### 3) Hardware error detection: EDAC and MCE
EDAC:

- Linux subsystem for memory-controller error reporting.
- exposes per-controller/channel correctable and uncorrectable counts.
- sysfs root: `/sys/devices/system/edac/mc/`

MCE:

- CPU machine-check architecture reports uncorrectable hardware faults.
- can be recoverable, containable, or fatal depending on source/severity.
- fatal classes frequently lead to kernel oops/panic handling.

Sources include:

- DRAM uncorrectable errors
- CPU cache/internal logic faults
- interconnect/PCIe-related hardware faults surfaced through machine check paths

Collection tools:

- `/dev/mcelog` interface (legacy path on older stacks)
- `rasdaemon` (modern preferred)
- `mcelog` (legacy environments)
- `ras-mc-ctl`
- vendor BMC health views (for DIMM fault localization)

Operational pattern:

- rising correctable errors are early warning.
- uncorrectable events often trigger immediate workload drain or panic policy.

### 4) PCIe AER (Advanced Error Reporting)
AER is PCIe error telemetry/recovery support between devices, root complexes, and OS.

Error classes:

- correctable: recovered in hardware/path, typically no immediate data loss.
- uncorrectable non-fatal: transaction/device impact but potential recovery.
- uncorrectable fatal: link/device reset or host intervention required.

Common error types:

- ECRC issues
- malformed TLP
- receiver errors
- surprise link down

Observation:

```bash
dmesg | grep -iE 'aer|pcie'
ls /sys/bus/pci/devices/<BDF>/ | grep aer
```

Frequent root causes:

- loose card/cable/retimer path
- aging/failing endpoint
- signal-integrity margin loss under temperature/load
- power transients

### 5) GPU hardware telemetry
DCGM is NVIDIA's datacenter telemetry and health framework.

Field groups commonly used:

- utilization and clocks
- power and temperature
- memory usage/bandwidth
- PCIe/NVLink throughput and error counters
- ECC counters and throttle reasons

Profiling metrics (GPU PMU-derived):

- SM activity
- tensor core activity
- DRAM bandwidth
- PCIe/NVLink bandwidth

ECC semantics:

- SBE: single-bit correctable errors; sustained increase is degradation signal.
- DBE: double-bit uncorrectable errors; usually triggers GPU reset, job fail, or node drain.

NVLink signals:

- replay errors often indicate integrity/reliability issues.
- fatal link errors require maintenance and possibly topology reroute/drain.

Tools:

- `dcgmi`
- `nvidia-smi -q`
- `nv-hostengine` daemon

### 6) IPMI and BMC sensor monitoring
BMC sensor stack:

- SDR repository exposes temperature, voltage, fan, power, PSU status and more.

Threshold model:

- non-critical, critical, non-recoverable (upper/lower classes).
- threshold crossing emits SEL events.

SEL value:

- persistent across OS crashes/reboots.
- often the only surviving timeline for sudden hardware incidents.

Polling and alerting:

- ad hoc: `ipmitool sdr list`, `ipmitool sensor`
- fleet: Prometheus IPMI exporter or Redfish polling
- event push: IPMI PET/SNMP and Redfish event subscriptions

### 7) Vendor-specific monitoring tools
Core field toolkit:

```bash
# NVIDIA GPU
nvidia-smi -q -d ECC
nvidia-smi -q -d NVLINK
dcgmi diag -r 3
dcgmi dmon -f <field_ids>

# Intel CPU
turbostat --interval 5
intel_gpu_top
pcm

# AMD CPU
amd_uprof

# Storage
nvme smart-log /dev/nvme0
smartctl -a /dev/sda

# InfiniBand
perfquery -x 0 1
ibdiagnet

# System-level
ipmitool sel elist
ipmitool sdr type Temperature
```

Use pattern:

- run narrow-scope tools first (low overhead, high signal), then deep profilers.
- keep vendor tooling versions pinned with driver/firmware baselines in fleet automation.

### 8) Building hardware observability pipelines
Typical metric sources/exporters:

- `node_exporter` (host CPU/memory/network/disk baseline)
- IPMI exporter (BMC sensors/SEL-derived signals)
- DCGM exporter / NVIDIA GPU exporter variants
- InfiniBand/RDMA exporters (vendor or custom)

Cadence guidance:

- most hardware health metrics: 15-60s scrape interval.
- high-rate PMU profiling: on-demand or short windows.
- ECC/AER/MCE: event-driven ingestion plus periodic counters.

Alert classes (example starting points):

- ECC correctable error rate trending upward (e.g. >100/hour sustained)
- sustained component temperature >80 C class
- NVLink replay or fatal error growth
- any uncorrectable PCIe AER event
- fan RPM deviation from expected envelope
- PSU input voltage/power anomalies

Fleet correlation requirement:

- tie hardware events to workload effects (throughput drop, retry storms, node quarantine).
- separate coincidence from causation by comparing control cohorts and timeline alignment.

## Operational Relevance
- Hardware issues often present as "software instability" first; strong telemetry prevents mis-triage.
- PMU and GPU profiling data guide optimization, while EDAC/AER/ECC streams guide reliability actions.
- BMC/SEL data is essential when host OS telemetry is missing or misleading.
- Fleet-scale reliability improves when event pipelines support early replacement (before fatal errors).
- Capacity planning needs both performance and reliability observability to avoid hidden bottlenecks and unplanned outages.

## Debugging / Failure Scenarios
### 1) H100 node drained by scheduler
1. Check DCGM ECC (SBE/DBE), throttle, and NVLink counters.
2. Check `dmesg` for AER/MCE events and GPU driver resets.
3. Inspect EDAC counters for host DRAM error slope.
4. Correlate with BMC SEL for thermal/power excursions.

### 2) Rising SMI count on latency-sensitive node
1. Confirm trend with `turbostat --interval`.
2. Correlate latency spikes with SMI increments.
3. Inspect firmware/BMC policies (power, thermal, watchdogs, out-of-band tasks).
4. Test alternate BIOS settings/firmware revisions on canary host.

### 3) Suspected GPU memory corruption
1. Verify DCGM/NVIDIA ECC counters and Xid logs.
2. Compare behavior across nodes/GPUs for determinism.
3. Run targeted diagnostics (`dcgmi diag`) and memory stress.
4. If ECC clean but app fails deterministically, prioritize software path investigation.

### 4) Recurrent PCIe correctable errors under load
1. Identify affected BDF and error class from AER logs.
2. Check link width/speed stability (`lspci -vv`).
3. Validate thermal/power conditions and slot seating/cabling.
4. Escalate replacement before non-fatal/fatal progression.

### 5) Throughput regression without obvious errors
1. Use PMU IPC/CPI + cache/TLB signals to classify stall source.
2. Check throttle counters (CPU/GPU) and power caps.
3. Verify queueing/fabric counters (NVLink/PCIe/IB) for hidden contention.
4. Compare against known-good baseline node profile.

## Observability
High-signal command set:

```bash
# CPU PMU and derived metrics
perf stat -e cycles,instructions,cache-references,cache-misses,branches,branch-misses -a -- sleep 10
perf stat -e uncore_imc/cas_count_read/,uncore_imc/cas_count_write/ -a -- sleep 10

# MSR/thermal/power
turbostat --interval 5
modprobe msr
rdmsr -p 0 0x19c

# Memory and machine checks
ls /sys/devices/system/edac/mc/
ras-mc-ctl --summary
rasdaemon --show-events

# PCIe AER
dmesg | grep -iE 'aer|pcie'
ls /sys/bus/pci/devices/<BDF>/ | grep aer

# GPU telemetry
nvidia-smi -q -d ECC,NVLINK,POWER,TEMPERATURE,CLOCK,PERFORMANCE
dcgmi dmon -f <field_ids>

# BMC/IPMI
ipmitool sdr list
ipmitool sel elist
```

Pipeline recommendations:

1. Ingest counters and event logs into the same time-series/event platform.
2. Attach hardware fault metadata to scheduler/node lifecycle events.
3. Preserve raw SEL/MCE/AER records for postmortem forensics.

## References
- Intel PMU events reference: https://perfmon-events.intel.com/
- AMD PPR (Processor Programming Reference) for PMU/MSR documentation (document set is processor-family specific)
- Linux `perf_event_open(2)` man page: https://man7.org/linux/man-pages/man2/perf_event_open.2.html
- Linux EDAC documentation: https://docs.kernel.org/driver-api/edac.html
- Linux MCE documentation: https://docs.kernel.org/arch/x86/x86_64/machinecheck.html
- NVIDIA DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/latest/
- Prometheus `node_exporter`: https://github.com/prometheus/node_exporter
- Prometheus IPMI exporter: https://github.com/prometheus-community/ipmi_exporter
- Intel PCM (Performance Counter Monitor): https://github.com/intel/pcm
- `rasdaemon` documentation/source: https://github.com/mchehab/rasdaemon

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Hardware Observability on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Hardware Observability is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Hardware Observability is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
