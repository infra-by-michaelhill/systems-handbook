---
type: reference
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

# Hardware Section Index

## Purpose
Scenario-based navigation for the hardware section when you know the symptom but not the right page yet.

## When To Use This
Use this when the observed symptom is hardware-adjacent and you need the fastest path to the most relevant deep page.

## Reference

A scenario-based navigation guide. Start here when you know the symptom but not which page to read.

---

## Scenario Index

### GPU and Accelerators

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Training throughput lower than expected (low MFU) | [gpu-architecture.md](gpu-architecture.md) → MFU section | [pcie-and-interconnects.md](pcie-and-interconnects.md), [numa-and-topology.md](numa-and-topology.md) |
| GPU job slower after moving to different node | [numa-and-topology.md](numa-and-topology.md) → device affinity | [gpu-architecture.md](gpu-architecture.md), [hardware-observability.md](hardware-observability.md) |
| AllReduce / collective operation underperforming | [network-hardware.md](network-hardware.md) → NCCL | [gpu-architecture.md](gpu-architecture.md) → multi-GPU topology |
| GPU warp divergence causing low occupancy | [gpu-architecture.md](gpu-architecture.md) → occupancy | — |
| GPU thermal throttling mid-training | [power-and-thermal.md](power-and-thermal.md) → thermal throttling | [hardware-observability.md](hardware-observability.md) |
| GPU node drained by health checker | [hardware-observability.md](hardware-observability.md) → GPU scenario | [gpu-architecture.md](gpu-architecture.md) → ECC |
| nvidia-smi shows SMI count rising | [hardware-observability.md](hardware-observability.md) → SMI patterns | [firmware-and-platform.md](firmware-and-platform.md) |
| Comparing H100 SXM vs PCIe for workload | [gpu-architecture.md](gpu-architecture.md) → interconnects | [pcie-and-interconnects.md](pcie-and-interconnects.md) → NVLink |
| AMD MI300X vs NVIDIA H100 architecture differences | [gpu-architecture.md](gpu-architecture.md) → AMD section | [memory-architecture.md](memory-architecture.md) → HBM |

### CPU and Computation

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| High LLC miss rate, low IPC | [cpu-architecture.md](cpu-architecture.md) → cache hierarchy | [memory-architecture.md](memory-architecture.md) → bandwidth math |
| Throughput plateau at partial core count | [cpu-architecture.md](cpu-architecture.md) → coherence traffic | [numa-and-topology.md](numa-and-topology.md) |
| Branch misprediction causing latency | [cpu-architecture.md](cpu-architecture.md) → branch prediction | — |
| KPTI/retpoline overhead in syscall path | [cpu-architecture.md](cpu-architecture.md) → speculation/side-channels | [hardware-observability.md](hardware-observability.md) → PMU |
| SMT (hyperthreading) helping or hurting | [cpu-architecture.md](cpu-architecture.md) → SMT section | [numa-and-topology.md](numa-and-topology.md) |
| CPU utilization high but useful work low | [cpu-architecture.md](cpu-architecture.md) → IPC vs utilization | [hardware-observability.md](hardware-observability.md) → derived metrics |
| P-state / frequency not boosting as expected | [power-and-thermal.md](power-and-thermal.md) → P-states | [hardware-observability.md](hardware-observability.md) → turbostat |
| Choosing between Intel Xeon and AMD EPYC | [cpu-architecture.md](cpu-architecture.md) → microarchitecture reference | [numa-and-topology.md](numa-and-topology.md) → EPYC NPS |

### Memory

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Memory bandwidth saturation | [memory-architecture.md](memory-architecture.md) → bandwidth math | [cpu-architecture.md](cpu-architecture.md) → memory hierarchy |
| ECC correctable errors rising | [hardware-observability.md](hardware-observability.md) → EDAC/ECC | [memory-architecture.md](memory-architecture.md) → ECC section |
| ECC uncorrectable error (UE) — node behavior | [memory-architecture.md](memory-architecture.md) → ECC semantics | [hardware-observability.md](hardware-observability.md) |
| NUMA remote access causing latency | [numa-and-topology.md](numa-and-topology.md) → NUMA effects | [memory-architecture.md](memory-architecture.md) |
| HBM vs GDDR vs DDR5 decision | [memory-architecture.md](memory-architecture.md) → HBM section | [gpu-architecture.md](gpu-architecture.md) |
| Memory interleaving policy selection | [numa-and-topology.md](numa-and-topology.md) → allocation strategies | [memory-architecture.md](memory-architecture.md) → interleaving |
| DRAM timing tuning (XMP/EXPO profiles) | [memory-architecture.md](memory-architecture.md) → timing parameters | — |

### NUMA and Topology

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Process not using local memory socket | [numa-and-topology.md](numa-and-topology.md) → first-touch semantics | [cpu-architecture.md](cpu-architecture.md) |
| EPYC NPS mode selection for a workload | [numa-and-topology.md](numa-and-topology.md) → NPS modes | [memory-architecture.md](memory-architecture.md) |
| GPU not using optimal NIC/memory affinity | [numa-and-topology.md](numa-and-topology.md) → PCIe device affinity | [pcie-and-interconnects.md](pcie-and-interconnects.md) |
| Container missing NUMA locality | [numa-and-topology.md](numa-and-topology.md) → container/VM NUMA | [cpu-architecture.md](cpu-architecture.md) |
| lstopo output interpretation | [numa-and-topology.md](numa-and-topology.md) → topology inspection | [pcie-and-interconnects.md](pcie-and-interconnects.md) |

### PCIe, Interconnects, and Fabric

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| PCIe link running at lower speed/width than expected | [pcie-and-interconnects.md](pcie-and-interconnects.md) → link downtraining | [hardware-observability.md](hardware-observability.md) → AER |
| AER correctable errors accumulating | [hardware-observability.md](hardware-observability.md) → PCIe AER | [pcie-and-interconnects.md](pcie-and-interconnects.md) → AER section |
| GPUDirect RDMA (GDR) not working or slow | [pcie-and-interconnects.md](pcie-and-interconnects.md) → GDR section | [network-hardware.md](network-hardware.md) → RDMA |
| NVLink topology for a specific training topology | [pcie-and-interconnects.md](pcie-and-interconnects.md) → NVLink/NVSwitch | [gpu-architecture.md](gpu-architecture.md) → multi-GPU |
| CXL memory expander decision | [pcie-and-interconnects.md](pcie-and-interconnects.md) → CXL | [memory-architecture.md](memory-architecture.md) |
| PCIe device reset / surprise removal | [pcie-and-interconnects.md](pcie-and-interconnects.md) → AER error handling | [firmware-and-platform.md](firmware-and-platform.md) |

### Storage

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| NVMe p99 latency spikes | [storage-hardware.md](storage-hardware.md) → GC interference | [io-subsystem.md](../linux/io-subsystem.md) |
| NVMe endurance burn rate too high | [storage-hardware.md](storage-hardware.md) → write amplification | — |
| Fresh vs steady-state NVMe performance gap | [storage-hardware.md](storage-hardware.md) → fresh vs steady-state | — |
| SMART errors indicating pending failure | [storage-hardware.md](storage-hardware.md) → SMART telemetry | [hardware-observability.md](hardware-observability.md) |
| NVMe-oF latency evaluation | [storage-hardware.md](storage-hardware.md) → NVMe-oF | [network-hardware.md](network-hardware.md) |
| ZNS SSD adoption decision | [storage-hardware.md](storage-hardware.md) → ZNS section | — |
| RAID vs erasure coding for a checkpoint store | [storage-hardware.md](storage-hardware.md) → RAID/erasure | — |

### Networking Hardware

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| InfiniBand port showing symbol errors | [network-hardware.md](network-hardware.md) → IB symbol errors | [hardware-observability.md](hardware-observability.md) |
| RoCE throughput collapsing under load | [network-hardware.md](network-hardware.md) → RoCE/PFC/ECN | [pcie-and-interconnects.md](pcie-and-interconnects.md) → GDR |
| Training AllReduce bandwidth plateau | [network-hardware.md](network-hardware.md) → collective distribution | [gpu-architecture.md](gpu-architecture.md) → multi-GPU |
| High NIC CPU overhead in VM | [network-hardware.md](network-hardware.md) → SR-IOV | [pcie-and-interconnects.md](pcie-and-interconnects.md) |
| SmartNIC / DPU offload decision | [network-hardware.md](network-hardware.md) → SmartNIC/DPU | — |
| Fat-tree vs dragonfly topology choice | [network-hardware.md](network-hardware.md) → HPC topologies | [pcie-and-interconnects.md](pcie-and-interconnects.md) |

### Power and Thermal

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Node throughput drops over hours (thermal drift) | [power-and-thermal.md](power-and-thermal.md) → thermal throttling | [hardware-observability.md](hardware-observability.md) |
| Rack power budget exceeded | [power-and-thermal.md](power-and-thermal.md) → power distribution | [hardware-observability.md](hardware-observability.md) → BMC |
| Latency jitter from C-state transitions | [power-and-thermal.md](power-and-thermal.md) → C-states | [cpu-architecture.md](cpu-architecture.md) |
| RAPL energy accounting for per-job cost | [power-and-thermal.md](power-and-thermal.md) → RAPL | [hardware-observability.md](hardware-observability.md) → MSR |
| Cooling technology selection for GPU rack | [power-and-thermal.md](power-and-thermal.md) → cooling infrastructure | [units-and-measurements.md](units-and-measurements.md) → thermal |
| GPU power cap vs clock lock decision | [power-and-thermal.md](power-and-thermal.md) → GPU power management | [gpu-architecture.md](gpu-architecture.md) |
| PUE optimization for a datacenter | [power-and-thermal.md](power-and-thermal.md) → facility | [units-and-measurements.md](units-and-measurements.md) → PUE |

### Firmware and Platform

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Node unreachable after firmware update | [firmware-and-platform.md](firmware-and-platform.md) → firmware update | [hardware-observability.md](hardware-observability.md) → BMC |
| Secure Boot blocking kernel module load | [firmware-and-platform.md](firmware-and-platform.md) → Secure Boot | — |
| BMC not responding (host vs OOB failure distinction) | [firmware-and-platform.md](firmware-and-platform.md) → BMC section | [hardware-observability.md](hardware-observability.md) |
| ACPI table bug causing incorrect topology | [firmware-and-platform.md](firmware-and-platform.md) → ACPI | [numa-and-topology.md](numa-and-topology.md) |
| Redfish API for automated fleet management | [firmware-and-platform.md](firmware-and-platform.md) → Redfish | — |
| TPM-based measured boot / attestation | [firmware-and-platform.md](firmware-and-platform.md) → attestation | — |
| Rolling firmware updates safely | [firmware-and-platform.md](firmware-and-platform.md) → update operations | — |

### Observability

| Symptom | Start Here | Supporting Pages |
|---------|-----------|-----------------|
| Need PMU counter for a specific bottleneck | [hardware-observability.md](hardware-observability.md) → PMU fundamentals | [cpu-architecture.md](cpu-architecture.md) |
| Hardware error telemetry pipeline design | [hardware-observability.md](hardware-observability.md) → observability pipeline | [firmware-and-platform.md](firmware-and-platform.md) |
| Distinguishing HW corruption from software bug | [hardware-observability.md](hardware-observability.md) → GPU memory scenario | [memory-architecture.md](memory-architecture.md) → ECC |
| MCE (machine check exception) on a node | [hardware-observability.md](hardware-observability.md) → EDAC/MCE | [firmware-and-platform.md](firmware-and-platform.md) |
| Fleet-level hardware anomaly detection | [hardware-observability.md](hardware-observability.md) → fleet correlation | [power-and-thermal.md](power-and-thermal.md) |

---

## File Map

| File | What It Covers |
|------|---------------|
| [units-and-measurements.md](units-and-measurements.md) | Time/latency, data size (SI vs IEC), bandwidth, power, thermal, PUE — read first if any units are unfamiliar |
| [foundations.md](foundations.md) | Roofline model, Amdahl, Dennard scaling, memory wall, locality — the physics that bound all hardware decisions |
| [cpu-architecture.md](cpu-architecture.md) | Pipeline, OoO execution, caches, coherence, SMT, P/C-states, branch prediction, speculative execution |
| [memory-architecture.md](memory-architecture.md) | DRAM fundamentals, DDR4/5, HBM, ECC semantics, bandwidth math, kernel memory zones |
| [numa-and-topology.md](numa-and-topology.md) | UMA vs NUMA, socket topology, first-touch semantics, device affinity, NPS modes, container NUMA |
| [pcie-and-interconnects.md](pcie-and-interconnects.md) | PCIe protocol, topology/enumeration, AER, CXL, NVLink/NVSwitch, GPUDirect RDMA, InfiniBand context |
| [gpu-architecture.md](gpu-architecture.md) | NVIDIA SM/warp model, occupancy, Tensor Cores, multi-GPU topology, AMD CDNA3/MI300X, DCGM observability |
| [storage-hardware.md](storage-hardware.md) | NAND flash, write amplification, NVMe protocol, NVMe-oF, ZNS, RAID vs erasure, SMART telemetry |
| [network-hardware.md](network-hardware.md) | NIC queuing, RDMA verbs, InfiniBand, RoCE/PFC/ECN, SR-IOV, SmartNIC/DPU, HPC topologies |
| [power-and-thermal.md](power-and-thermal.md) | TDP vs actual draw, P/C-states, RAPL, GPU power management, throttling, cooling infrastructure |
| [firmware-and-platform.md](firmware-and-platform.md) | UEFI, ACPI, BMC/IPMI, Redfish, Secure Boot, TPM/attestation, firmware update operations |
| [hardware-observability.md](hardware-observability.md) | PMU counters, MSR telemetry, EDAC/MCE, PCIe AER, DCGM/ECC, BMC sensors, observability pipeline |

## Where To Go Next
Follow the linked page for the subsystem that best matches the current symptom and then return here if the diagnosis changes.
