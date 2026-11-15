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

# PCIe and Interconnects

## Key Questions
Questions this page equips you to answer:

1. An 8-GPU node shows low AllReduce bandwidth. Which topology and link-speed checks do you run first, and in what order?
2. Why can a GPU and NIC that are both "fast" still underperform if they sit behind different NUMA root complexes?
3. How do you compute real PCIe payload bandwidth from GT/s and lane width, and why is this different from transfer rate?
4. What operational symptoms distinguish PCIe link downtraining from software bottlenecks?
5. When is CXL.mem useful compared to adding local DIMMs, and what latency penalty should you expect?
6. Why does NVLink/NVSwitch drastically change multi-GPU collective behavior versus pure PCIe topologies?
7. How does GPUDirect RDMA remove copies, and what hardware placement rules must hold for it to work well?
8. Which AER error classes are safe to ignore transiently and which require immediate remediation?
9. How do PCIe switches alter oversubscription behavior for mixed GPU/NIC/NVMe traffic?
10. Why is interconnect architecture often the first scaling wall in AI/HPC systems before compute saturation?

## Mental Model
Interconnects are data-movement fabrics with strict topology and signaling limits.

- PCIe is the general-purpose host I/O fabric.
- NVLink/NVSwitch are high-bandwidth GPU fabrics.
- CXL extends PCIe physical links with cache/memory coherence semantics.
- InfiniBand provides network-level RDMA transport, but NICs still attach through PCIe.

Most performance failures are not single-device limits; they are path limits (hops, shared uplinks, root-complex locality, and protocol overhead).

## Control Flow / Architecture
Typical GPU-network data path without GDR:

1. NIC DMA writes packet payload into host DRAM.
2. CPU/driver stack orchestrates copy from host DRAM to GPU memory.
3. GPU consumes data.

With GPUDirect RDMA:

1. NIC DMA targets GPU memory directly.
2. CPU avoids data-copy path and mainly coordinates control flow.

Topology-sensitive path selection:

1. Identify device BDFs.
2. Map each device to NUMA/root complex.
3. Check negotiated PCIe generation/width.
4. Check whether path traverses switch uplinks or socket-to-socket interconnect.
5. Align process, memory, and IRQ affinity with local root complex.

## Internal Mechanics
### 1) PCIe fundamentals
PCIe replaced legacy shared parallel PCI with point-to-point serial links.

Core terms:

- Lane: one differential TX pair + one differential RX pair.
- Link width: aggregation of lanes (`x1`, `x4`, `x8`, `x16`).
- Typical usage:
  - NVMe drives: often `x4`
  - GPUs/HCAs: often `x16`

Transfer rate vs payload bandwidth:

- Gen3+ uses 128b/130b line encoding.
- For Gen3/4/5, effective payload approximation:
  - `BW(GB/s) ~= (GT/s * lanes * (128/130)) / 8`

Example (correct PCIe 4.0 x16 math):

- `16 GT/s * 16 * (128/130) / 8 ~= 31.5 GB/s` unidirectional.
- PCIe 5.0 x16 doubles that to about `~63 GB/s` practical payload bandwidth (`32 GT/s * 16 * 128/130 / 8`), which is why a downtrained Gen5 x16 link can silently behave like the previous generation.

Generation table (headline signaling rates):

- Gen3: 8 GT/s
- Gen4: 16 GT/s
- Gen5: 32 GT/s
- Gen6: 64 GT/s (PAM4 signaling, additional FEC/FLIT behavior)

### 2) PCIe topology
Topology components:

- Root Complex (RC): CPU-side host controller, root of PCIe hierarchy.
- Endpoints: GPUs, NICs, NVMe, accelerators.
- Switches: fan-out devices enabling many endpoints under one uplink.
- Bridges: connect PCIe domains and, where needed, bridge to legacy PCI compatibility paths.

Enumeration:

- firmware (POST) and OS PCI subsystem enumerate devices/functions.
- Linux device tree visible under `/sys/bus/pci/devices/`.

Addressing:

- BDF notation: `domain:bus:device.function` (for example `0000:81:00.0`).

Operational consequence:

- devices under the same switch share upstream bandwidth to root complex.
- each PCIe switch hop also adds latency, commonly in the `~100-200 ns` class, which is usually small for bulk transfer but very visible in stacked topologies and latency-sensitive DMA paths.

### 3) PCIe error handling (AER)
AER classes:

- Correctable: hardware recovered (often no direct outage, but trend matters).
- Uncorrectable non-fatal: transaction/device reset may recover.
- Uncorrectable fatal: often requires link reset or host-level intervention.

Common causes:

- marginal signal integrity
- bad riser/cable/connector
- thermal/power instability
- failing endpoint/switch

Where to observe:

```bash
dmesg | grep -i 'aer\|pcie'
ls /sys/bus/pci/devices/<BDF>/ | grep aer
rasdaemon --show-events | grep -i -E 'aer|pcie'
```

Operational rule:
- healthy stable links should produce near-zero AER traffic.
- a correctable-error trend climbing into tens or hundreds of events per hour on one path is an early degradation signal even if jobs still "work."

### 4) NUMA affinity and PCIe placement
PCIe root complexes are socket-local.

Implication:

- DMA is fastest when device and target memory are on the same NUMA node.
- remote memory target forces traffic over UPI/Infinity Fabric, adding latency and consuming shared socket-interconnect bandwidth.

Check device NUMA:

```bash
cat /sys/bus/pci/devices/<BDF>/numa_node
```

Placement rule:

- co-locate device-driving process threads and memory allocations with device-local NUMA node.

### 5) CXL (Compute Express Link)
CXL is built on PCIe physical/electrical layer but adds coherent protocols.

Protocol subsets:

- CXL.io: PCIe-like non-coherent I/O/config path.
- CXL.cache: device-side caching of host memory with coherence.
- CXL.mem: host coherent access to device-attached memory.

Version progression:

- CXL 1.1 -> 2.0 -> 3.0 expands switching, pooling, and fabric capabilities.

Infrastructure use case:

- memory expansion/pooling devices exposed as coherent memory resources (often surfaced as additional NUMA domains by platform software).
- expected latency is much higher than local DRAM (commonly ~200-300 ns class vs ~80 ns local DRAM class).

Why it matters:

- enables capacity disaggregation experiments for memory-constrained workloads (for example LLM serving), but with clear latency tradeoffs.

### 6) NVLink and NVSwitch
NVLink:

- NVIDIA high-bandwidth GPU-to-GPU interconnect.
- avoids PCIe bottlenecks for intra-node GPU collectives.

Representative aggregate bandwidth classes:

- NVLink 3 (A100): ~600 GB/s bidirectional aggregate
- NVLink 4 (H100): ~900 GB/s bidirectional aggregate

NVSwitch:

- switch fabric for NVLink.
- in HGX/DGX-class systems enables high-bandwidth all-to-all GPU connectivity.

Topology tools:

```bash
nvidia-smi nvlink --status
nvidia-smi topo -m
```

Collective impact:

- compared with PCIe 5.0 x16 (~64 GB/s class each direction), NVLink4 class fabrics at ~900 GB/s are about `900/64 ~= 14x` higher for communication-heavy GPU paths.

### 7) GPU Direct RDMA (GDR)
GDR enables NIC <-> GPU memory DMA without host-memory bounce buffers.

Without GDR:

- NIC -> host DRAM -> GPU memory (extra copy and CPU involvement).

With GDR:

- NIC DMA directly into GPU HBM mappings.

Requirements (typical):

- GPUDirect-capable NIC (for example ConnectX families)
- supported NVIDIA driver/CUDA stack
- `nvidia_peermem` (or legacy `nv_peer_mem`) path available
- topology locality: NIC and GPU preferably under same root complex/NUMA domain

Verification anchors:

```bash
ibv_devinfo
lsmod | grep -E 'nvidia_peermem|nv_peer_mem'
nvidia-smi topo -m
bandwidthTest
```

### 8) InfiniBand overview (PCIe context)
InfiniBand provides native RDMA transport at network layer (not TCP/IP data path).

PCIe relevance:

- HCAs are PCIe endpoints.
- HCA PCIe generation/width and NUMA locality cap host<->network and GPU<->network transfer ceilings.

For deeper IB/RDMA transport internals, see `hardware/network-hardware.md`.

## Operational Relevance
- Multi-GPU training: interconnect topology often dominates scaling efficiency once model compute kernels are optimized.
- LLM serving: host-to-device staging and KV-cache movement are sensitive to PCIe/NUMA path quality.
- HPC clusters: collective and checkpoint traffic can saturate shared switch uplinks before compute saturates.
- Reliability: rising AER correctable errors are often early indicators of future fatal link instability.

## Debugging / Failure Scenarios
### 1) AllReduce throughput lower than expected on 8-GPU node
1. Inspect GPU fabric matrix: `nvidia-smi topo -m`.
2. Confirm NVLink status: `nvidia-smi nvlink --status`.
3. Verify negotiated PCIe width/speed per GPU/NIC (`lspci -vv`).
4. Check for downtrained links (for example x16 -> x8).
5. Validate process and memory affinity versus device NUMA nodes.

### 2) GPUDirect RDMA underperforming
1. Verify `nvidia_peermem`/`nv_peer_mem` module presence.
2. Confirm NIC and GPU locality (same root complex preferred).
3. Check HCA and GPU BDF placement under PCIe tree.
4. Compare latency/bandwidth with and without GDR path enabled.

### 3) Intermittent device resets under load
1. Inspect AER logs for non-fatal/fatal patterns.
2. Correlate with thermal/power windows and cable/riser conditions.
3. If persistent, isolate endpoint/switch and test slot migration.

### 4) CXL memory expansion appears but latency spikes
1. Confirm NUMA exposure and placement policy.
2. Keep latency-sensitive allocations on local DRAM.
3. Use expanded memory for capacity-tier workloads tolerant of higher access latency.

### 5) NVMe + NIC contention under shared PCIe switch
1. Map endpoints under switch and identify upstream width.
2. Measure concurrent throughput and tail latency.
3. Rebalance device placement across root complexes where possible.

## Observability
Core topology and link-state commands:

```bash
lspci -tv
lspci -vv -s <BDF>
setpci -s <BDF> CAP_EXP+12.w
cat /sys/bus/pci/devices/<BDF>/current_link_speed
cat /sys/bus/pci/devices/<BDF>/current_link_width
cat /sys/bus/pci/devices/<BDF>/numa_node
nvidia-smi topo -m
nvidia-smi nvlink --status
```

Error and health visibility:

```bash
dmesg | grep -i 'aer\|pcie'
journalctl -k | grep -i -E 'aer|pcie|nvlink'
rasdaemon --show-events | grep -i -E 'pcie|aer|mce'
```

What to baseline:

1. link width/speed for every critical endpoint
2. AER error rates (correctable trend, non-fatal/fatal events)
3. GPU-GPU and GPU-NIC topology consistency across fleet
4. NUMA locality compliance for GPU/NIC processes and IRQs

## References
- PCI Express Base Specifications (PCI-SIG): https://pcisig.com/specifications
- CXL Specifications (CXL Consortium): https://www.computeexpresslink.org/
- NVIDIA NVLink overview: https://www.nvidia.com/en-us/data-center/nvlink/
- NVIDIA NVSwitch architecture overview: https://resources.nvidia.com/en-us-tensor-core/nvidia-nvswitch-technology-overview
- NVIDIA GPUDirect RDMA documentation: https://docs.nvidia.com/cuda/gpudirect-rdma/
- Linux PCIe AER documentation: https://docs.kernel.org/PCI/pcieaer-howto.html
- `lspci(8)` man page: https://man7.org/linux/man-pages/man8/lspci.8.html
- `setpci(8)` man page: https://man7.org/linux/man-pages/man8/setpci.8.html
- NVIDIA `nvidia-smi` documentation (topology/NVLink commands): https://docs.nvidia.com/deploy/nvidia-smi/index.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from PCIe and Interconnects on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where PCIe and Interconnects is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where PCIe and Interconnects is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
