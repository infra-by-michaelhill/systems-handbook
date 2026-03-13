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

# Network Hardware

## Key Questions
Questions this page equips you to answer:

1. An InfiniBand link shows rising symbol errors and retransmits. What sequence of physical, link, and fabric checks should you run first?
2. Why can RoCE throughput collapse even when NIC line rate and host CPU look healthy?
3. A training job saturates ~200 Gbps/node but scaling stalls. Is the bottleneck NIC queues, NCCL algorithm, or fabric bisection bandwidth?
4. How do RX/TX queue mapping, RSS hash policy, and IRQ affinity determine packet-processing scalability?
5. When does increasing NIC ring size reduce drops, and when does it only add queueing latency?
6. Why do one-sided RDMA operations reduce remote CPU load, and what visibility/ordering guarantees still matter?
7. When is SR-IOV the right choice over software vSwitch for VM/container data paths, and what are the operational constraints?
8. How do PFC and ECN/DCQCN interact, and how do misconfigurations produce head-of-line blocking or deadlock?
9. What workloads justify SmartNIC/DPU offload, and how do you separate host-CPU bottlenecks from network bottlenecks?
10. How does topology choice (fat-tree, dragonfly, rail-optimized) bound all-to-all collective throughput at cluster scale?

## Mental Model
Network hardware performance is the interaction of:

1. Endpoint data path efficiency (NIC queues, DMA, offloads, IRQ/NAPI behavior).
2. Transport semantics (TCP vs RDMA, loss recovery model, congestion control).
3. Fabric topology (oversubscription, hop count, and bisection bandwidth).

For AI/HPC systems, throughput collapse usually appears first in queueing and topology, not raw port speed. A 400 Gbps port does not guarantee 400 Gbps useful application throughput if queue mapping, congestion control, or fabric design is wrong.

## Control Flow / Architecture
Receive path (Ethernet/IP/TCP):

1. Driver posts RX descriptors in a ring.
2. NIC DMAs packets into host memory buffers.
3. NIC raises interrupt (or NAPI polling consumes budget).
4. Kernel network stack processes packets and delivers to sockets/userspace.

RDMA path (WRITE example):

1. Application posts Work Request (WR) to Send Queue in a Queue Pair (QP).
2. HCA/NIC fetches WR and performs DMA directly to remote registered memory.
3. Completion is written to Completion Queue (CQ).
4. Application polls CQ and advances pipeline.

Collective path (distributed training):

1. GPUs/NICs inject all-to-all traffic.
2. Traffic pattern stresses bisection links and congestion controls.
3. Effective throughput is bounded by the slowest queue/fabric segment in the communication graph.

## Internal Mechanics
### 1) NIC architecture
Receive and transmit data paths are queue-driven DMA pipelines.

RX path (mechanistic):

- descriptor ring in host memory advertises buffers
- NIC DMA engine writes packet payloads into those buffers
- interrupt/NAPI scheduling hands packets to kernel softirq path
- protocol stack (or XDP/DPDK fast path) consumes frames

Multi-queue NICs:

- modern NICs expose many RX/TX queue pairs.
- typical tuning model is one queue pair per CPU core (or per processing thread group).
- RSS (Receive Side Scaling) hashes flows to queues to avoid single-queue bottlenecks and reduce lock contention.

Common offloads:

- checksum offload (TX/RX)
- TSO (TCP Segmentation Offload)
- LRO (Large Receive Offload)
- GRO (Generic Receive Offload, in-kernel aggregation)

These reduce per-packet CPU overhead and improve throughput at high packet rates, but can mask packet-level timing detail during debugging.

Ring sizing:

- larger rings absorb bursts and reduce drop probability.
- larger rings also increase queueing delay and can create bufferbloat/tail-latency regressions.

Tuning:

```bash
ethtool -g eth0
ethtool -G eth0 rx 4096 tx 4096
```

### 2) RDMA (Remote Direct Memory Access)
RDMA enables direct memory movement between hosts with minimal CPU involvement on remote side.

Mechanism:

- application posts WR to a QP.
- NIC executes operation with DMA against registered memory regions.
- completions are posted into CQ for userspace polling.

Verbs API (vendor-neutral userspace interface):

- `ibv_post_send`
- `ibv_post_recv`
- `ibv_poll_cq`
- memory registration and QP state transitions through `libibverbs`.

Operation classes:

- RDMA WRITE: one-sided; remote CPU not on data path.
- RDMA READ: one-sided; remote CPU not on data path.
- SEND/RECV: two-sided; remote side posts receive buffers and is logically involved in message handling.

Transport options:

- InfiniBand (native)
- RoCE v1 (L2 Ethernet)
- RoCE v2 (UDP/IP over Ethernet)
- iWARP (TCP-based RDMA transport)

### 3) InfiniBand
InfiniBand is a full networking architecture independent of Ethernet.

Characteristics:

- native RDMA semantics in transport
- very low latency (often ~1-2 us class MPI ping-pong in tuned fabrics)
- high link rates (NDR 400 Gbps, XDR 800 Gbps class roadmaps)

Fabric control plane:

- Subnet Manager (SM) is required to assign LIDs, program routing, and manage path records.
- no healthy SM means no healthy production fabric.

Key hardware term:

- HCA (Host Channel Adapter): host-side InfiniBand interface (PCIe endpoint).

Common tooling:

- `ibstat` (port/link state)
- `ibv_devinfo` (capabilities)
- `perfquery` (port counters)
- `ibtracert` (path tracing)
- `ibdiagnet` (fabric diagnostics)

Typical use cases:

- MPI-heavy HPC applications
- NCCL-based AI training collectives
- NVMe-oF over RDMA fabrics

### 4) RoCE (RDMA over Converged Ethernet)
RoCE v2 carries InfiniBand transport headers over UDP/IP, so it can route across L3 Ethernet fabrics.

Key constraint:

- RDMA data path is highly sensitive to drops and queue buildup.
- practical RoCE deployments require near-lossless behavior via disciplined PFC/ECN/DCQCN tuning.

PFC (Priority Flow Control):

- per-priority pause frames prevent drop under congestion.
- must be configured consistently across NICs and every switch hop in path.

ECN + DCQCN:

- switches mark ECN when queues exceed thresholds.
- NIC rate control (DCQCN) backs off injection rate to stabilize queue depth.

Failure modes:

- mis-scoped PFC priorities cause head-of-line blocking.
- aggressive pause behavior can trigger PFC storms/deadlock.
- incorrect ECN thresholds create oscillation or standing queues.

### 5) SR-IOV (Single Root I/O Virtualization)
SR-IOV partitions one physical NIC interface into directly assignable virtual functions.

Objects:

- PF (Physical Function): full-management parent function.
- VF (Virtual Function): lightweight PCIe function with dedicated queues/interrupts for guest or container assignment.

Benefits:

- near-native packet path for VMs/containers
- avoids much of hypervisor/vSwitch data-plane overhead

Use cases:

- high-throughput VM networking
- RDMA/DPDK container workloads
- Kubernetes SR-IOV device plugin deployments

Limitations:

- finite VF count per PF (often 16-64 class, vendor-dependent)
- static assignment and migration complexity
- operational coupling between host lifecycle and VF provisioning

### 6) SmartNICs and DPUs
SmartNIC:

- NIC with onboard compute for programmable packet/data-plane processing.

DPU:

- SmartNIC-class device with substantial CPU cores, memory, and richer subsystem offloads.
- examples: NVIDIA BlueField, AMD Pensando, Marvell OCTEON families.

Offloaded functions:

- packet filtering and ACLs
- TLS/IPsec crypto
- L4/L7 load-balancing primitives
- OVS/SDN datapath acceleration
- storage services (for example NVMe-oF target)
- telemetry and security enforcement

Why this matters at 100 Gbps+:

- host CPUs become expensive control/data-plane bottlenecks.
- moving infra packet processing to DPU preserves host CPU for tenant/application work.

### 7) HPC network topologies
Fat-tree:

- leaf-spine hierarchy with equal uplink/downlink (non-blocking at 1:1).
- high bisection bandwidth, strong for all-to-all patterns.
- expensive in switch count, optics, and cabling at large scale.

Dragonfly:

- high-radix groups with dense local connectivity plus global inter-group links.
- reduces cable/switch footprint at very large scales.
- can introduce contention hot spots under adversarial traffic.

Rail-optimized AI topology:

- each GPU index across nodes maps to dedicated NIC/switch rails.
- collective traffic stays mostly within rail, reducing oversubscribed spine pressure.
- widely used in large AI training fabrics (for example DGX SuperPOD patterns).

Oversubscription:

- 1:1 non-blocking maximizes east-west throughput.
- 2:1 or 4:1 lowers cost but caps concurrent cross-rack collective bandwidth.

Collective implication:

- AllReduce/AllGather behave like structured all-to-all.
- bisection bandwidth and congestion behavior set practical scaling ceiling.

### 8) Built-in observability hooks
Hardware/network primitives to monitor continuously:

- per-queue drops and overrun counters
- pause/ECN counters for congestion diagnosis
- retransmit/error counters by port and lane
- link training/state transitions

Core commands:

```bash
ethtool -i eth0
ethtool -S eth0
ethtool -g eth0
ip -s link
ibstat
ibv_devinfo
perfquery -x 0 1
ibdiagnet --pc
mlnx_perf -i <IB device>
```

## Operational Relevance
- Distributed training performance is constrained by end-to-end communication graph efficiency, not just per-node GPU FLOPS.
- Misconfigured queue/RSS/IRQ affinity can burn host CPU and induce packet loss before links are saturated.
- RoCE deployments require coordinated host+switch tuning; network defaults are rarely sufficient.
- SmartNIC/DPU offload is often a capacity strategy: reclaim host cores while increasing deterministic network behavior.
- Fabric topology choices determine long-term cluster scaling efficiency and cost model.

## Debugging / Failure Scenarios
### 1) InfiniBand symbol errors rising on one link
1. Confirm physical layer state (`ibstat`, port width/speed transitions).
2. Inspect counters on both ends (`perfquery`) for symbol/link-down/recovery patterns.
3. Swap cable/transceiver/port to isolate optic vs port ASIC vs host HCA issue.
4. Re-run `ibdiagnet` and `ibtracert` to ensure routing/path health.

### 2) RoCE performance collapse with intermittent timeouts
1. Validate PFC priority mapping end-to-end (host NIC + every switch hop).
2. Check ECN marking thresholds and DCQCN response behavior.
3. Inspect pause storm indicators and head-of-line blocking symptoms.
4. Compare with controlled no-loss test traffic to isolate congestion-control misconfiguration.

### 3) Training job flat-lines at 200 Gbps/node
1. Verify NIC negotiated speed, PCIe width, and host NUMA affinity.
2. Measure per-queue utilization and drops (`ethtool -S` queue counters).
3. Profile NCCL algorithm/ring-tree choices and message size regime.
4. Evaluate topology oversubscription/bisection limits for current job placement.

### 4) VM/container networking consumes too much host CPU
1. Compare vSwitch path vs SR-IOV VF passthrough baseline.
2. Check offload enablement and per-queue interrupt distribution.
3. If policy/security path is dominant, evaluate SmartNIC/DPU offload placement.

### 5) Fabric health looks good but p99 latency regresses
1. Inspect ring sizes and queueing depth for bufferbloat effects.
2. Check interrupt moderation/coalescing settings.
3. Correlate with pause/ECN counters and application message pattern changes.

## Observability
High-signal command set for Ethernet/RDMA fabrics:

```bash
ethtool -i eth0                     # driver + firmware
ethtool -S eth0                     # per-queue drops/errors/offload counters
ethtool -g eth0                     # RX/TX ring sizes
ip -s link                          # interface-level packet/error/drop totals
ibstat                              # IB port state, speed, width
ibv_devinfo                         # RDMA device/QP/CQ capability envelope
perfquery -x 0 1                    # IB port counters (extended)
ibtracert <src_lid> <dst_lid>       # path trace through IB fabric
ibdiagnet --pc                      # fabric-wide diagnostics and counters
mlnx_perf -i <IB device>            # Mellanox/NVIDIA device performance counters
```

Additional checks commonly used in production:

```bash
cat /proc/interrupts | grep -E 'mlx|eth'
cat /proc/net/softnet_stat
nvidia-smi topo -m                  # GPU/NIC locality for training nodes
```

Interpretation notes:

- link utilization without queue/drop context is insufficient for diagnosis.
- pause counters + queue depth + tail latency together identify congestion-control issues.
- persistent corrected link errors often precede hard failures.

## References
- InfiniBand Architecture Specification (IBTA): https://www.infinibandta.org/ibta-specification/
- Linux RDMA/OFED kernel documentation: https://docs.kernel.org/infiniband/index.html
- NVIDIA NCCL documentation: https://docs.nvidia.com/deeplearning/nccl/
- RoCE v2 specification (IBTA supplement; see IBTA specification portal): https://www.infinibandta.org/ibta-specification/
- NVIDIA BlueField DPU documentation: https://docs.nvidia.com/networking/display/bluefielddpuoslatest
- Mellanox/NVIDIA OFED documentation: https://network.nvidia.com/products/infiniband-drivers/linux/mlnx_ofed/ and https://docs.nvidia.com/networking/display/mlnxofedv24101140lts
- Fat-tree topology paper: Al-Fares et al., "A Scalable, Commodity Data Center Network Architecture" (SIGCOMM 2008)
- Dragonfly topology paper: Kim et al., "Technology-Driven, Highly-Scalable Dragonfly Topology" (ISCA 2008); archival copy: https://www.osti.gov/servlets/purl/1507794

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Network Hardware on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Network Hardware is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Network Hardware is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
