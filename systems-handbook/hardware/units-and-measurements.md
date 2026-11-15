---
type: reference
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

# Units and Measurements Reference

## Purpose
Compact unit and conversion reference for performance, power, bandwidth, and thermal reasoning.

## When To Use This
Use this when doing performance math, capacity estimation, thermal reasoning, or any quick unit conversion during analysis.

## Reference

A practical reference for the units, orders of magnitude, and physical constraints that appear throughout this handbook. Engineers working on performance-sensitive, power-constrained, or thermally-limited infrastructure need fluency with all of these domains simultaneously.

---

## Time

Time units appear everywhere in systems work: scheduler quantums, cache latencies, network RTTs, lock hold times, SLO thresholds.

| Unit | Abbreviation | Relation | Common context |
|------|-------------|---------|---------------|
| Second | s | base | SLO windows, uptime, human-scale timeouts |
| Millisecond | ms | 10⁻³ s | Network RTTs, HDD seek, p99 service latency |
| Microsecond | µs | 10⁻⁶ s | NVMe I/O, kernel scheduling, mutex wakeup |
| Nanosecond | ns | 10⁻⁹ s | Cache hits, CPU instructions, atomic ops |
| Picosecond | ps | 10⁻¹² s | Signal propagation, PCIe slot timing |
| Clock cycle | — | 1/freq | At 3 GHz ≈ 0.33 ns per cycle |

### Latency numbers every systems engineer should know

These are approximate, hardware-generation dependent, and intended as order-of-magnitude anchors.

| Operation | Approximate latency |
|-----------|-------------------|
| L1 cache hit | ~1 ns |
| L2 cache hit | ~4 ns |
| L3 cache hit | ~10–40 ns (NUMA-local) |
| DRAM access (local socket) | ~60–100 ns |
| DRAM access (remote NUMA socket) | ~120–200 ns |
| NVMe SSD random read (4K) | ~50–100 µs |
| SATA SSD random read (4K) | ~100–200 µs |
| HDD random read (seek + rotational) | ~5–10 ms |
| Loopback network RTT (same host) | ~5–20 µs |
| LAN RTT (same rack, switched) | ~50–200 µs |
| Datacenter cross-rack Ethernet RTT | ~0.5–1 ms |
| WAN RTT (cross-continent) | ~30–150 ms |
| Linux context switch overhead | ~1–5 µs |
| Mutex uncontended (futex fast path) | ~5–10 ns |
| Mutex contended (kernel wakeup path) | ~1–10 µs |
| System call overhead (with KPTI) | ~100–300 ns |
| vDSO call (e.g. `clock_gettime`) | ~10–20 ns |

---

## Data Size

The SI (decimal) and binary prefix systems coexist in systems work and are often conflated in documentation, marketing, and tooling. Knowing which is in use matters for capacity math.

### SI (decimal) prefixes — powers of 10

| Prefix | Symbol | Value | Common use |
|--------|--------|-------|-----------|
| Kilobyte | KB | 10³ = 1,000 bytes | Network transfer, storage marketing |
| Megabyte | MB | 10⁶ = 1,000,000 bytes | File sizes, disk specs |
| Gigabyte | GB | 10⁹ = 1,000,000,000 bytes | Disk/SSD capacity, RAM (marketing) |
| Terabyte | TB | 10¹² | Storage arrays |
| Petabyte | PB | 10¹⁵ | Fleet-scale storage |

### IEC (binary) prefixes — powers of 2

| Prefix | Symbol | Value | Common use |
|--------|--------|-------|-----------|
| Kibibyte | KiB | 2¹⁰ = 1,024 bytes | Memory, kernel, tools |
| Mebibyte | MiB | 2²⁰ = 1,048,576 bytes | RAM, `/proc/meminfo` |
| Gibibyte | GiB | 2³⁰ = 1,073,741,824 bytes | `free -h`, `df -h` (depends on tool) |
| Tebibyte | TiB | 2⁴⁰ | Large volumes, RAID arrays |

Practical rule: Linux kernel and `free`/`df` outputs typically use binary units but may label them with SI symbols (GB vs GiB). A "1 TB" SSD formats to ~931 GiB usable because vendors use decimal TB and OSes report binary GiB. The ~7% gap is real and compounds at larger scales.

Bit vs byte: network bandwidth is typically stated in bits per second (Gbps, Mbps), while file transfer and memory bandwidth use bytes. Divide Gbps by 8 to convert to GB/s.

---

## Bandwidth and Throughput

### Network bandwidth

| Technology | Typical bandwidth |
|-----------|-----------------|
| 1 GbE | 125 MB/s (1 Gbps) |
| 10 GbE | 1.25 GB/s (10 Gbps) |
| 25 GbE | 3.1 GB/s (25 Gbps) |
| 100 GbE | 12.5 GB/s (100 Gbps) |
| 400 GbE | 50 GB/s (400 Gbps) |
| InfiniBand HDR (200 Gb) | 25 GB/s per port |
| InfiniBand NDR (400 Gb) | 50 GB/s per port |
| NVLink 4.0 (H100) | 900 GB/s bidirectional total |

### Storage bandwidth

| Technology | Typical sequential bandwidth |
|-----------|---------------------------|
| SATA SSD | ~500 MB/s |
| NVMe Gen 3 x4 | ~3.5 GB/s |
| NVMe Gen 4 x4 | ~7 GB/s |
| NVMe Gen 5 x4 | ~14 GB/s |
| HDD | ~100–250 MB/s (sequential) |

### Memory bandwidth

| Technology | Typical bandwidth |
|-----------|-----------------|
| DDR4-3200 (dual channel) | ~50 GB/s |
| DDR5-4800 (dual channel) | ~76 GB/s |
| HBM2e (per stack, e.g. A100) | ~460 GB/s |
| HBM3 (per stack, e.g. H100 SXM) | ~819 GB/s aggregate |

### PCIe bandwidth

| Version | Per-lane bandwidth | x16 slot bandwidth |
|---------|-------------------|-------------------|
| PCIe 3.0 | ~1 GB/s | ~16 GB/s |
| PCIe 4.0 | ~2 GB/s | ~32 GB/s |
| PCIe 5.0 | ~4 GB/s | ~64 GB/s |

PCIe bandwidth is bidirectional; above figures are unidirectional. GPU training workloads on multi-GPU systems can be PCIe-limited if direct NVLink/NVSwitch topology is unavailable.

---

## Frequency

| Unit | Abbreviation | Value | Common context |
|------|-------------|-------|---------------|
| Hertz | Hz | 1 cycle/s | Low-frequency signals |
| Kilohertz | kHz | 10³ Hz | Kernel timer tick (100 Hz to 1000 Hz typical) |
| Megahertz | MHz | 10⁶ Hz | Memory bus, older CPU reference |
| Gigahertz | GHz | 10⁹ Hz | CPU core clock |

Modern server CPUs run at 2–4 GHz base, with boost to 4–5 GHz on single cores. At 3 GHz, one clock cycle ≈ 0.33 ns.

---

## Power

### SI power units

| Unit | Abbreviation | Common context |
|------|-------------|---------------|
| Watt | W | Single component or idle system |
| Kilowatt | kW | Server or rack total draw |
| Megawatt | MW | Datacenter total facility |

### Electrical fundamentals

| Quantity | Unit | Symbol | Definition |
|----------|------|--------|-----------|
| Power | Watt | W | Energy per unit time |
| Voltage | Volt | V | Electric potential difference |
| Current | Ampere | A | Flow of charge per second |
| Resistance | Ohm | Ω | Opposition to current flow |

Core relationships:

```
P = V × I         (power = voltage × current)
V = I × R         (Ohm's law)
P = I² × R        (power from current and resistance)
```

Example: a server drawing 400 W at 208 V pulls roughly 1.9 A. A 48 V DC distribution architecture at the same 400 W draws ~8.3 A.

### TDP (Thermal Design Power)

TDP is the maximum sustained power dissipation a cooling solution must handle — not peak transient or typical workload power. It is the design ceiling for the thermal subsystem.

| Component | Typical TDP range |
|-----------|-----------------|
| Server CPU (Xeon/EPYC) | 200–400 W |
| NVIDIA H100 SXM | 700 W |
| NVIDIA H100 PCIe | 350 W |
| NVIDIA A100 SXM | 400 W |
| AMD Instinct MI300X | 750 W |
| High-density server (8× GPU) | 6–12 kW |
| Dense GPU rack (full) | 40–100 kW |

GPU workloads (training, inference at batch) typically run near TDP continuously. A rack of 8× H100 SXM nodes can require 40–80 kW of cooling depending on packing density.

---

## Thermal Units and Cooling

### Temperature

| Unit | Symbol | Notes |
|------|--------|-------|
| Celsius | °C | Standard for hardware specs (junction temp, ambient, coolant) |
| Kelvin | K | Absolute scale; K = °C + 273.15 |
| Fahrenheit | °F | Occasionally seen in US facility/HVAC specs; °C = (°F − 32) × 5/9 |

CPU and GPU die temperatures: safe operating range typically 0–85°C junction temp; some parts throttle above 83–90°C. Thermal throttling reduces clock frequency to stay within safe envelope.

### Cooling capacity units

| Unit | Abbreviation | Notes |
|------|-------------|-------|
| Watt | W | Direct thermal unit; 1 W of heat requires 1 W of cooling capacity |
| BTU/hr | BTU/hr | British Thermal Unit per hour; 1 kW ≈ 3,412 BTU/hr |
| Ton of refrigeration | TR | 1 TR ≈ 3.517 kW (heat absorbed per ton of ice melted in 24 hrs) |

A 10 kW rack requires roughly 28,500 BTU/hr or ~2.8 TR of dedicated cooling capacity.

### Thermal resistance

| Unit | Symbol | Meaning |
|------|--------|---------|
| °C per Watt | °C/W | Temperature rise per watt of heat dissipated |

Lower is better. A CPU heatsink rated at 0.1 °C/W will rise 10°C above ambient when dissipating 100 W. GPU die-to-case thermal resistance is ~0.1–0.2 °C/W; case-to-coolant (liquid cooling loop) adds another 0.05–0.1 °C/W.

### Cooling methods and applicable heat densities

| Method | Cooling capacity (per rack) | Common use |
|--------|---------------------------|-----------|
| Air cooling (CRAC/CRAH) | ~10–25 kW | Standard datacenters, CPU-only clusters |
| Rear-door heat exchanger | ~20–30 kW | Denser CPU racks |
| Direct liquid cooling (DLC) | ~40–100 kW | GPU clusters, HPC, AI training |
| Immersion cooling | ~100–200+ kW | Highest density; used in some HPC/AI facilities |

GPU clusters at H100/MI300X density require direct liquid cooling or immersion; air cooling cannot remove heat fast enough at >30–40 kW per rack.

---

## Power Usage Effectiveness (PUE)

PUE measures overall datacenter efficiency:

```
PUE = Total facility power / IT equipment power
```

| PUE | Efficiency |
|-----|-----------|
| 1.0 | Perfect (impossible in practice) |
| 1.1–1.2 | Excellent (hyperscale datacenters) |
| 1.3–1.5 | Good (modern commercial DC) |
| 1.5–2.0 | Average to poor |
| 2.0+ | Old facilities, poor efficiency |

A PUE of 1.4 means 40% overhead on top of IT power for cooling and power distribution. For a 10 MW compute cluster, the facility actually draws 14 MW. GPU AI clusters often achieve PUE 1.1–1.2 with modern liquid cooling.

---

## Reference: Orders of Magnitude Summary

```
Time:     1 ps → 1 ns → 1 µs → 1 ms → 1 s
          (10⁻¹²  10⁻⁹   10⁻⁶   10⁻³   1)

Data:     1 bit → 1 B → 1 KiB → 1 MiB → 1 GiB → 1 TiB
          (storage: KB/MB/GB/TB use decimal 10³/10⁶/10⁹/10¹²)

Power:    1 W → 1 kW → 1 MW
          (component → rack/server → facility)

Current:  P = V × I   (400 W at 12 V = 33 A; at 48 V = 8.3 A)
```

---

## References

- JEDEC DDR5 standard (memory bandwidth specifications): https://www.jedec.org/standards-documents/docs/jesd79-5b
- PCIe Base Specification: https://pcisig.com/specifications
- NVIDIA H100 datasheet: https://www.nvidia.com/en-us/data-center/h100/
- AMD Instinct MI300X product page: https://www.amd.com/en/products/accelerators/instinct/mi300/mi300x.html
- Uptime Institute PUE whitepaper: https://uptimeinstitute.com/resources/research-and-reports/pue-a-comprehensive-examination-of-the-metric
- The Green Grid PUE/DCiE metrics: https://www.thegreengrid.org/
- ASHRAE datacenter thermal guidelines: https://www.ashrae.org/technical-resources/bookstore/datacom-series
- IEC 80000-13 (SI and binary prefix standard): https://www.iec.ch/
- Jeff Dean / Peter Norvig latency numbers (original 2012): http://norvig.com/21-days.html#answers
- Brendan Gregg updated latency numbers: https://www.brendangregg.com/blog/2020-07-15/systems-performance-2nd-edition.html

## Where To Go Next
Return to the relevant hardware or performance page once the needed math or conversion is resolved.
