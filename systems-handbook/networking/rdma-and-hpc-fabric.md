---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - networking/foundations.md
---

# RDMA and HPC Fabric

## Key Questions
Questions this page equips you to answer:

1. RoCEv2 AllReduce throughput is 40% of peak on a 400GbE fabric. `ethtool -S` shows high CNP received count. What does this indicate and how do you diagnose whether DCQCN is converging correctly?
2. A GPU node's NIC is connected to a different PCIe root complex than its GPUs. How does this affect GPUDirect RDMA performance and what is the symptom in NCCL profiling?
3. A 1024-GPU training job hangs after 2 hours. NCCL logs show one rank stopped making progress. InfiniBand counters show elevated symbol errors on one port. Walk through the failure chain.
4. What is a PFC deadlock and how can it occur in a RoCEv2 fabric? What configuration prevents it?
5. Subnet manager restarts on the InfiniBand fabric while training jobs are running. What happens during the restart window?
6. How do you measure the effective all-to-all bandwidth of a 64-node InfiniBand fat-tree fabric? What output should you expect at ideal vs degraded performance?

## Mental Model

RDMA is a protocol that lets a NIC transfer data directly to and from application memory — bypassing the CPU and OS kernel. In a GPU training cluster, this means gradient data moves from GPU HBM → PCIe → NIC → wire → remote NIC → PCIe → remote GPU HBM without any CPU copying or kernel scheduling. The result is latency of 1–3 µs and bandwidth utilization above 90% of the wire rate.

The core tradeoff: RDMA's performance depends on the fabric being **lossless**. InfiniBand is natively lossless. Ethernet is not — RoCEv2 imposes lossless semantics on Ethernet through flow control mechanisms that are complex to configure and operationally fragile.

Key principle: **a single misconfigured switch port in a RoCEv2 fabric can break the lossless guarantee for all RC flows traversing that path**, causing retransmit storms and throughput collapse that looks like a slow NIC or slow GPU.

## Control Flow / Architecture

### Data path: GPU-to-GPU collective over RDMA

1. NCCL invokes an AllReduce on the CUDA stream.
2. NCCL posts a send work request (WR) to the NIC's send queue via `ibv_post_send`.
3. The NIC reads the source tensor from GPU HBM via GPUDirect RDMA (PCIe DMA, no CPU involvement).
4. The NIC packetizes and transmits over InfiniBand or RoCEv2.
5. The remote NIC receives packets, checks completion, DMAs directly to the destination GPU HBM.
6. A completion queue entry (CQE) is posted to notify NCCL the transfer is done.
7. NCCL proceeds to the next ring step.

### Queue pair model

Every RDMA connection is a **queue pair (QP)**: a send queue (SQ) and receive queue (RQ). Operations are posted as work requests (WRs) to the SQ; completions arrive in a shared completion queue (CQ). Reliable Connected (RC) transport creates one QP per peer connection. For a 256-GPU job with RC transport: each rank maintains 255 QPs, and the fabric must handle `256 × 255 = 65,280` QPs total.

## Internal Mechanics

### 1. RDMA transport types

| Transport | Delivery | Ordering | Retransmit | Use case |
|---|---|---|---|---|
| RC (Reliable Connected) | Guaranteed | Ordered | Yes | NCCL AllReduce, general RDMA |
| UC (Unreliable Connected) | Not guaranteed | Ordered | No | Rare; specific low-latency paths |
| UD (Unreliable Datagram) | Not guaranteed | Not ordered | No | Multicast, NCCL broadcast at small scale |
| RD (Reliable Datagram) | Guaranteed | Not ordered | Yes | Rarely used |

**RC transport for NCCL**: NCCL primarily uses RC. RC guarantees exactly-once delivery and ordering — essential for gradient correctness. The cost: RC requires a persistent QP per peer, and retransmits on packet loss cause throughput collapse because the entire flow waits for the lost packet.

**Why RC cannot tolerate packet loss**: when an RC flow loses a packet, the receiver stops consuming subsequent packets (they're out of order). The sender retransmits, but meanwhile the receive buffer is full. If the fabric is not lossless, one packet loss on one rank causes that rank's NIC to stall, which blocks the AllReduce collective for all other ranks.

### 2. InfiniBand architecture

**Subnet manager (SM)**: the centralized control plane. Assigns Local IDs (LIDs) to all ports, computes path tables, and programs forwarding tables in all switches. OpenSM is the common open-source implementation. Without a running SM, no new connections can be established (existing connections continue).

**SM restart impact**: during restart (typically 5–30 seconds), the fabric continues forwarding on cached path tables. New QP connections cannot be established because LID assignment is unavailable. Running training jobs with established QPs are unaffected. A job that crashes and restarts mid-SM-restart will hang trying to connect.

**HCA (Host Channel Adapter)**: the IB NIC equivalent. Mellanox/NVIDIA ConnectX series (ConnectX-6, ConnectX-7) are the standard in GPU clusters. Each HCA port provides a RDMA endpoint.

**Fat-tree topology**: most common for HPC/AI clusters. N-port switches at spine, aggregation, and leaf layers. Provides multiple equal-cost paths between any two servers. Adaptive routing per-packet or per-flow exploits this path diversity for load balancing. With k-port switches: a k/2-ary fat tree supports `k³/4` servers at full bisection bandwidth.

**Dragonfly topology**: used at very large scale (1000+ nodes). Each group of switches is fully connected internally; groups connect to other groups via limited inter-group links. Lower cost per port than fat-tree but lower bisection bandwidth for adversarial traffic patterns.

### 3. RoCEv2 and lossless Ethernet

RoCEv2 carries InfiniBand transport semantics (RC/UD) over UDP/IP/Ethernet. Standard Ethernet drops packets under congestion. RC transport cannot survive packet drops without retransmit storms. Therefore, RoCEv2 requires **lossless Ethernet** on all paths between RDMA endpoints.

Two mechanisms provide lossless semantics:

**PFC (Priority Flow Control — 802.1Qbb)**:
- Switches send PAUSE frames to upstream ports when their ingress buffer for a given priority class exceeds a threshold.
- The upstream device (NIC or switch) stops sending on that priority class.
- Prevents drops by backpressuring the sender before the buffer overflows.
- Risk: pause frames propagate upstream. If multiple flows are paused simultaneously through a shared link, **head-of-line blocking** can cascade into a **PFC deadlock**.

**PFC deadlock**: a circular dependency of pause frames. Example: switch A is pausing switch B; switch B is pausing switch C; switch C is pausing switch A. All three are stuck waiting for each other to unpause. The fabric is frozen for all affected flows. Detection: `ethtool -S <nic> | grep pause_tx` — if pause TX count is growing rapidly and throughput is near zero, a deadlock is likely.

**ECN (Explicit Congestion Notification)**:
- Congested switches mark packets with a CE (Congestion Experienced) codepoint instead of dropping them.
- The receiver detects CE marks and sends a **Congestion Notification Packet (CNP)** back to the sender.
- The sender's NIC reduces its send rate on receiving a CNP.
- ECN acts as an early warning system that reduces flow rates before PFC kicks in.

### 4. DCQCN mechanics

DCQCN (Data Center Quantized Congestion Notification) is the reaction algorithm at the NIC for ECN marks. It prevents queue buildup by rate-limiting flows proactively.

**Algorithm**:
1. Receiver detects CE-marked packets → sends CNP at up to 1 CNP per RTT.
2. Sender NIC receives CNP → multiplicatively decreases send rate: `new_rate = current_rate × (1 - α/2)` where α is the fraction of recent packets that were CE-marked.
3. Sender waits `rp_timer` interval → probes by additively increasing rate.
4. If no CNPs received for a period → increases rate aggressively.

**Key parameters (Mellanox/NVIDIA NIC)**:

| Parameter | Default | Effect |
|---|---|---|
| `rp_timer` | 300 µs | How often sender probes to increase rate after decrease |
| `rp_min_dec_fac` | 50% | Minimum multiplicative decrease factor |
| `rp_clamp_thr` | 0 | Minimum rate floor |
| `cnp_dscp` | 48 | DSCP value for CNP packets |
| `dcqcn_enable` | 1 | Enable/disable DCQCN |

**High CNP count with low throughput**: if `ethtool -S ens1f0 | grep cnp_rx` is high, the receiver is seeing many ECN marks. This means the fabric is congested. If throughput is still low despite CNP-driven rate reduction, DCQCN is not converging — possible causes:
- `rp_timer` too long: sender probes too infrequently and oscillates around a low rate.
- `min_rate` set too low: flows bottomed out at floor, not recovering.
- PFC and ECN thresholds misconfigured: PFC kicks in before ECN, masking the congestion signal.
- Incast: many-to-one traffic pattern (many senders to one receiver) overwhelms the switch buffer faster than ECN marks can propagate to all senders.

### 5. GPUDirect RDMA

GPUDirect RDMA allows a NIC to DMA directly to/from GPU HBM memory without staging through CPU DRAM.

**How it works**:
1. The GPU driver registers a memory region (MR) in GPU HBM with the RDMA stack.
2. The NIC receives the bus address of this HBM region.
3. On a receive operation, the NIC DMAs incoming data directly to that HBM address over PCIe.
4. No CPU copy; no DRAM staging.

**PCIe topology requirement**: for GPUDirect RDMA to work at full bandwidth, the GPU and NIC must be on the same PCIe root complex (or NVLink domain on NVSwitch systems). If they are on different root complexes, all DMA traffic must cross the CPU interconnect (QPI/UPI), adding latency and halving effective bandwidth.

**Symptom of wrong topology in NCCL profiling**:
- `nvidia-smi topo -m` shows the GPU-to-NIC relationship as `SYS` (crosses CPU socket) instead of `PIX` or `NV#`.
- NCCL `NET` transport shows ~50% of expected bandwidth.
- CPU utilization is elevated during collectives (memory copies going through CPU DRAM).

**Diagnosis**:
```bash
nvidia-smi topo -m  # look for GPU0↔mlx5_0 relationship
# Good: PIX (same PCIe root) or NV# (NVLink)
# Bad:  SYS (crosses CPU socket boundary)
```

### 6. HPC fabric failure modes

**Link flap (CRC errors)**:
- Transient CRC errors cause the link to retrain (go down and come back up).
- During retraining, all QPs using that path experience packet loss → RC retransmits.
- Symptom: training throughput drops 20–80% intermittently; IB counter `PortRcvErrors` rising.
- Detection: `perfquery -x 0 <port>` — `SymbolErrorCounter` > 0 is a warning; rapidly increasing = active link flap.

**Switch failure (partial partition)**:
- One switch fails → all paths through that switch are unavailable.
- Fat-tree adaptive routing re-routes around the failed switch to remaining paths.
- Throughput may drop by the fraction of paths lost (typically 12–25% per failed spine switch in a 3-tier fat-tree).
- Symptom: some rank pairs show reduced bandwidth; overall collective throughput degraded but not hung.

**PFC storm**:
- Pause frames propagate across the fabric faster than they can be cleared.
- Throughput collapses to near zero for affected priority class.
- All training ranks see collective timeouts simultaneously (unlike a straggler, which affects one rank).

**Lossless guarantee broken**:
- A single switch port with PFC disabled, or misconfigured DSCP-to-priority mapping, breaks lossless for all RC flows through that path.
- The RC flow loses a packet, enters retransmit, and throughput of that rank collapses.
- Other ranks wait for the slow rank at the AllReduce barrier.
- The symptom looks like a straggler, not a network issue.

### 7. Fabric observability

**InfiniBand counters** (via `perfquery`):

```bash
# Per-port error counters
perfquery -x 0 1    # HCA port 1
# Key fields:
#   SymbolErrorCounter    → transient link errors; >0 is notable, rapidly rising = active problem
#   LinkErrorRecoveryCounter → link retrains; each increment = a link flap
#   PortRcvErrors          → packets dropped at receiver
#   PortXmitDiscards       → packets dropped at transmitter (buffer overflow)
#   ExcessiveBufferOverrunErrors → severe congestion

# Fabric-wide counter sweep (requires subnet access)
ibqueryerrors -r  # report errors across all ports
```

**RoCEv2 counters** (via `ethtool`):

```bash
ethtool -S <interface> | grep -E "cnp|ecn|pfc|pause"
# cnp_sent:      CNPs sent (this host received ECN-marked packets and notified senders)
# cnp_ignored:   CNPs that arrived but DCQCN was not active
# rx_prio0_pause: PFC pause frames received on priority 0
# tx_prio0_pause: PFC pause frames sent on priority 0
```

**NCCL test for fabric health**:
```bash
# All-to-all bandwidth across all nodes (reveals load imbalance and bad paths)
all_reduce_perf -b 1G -e 1G -f 2 -g 8 -n 20

# Point-to-point between suspect node pairs
ib_write_bw -d mlx5_0 <remote_ip>   # on receiver
ib_write_bw -d mlx5_0 <remote_ip>   # on sender
```

**Expected at ideal vs degraded**:
- Ideal: `all_reduce_perf` bus bandwidth >85% of peak; `ib_write_bw` >90% of link rate.
- Degraded (1 bad link): bus bandwidth drops 10–40%; per-flow test to the affected node shows ~half expected bandwidth.
- Degraded (PFC storm): bus bandwidth near zero; `tx_prio_pause` count rising rapidly on all nodes.

## Operational Relevance

- **Test the fabric before every large training run**: `all_reduce_perf` at the planned world size and tensor size. Baseline deviations > 15% predict training job degradation.
- **Monitor IB port error counters continuously**: alert on `SymbolErrorCounter` growing > 10/minute. This predicts link failure 1–24 hours before the link goes fully down.
- **Verify PCIe topology on all GPU nodes**: `nvidia-smi topo -m` should show `PIX` or `NV#` between each GPU and its NIC. `SYS` is a misconfiguration that halves RDMA throughput.
- **Document DCQCN parameters as infrastructure config**: changes to `rp_timer`, ECN thresholds, or PFC priority mappings on any switch silently degrade collective performance. Treat fabric config as versioned infrastructure.
- **Disable PFC on non-RDMA traffic classes**: PFC should only be enabled for the DSCP/priority class carrying RDMA traffic. PFC on general traffic classes is a PFC storm vector.

## Debugging / Failure Scenarios

### Scenario: RoCEv2 AllReduce at 40% of peak, high CNP count

1. Confirm CNP rate: `ethtool -S <nic> | grep cnp_rx`. High count = ECN marks are reaching this host.
2. Identify which flows are congested: `ss -ti` to check retransmit counters; or use `tcpdump -i <nic> -c 1000 'ip[1] & 0x03 == 0x03'` to capture CE-marked packets.
3. Check if PFC is also active: `ethtool -S <nic> | grep pfc`. If PFC and ECN are both firing, the fabric is congested beyond what ECN alone can handle.
4. Check for incast: multiple senders to one receiver at the same step. Verify traffic matrix with `ib_write_bw` pairwise tests.
5. Check DCQCN `rp_timer`: if > 1ms, rate recovery is slow. Try halving it.
6. Check switch buffer occupancy (vendor tools): if buffers are at 100%, ECN marks are arriving too late to prevent drops.

### Scenario: Training hang, one rank slow, elevated symbol errors

1. Identify the slow rank: per-rank barrier timing shows one rank consistently late.
2. Map rank to physical node: check `MASTER_ADDR`/rank-to-host mapping in job config.
3. Check IB counters on that node's HCA port: `perfquery -x 0 1 | grep -E "Symbol|Recovery"`.
4. If `LinkErrorRecoveryCounter` is non-zero and growing: the link is flapping. The RC QP is retransmitting on every flap.
5. Check the cable and transceiver on that port: `ibstat | grep "Physical state"` — anything other than `Polling` or `LinkUp` indicates the physical layer is unstable.
6. Remediate: drain the node (`drain_node.sh <hostname>`), replace the cable/transceiver, re-run fabric diagnostics.

### Scenario: PFC deadlock suspected

1. Check pause frame counters: `ethtool -S <nic> | grep pause` on all nodes. If all nodes show high `rx_pause` and `tx_pause` with throughput near zero: PFC deadlock.
2. Identify the cycle: which switch ports are sending and receiving pauses simultaneously? Requires switch SNMP/CLI access.
3. Short-term: restart affected switch ports (`shutdown` / `no shutdown` on the paused port) to break the deadlock. Training job will fail but other jobs recover.
4. Long-term: enable **watchdog timers** on switch PFC (most vendors support a PFC watchdog that automatically breaks deadlocks after a configurable timeout). Enable **DCQCN** to reduce queue occupancy before PFC triggers.

## Observability

- **IB symbol errors per port per minute**: alert on > 10/minute; critical at > 100/minute.
- **Link recovery counter**: any increment is notable; alert on > 0 in a 5-minute window.
- **CNP rate per NIC**: high CNP rate indicates fabric congestion; alert if CNP rate > 1% of packet rate.
- **PFC pause frame rate**: alert on any sustained pause frame activity (should be near zero in a well-tuned fabric).
- **All-reduce bandwidth regression**: run `all_reduce_perf` daily; alert if bus bandwidth drops > 10% from baseline.
- **GPUDirect RDMA errors**: `nvidia-smi nvlink -e` and DCGM `DCGM_FI_DEV_NVLINK_BANDWIDTH_TOTAL` — alert on errors or bandwidth drops.

## References
- NVIDIA/Mellanox InfiniBand Architecture Specification.
- RoCEv2 specification (InfiniBand Trade Association).
- Zhu et al. "DCQCN: Congestion Control for Large-Scale RDMA Deployments". SIGCOMM 2015.
- NVIDIA GPUDirect RDMA documentation (docs.nvidia.com).
- Mellanox `perfquery` and UFM documentation.
- NCCL InfiniBand tuning guide (github.com/NVIDIA/nccl).

## Labs
- [rdma-bandwidth-lab.md](labs/rdma-bandwidth-lab.md)
- [tcp-retransmit-lab.md](labs/tcp-retransmit-lab.md)
- [mtu-blackhole-drill.md](labs/mtu-blackhole-drill.md)

Relevant lab: `rdma-bandwidth-lab.md` — benchmark RDMA send/write bandwidth at message sizes 64B–4MB using `ib_write_bw`; identify the latency-bound vs bandwidth-bound transition.

Related pages:
- [infiniband-and-roce-operations.md](./infiniband-and-roce-operations.md)
- [../compute-platforms/ucx-gpudirect-and-userspace-comms.md](../compute-platforms/ucx-gpudirect-and-userspace-comms.md)

Relevant lab: `rdma-bandwidth-lab.md` — benchmark RDMA send/write bandwidth at message sizes 64B–4MB using `ib_write_bw`; identify the latency-bound vs bandwidth-bound transition.
