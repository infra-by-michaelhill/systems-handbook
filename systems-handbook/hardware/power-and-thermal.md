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

# Power and Thermal

## Key Questions
Questions this page equips you to answer:

1. A training node loses ~20% GPU throughput after four hours. Is the root cause thermal throttling, power capping, or facility cooling drift?
2. Why does using nameplate TDP for rack planning routinely under- or over-estimate real power needs?
3. How do PL1/PL2 (or AMD PPT) settings change throughput, turbo behavior, and rack-level power determinism?
4. Why can enabling deep CPU C-states cause p99 jitter in latency-sensitive inference services, and how do you prove causality?
5. Which workloads benefit from dynamic P-state governors, and which require fixed high-frequency policy?
6. How do you use RAPL energy counters to estimate joules per inference/token and compare tuning options?
7. When should you lock GPU clocks and disable auto-boost for reproducibility, and what performance tradeoff does that introduce?
8. A rack is within kW budget but still throttles under load. What thermal/airflow signals do you inspect first?
9. How do PDU phase balance and power factor affect practical usable capacity for AI racks?
10. When do CRAH/DLC designs become mandatory, and what limits remain even after moving to liquid cooling?

## Mental Model
Performance is constrained by a closed loop:

1. Workload demand increases switching activity.
2. Switching increases electrical power draw.
3. Power draw becomes heat.
4. If heat removal lags, temperature rises.
5. Firmware enforces limits via frequency/power throttling.

Power policy and cooling design are therefore first-order performance controls, not just facility concerns.

## Control Flow / Architecture
Runtime power-thermal control loop (simplified):

1. Workload drives CPU/GPU utilization.
2. Hardware telemetry tracks temperature, current, power, and headroom.
3. Firmware/driver applies limits (P-states, PL1/PL2, PPT, GPU power cap).
4. Clocks/voltage adjust dynamically.
5. If thermal thresholds are crossed, throttling reduces frequency.
6. Reduced frequency changes throughput and wall-clock job duration.

Fleet-level loop:

1. Node policy determines average and burst draw.
2. Rack/row cooling and electrical infrastructure determine sustainable envelope.
3. Cluster schedulers may need placement or power-aware orchestration to avoid synchronized throttling events.

## Internal Mechanics
### 1) TDP vs actual power draw
TDP (Thermal Design Power):

- vendor-defined sustained thermal design target for cooling solution sizing.
- not a strict instantaneous electrical ceiling.

Actual draw:

- workload-dependent; idle is often ~20-40% of TDP class.
- burst compute phases can exceed TDP briefly (turbo windows).

Why TDP != peak:

- turbo policies allow short-term excursions above sustained envelope before thermal/power limiters clamp clocks.

Control knobs:

- Intel: RAPL long/short limits (PL1/PL2).
- AMD: PPT and platform power controls.
- NVIDIA GPUs: `nvidia-smi -pl <watts>`.

Fleet implication:

- rack provisioning must use measured workload traces, not only nameplate TDP sums.

### 2) CPU P-states (performance states)
P-states define voltage/frequency operating points:

- `P0` highest performance point
- higher P-number generally lower frequency/voltage

Linux control path:

- CPUFreq governors: `performance`, `powersave`, `ondemand`, `schedutil` (availability varies by distro/kernel).

Intel-specific behavior:

- `intel_pstate` (used on modern Intel server generations, Nehalem+) can bypass generic governor behavior.
- HWP (hardware-managed P-states) lets CPU autonomously choose frequencies within policy limits.

Latency-sensitive guidance:

- `performance` governor avoids ramp-up delay on bursty traffic.
- common command:

```bash
cpupower frequency-set -g performance
```

Turbo behavior:

- single-core turbo is higher than all-core turbo.
- sustained all-core frequency is limited by power and thermal headroom.

### 3) CPU C-states (idle states)
C-states are idle power states:

- deeper state => lower idle power, higher wake latency.

Typical intuition (platform-dependent):

- C0 active
- C1/C1E shallow halt (~0.1 us class wake)
- C3 can involve cache-related exit costs (~50 us class wake)
- C6 deeper near-off context save/restore (~100-300 us class wake)
- C10/package-deep states can reach ~1-10 ms class wake on some platforms

Latency-sensitive policy:

- cap or disable deep idle states when jitter budgets are tight.

Example controls:

```bash
# kernel cmdline example
cpu_idle.off=1

# runtime control (platform support dependent)
cpupower idle-set -D 0
```

Observability:

- `powertop` for C-state residency and wakeup sources.
- `turbostat` for per-core/package residency and frequency.

SMI impact:

- System Management Interrupts are firmware-driven and preempt normal execution.
- can produce unexplained jitter; inspect `SMI` columns in `turbostat`.

### 4) RAPL (Running Average Power Limit)
RAPL is Intel's interface for energy metering and power limiting.

Interfaces:

- MSRs (low-level)
- sysfs powercap (`/sys/class/powercap/`)
- tooling (`turbostat`, `perf`, `powertop`)

Domains (model/platform dependent):

- package (socket)
- core/PP0
- uncore (varies by generation)
- DRAM
- PP1 (if exposed)

Limit semantics:

- PL1: long-term average power budget.
- PL2: short-term turbo/burst budget.

Counter example:

```bash
cat /sys/class/powercap/intel-rapl/intel-rapl:0/energy_uj
```

AMD parallel:

- AMD HSMP interfaces expose EPYC power telemetry/control hooks on supported platforms.

### 5) GPU power management
GPU power/performance states:

- `P0` highest performance state
- higher P-state numbers are progressively lower-power modes
- H100 SXM-class accelerators sit in the `700 W` TDP class, which is why rack-level power and cooling policy becomes a throughput control loop, not just a facility constraint.

Operational controls:

```bash
nvidia-smi -pm 1
nvidia-smi -pl <watts>
nvidia-smi --auto-boost-default=0
nvidia-smi --lock-gpu-clocks=<min>,<max>
```

Practical implications:

- persistence mode avoids repeated init overhead between jobs and is typically enabled by default on production training/inference nodes.
- power limit capping helps fit rack envelope but reduces clock headroom.
- disabling auto-boost and locking clocks improves benchmark repeatability and latency consistency.
- for many training workloads, dropping an H100-class device from `700 W` to `600 W` costs only about `~5-10%` throughput while saving more than `14%` of the instantaneous power draw, which is why controlled caps can improve cluster-level efficiency even when single-node time-to-train gets slightly worse.

### 6) Thermal throttling
Throttling behavior:

- when junction temperature approaches limit, firmware lowers frequency/voltage to reduce heat generation.

Typical thresholds:

- Intel CPUs often throttle around ~95-100 C class (platform-configurable details vary).
- NVIDIA datacenter GPUs often begin thermal throttling around ~83-87 C class.

Visibility:

- CPU throttling can be observed with `turbostat` throttle columns (and Intel PCM on supported environments).
- GPU thermal throttle reasons are visible in `nvidia-smi -q` performance/throttle reason fields.

Cascading effect:

- lower clocks -> longer runtime
- longer runtime can increase total energy and reduce cluster throughput efficiency

Root causes:

- insufficient airflow or coolant flow
- high inlet temperature
- dust/fouling
- heatsink/TIM degradation

Detection workflow:

1. Compare observed clocks vs expected boost/locked clocks.
2. Check throttle reason flags (`nvidia-smi -q`, `turbostat`/vendor telemetry).
3. Correlate with inlet/outlet and facility cooling metrics.

### 7) Power distribution and cooling infrastructure
Rack power delivery:

- PDUs distribute branch power to nodes.
- per-outlet telemetry is required for accurate node/rack accounting.

3-phase context:

- common datacenter delivery uses 3-phase feeds.
- common nominal line-to-line ranges: ~208 V class (US deployments) and ~380-415 V class (many EU deployments).
- phase balancing matters for capacity and reliability.

Power factor:

- `W = VA * PF`
- modern server PSUs often run high PF (~0.97-0.99), but apparent power sizing still matters for UPS/PDU planning.

Thermal containment:

- hot-aisle/cold-aisle containment reduces recirculation and improves cooling efficiency.

CRAC vs CRAH:

- CRAC: direct expansion (DX) refrigerant-based cooling.
- CRAH: chilled-water air handler; typically preferred for higher density and plant efficiency.

Direct Liquid Cooling (DLC):

- cold plates on CPU/GPU can support ~40-100+ kW/rack class deployments.
- still requires CDU, manifold, leak controls, facility-side thermal design, and air handling for residual heat.

### 8) Observability model
Power-thermal observability must combine:

- silicon counters (CPU/GPU power states, throttling flags)
- node telemetry (BMC/IPMI, fan, inlet/outlet temperature)
- rack/facility telemetry (PDU phase loads, coolant/air temperatures)

Single-layer monitoring misses cross-domain failures (for example, normal node counters during facility cooling excursions).

## Operational Relevance
- Power and thermal policies directly affect training/inference throughput and cluster cost per unit work.
- Deterministic latency systems usually trade some energy efficiency for shallower C-states and fixed high-frequency policy.
- Rack density planning must integrate electrical and thermal constraints, not just compute SKU counts.
- Long-running AI jobs are especially sensitive to slow thermal drift and periodic throttling.
- Energy-per-result (not only time-to-result) becomes a primary optimization metric at fleet scale.

## Debugging / Failure Scenarios
### 1) GPU throughput drops after hours of stable run
1. Inspect `nvidia-smi dmon` power/temp/clock trends over time.
2. Check throttle reasons in `nvidia-smi -q`.
3. Compare rack inlet temperature and coolant/airflow telemetry during degradation window.
4. Validate no unintended power-cap policy change.

### 2) p99 latency jitter appears after enabling power saving
1. Check governor and idle-state policy (`cpupower`, kernel cmdline).
2. Measure C-state residency and wake latency proxies (`powertop`, `turbostat`).
3. Inspect SMI rate and firmware events.
4. Re-run workload with deep C-states disabled and compare p99/p999 tails.

### 3) Rack under nameplate budget still throttles
1. Verify phase balance and per-feed limits at PDU.
2. Check hot-aisle recirculation and inlet deltas across rack height.
3. Correlate node throttling with local hotspots, not only average room temperature.
4. Rebalance node placement/power caps to avoid synchronized thermal peaks.

### 4) Throughput variance across identical nodes
1. Compare PL1/PL2/PPT/GPU caps for drift.
2. Check BIOS and firmware versions for power-policy differences.
3. Compare fan curves, sensor calibration, and coolant path performance.
4. Normalize clocks and rerun fixed workload A/B tests.

### 5) Need to fit high-density GPU nodes into constrained rack kW
1. Model worst-case draw under representative mixed workload.
2. Apply controlled power caps and measure throughput loss per watt saved.
3. Evaluate lower clock deterministic mode vs burst mode.
4. Validate cooling headroom before adding nodes even if electrical budget appears feasible.

## Observability
Core power/thermal command set:

```bash
turbostat --interval 5
powertop
cpupower monitor
cat /sys/class/powercap/intel-rapl/intel-rapl:0/energy_uj
perf stat -e power/energy-pkg/,power/energy-ram/ -a sleep 10
nvidia-smi -q -d POWER,TEMPERATURE,CLOCK,PERFORMANCE
nvidia-smi dmon -s pucvt
ipmitool sdr type Temperature
ipmitool dcmi power reading
dcgmi diag -r 3
```

Useful additions:

```bash
cpupower frequency-info
cat /sys/devices/system/cpu/cpuidle/current_driver
cat /sys/class/powercap/intel-rapl/intel-rapl:0/constraint_*/power_limit_uw
```

Interpretation notes:

- power draw without clock and throttle reason is not actionable.
- steady average temperature can hide short thermal excursions causing clock clipping.
- always correlate node-level counters with rack/facility telemetry for root-cause.

## References
- Intel RAPL guidance and energy reporting: https://www.intel.com/content/www/us/en/developer/articles/technical/software-security-guidance/advisory-guidance/running-average-power-limit-energy-reporting.html
- `turbostat` man page (user requested link): https://man7.org/linux/man-pages/man8/turbostat.8.html
- Alternate `turbostat` man page mirror: https://www.mankier.com/8/turbostat
- Linux CPUFreq documentation: https://docs.kernel.org/admin-guide/pm/cpufreq.html
- Linux CPU idle documentation: https://docs.kernel.org/admin-guide/pm/cpuidle.html
- NVIDIA System Management Interface (`nvidia-smi`) documentation: https://developer.nvidia.com/nvidia-system-management-interface
- IPMI v2.0 reference (Intel-hosted copy): https://www.intel.com/content/www/us/en/products/docs/servers/ipmi/ipmi-second-gen-interface-spec-v2-rev1-1.html
- AMD HSMP (Linux kernel interface reference): https://docs.kernel.org/arch/x86/amd_hsmp.html
- AMD EPYC server documentation portal (HSMP/platform guides): https://www.amd.com/en/support/documentation/epyc
- ASHRAE technical resources and datacom guidance entry: https://www.ashrae.org/technical-resources and https://www.ashrae.org/technical-resources/bookstore/datacom-series

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Power and Thermal on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Power and Thermal is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Power and Thermal is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
