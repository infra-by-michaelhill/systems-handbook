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

# Network Stack Internals

## Key Questions
Questions this page equips you to answer:

1. Walk through the receive path of a TCP packet from NIC DMA to userspace `recv()` and identify the main CPU cost centers.
2. Why can one overloaded CPU become a network bottleneck even on a multi-queue NIC, and how do RPS/RFS change that behavior?
3. When does `skb_clone()` avoid copies, and when does `skb_cow()` force copy-on-write that increases latency?
4. Why does `SO_RCVBUF` tuning directly impact high-BDP WAN throughput, and how does kernel autotuning interact with manual limits?
5. How do SYN queue pressure and accept queue pressure fail differently, and which counters distinguish them?
6. Why does `SO_REUSEPORT` improve accept scalability, and when do you need `BPF_PROG_TYPE_SK_REUSEPORT` for custom distribution?
7. How do GRO, TSO, and GSO reduce per-packet overhead at different pipeline stages?
8. When should packet policy live in netfilter/nftables versus tc/XDP versus full bypass (DPDK/AF_XDP)?
9. How do conntrack and large rulesets impact tail latency on busy gateways?
10. Which node-level metrics quickly separate NIC drops, softirq backlog, socket pressure, and TCP retransmission problems?

## Mental Model
Linux networking is a staged pipeline with explicit ownership boundaries:

1. NIC + driver move packets using DMA rings.
2. Softirq/NAPI code converts NIC work into kernel packet objects (`sk_buff`) and protocol processing.
3. Transport and socket layers manage flow control, retransmission, and buffering.
4. Queueing/policy layers (netfilter, tc, XDP, qdiscs) shape, filter, and steer traffic.
5. Userspace consumes/produces data via sockets, with optional bypass paths for extreme rates.

Operationally, packet drops and latency spikes usually come from overload at one stage (RX ring, softnet backlog, conntrack table, qdisc queue, socket buffers), not from "the network" as a whole.

## Control Flow / Architecture
Receive path (simplified):

1. NIC receives frame and DMAs it into RX ring memory.
2. Driver schedules packet processing:
   - Legacy interrupt-heavy path (`netif_rx`) for immediate handoff.
   - NAPI poll path (preferred) for batched processing under load.
3. Packet may be handled by XDP before `sk_buff` allocation.
4. Driver builds/attaches `sk_buff`, optional GRO coalescing happens.
5. `netif_receive_skb()` dispatches by protocol.
6. IPv4 path: `ip_rcv()` -> `tcp_v4_rcv()` (or UDP/other handlers).
7. Socket receive queue is filled; process wakes and calls `recv()`.

Transmit path (simplified):

1. Application `send()`/`write()` enters `tcp_sendmsg()`.
2. TCP builds segments and applies congestion/window logic.
3. IP output path handles routing/headers.
4. `dev_queue_xmit()` enqueues to qdisc/driver TX queue.
5. NIC transmits frames, possibly using TSO offload.

## Internal Mechanics
### 1) `sk_buff` (`skb`)
`sk_buff` is the kernel's packet descriptor. It tracks metadata and references packet bytes (not always a flat copy).

Key fields to reason about:

- `head`, `data`, `tail`, `end`: pointer bounds for buffer headroom/payload/tailroom.
- `len`: logical packet length.
- `protocol`: L3 protocol (`ETH_P_IP`, etc.).
- `dev`: associated `net_device`.
- `cb[48]`: per-layer control scratchpad reused by subsystems.

Non-linear payloads:

- Large packets can be represented as fragments (`skb_frag_t`) pointing to page fragments.
- Enables scatter-gather DMA and reduces copy cost.

Copy behavior:

- `skb_clone()`: clones metadata and shares underlying data pages (refcounted).
- `skb_copy()`: deep copy of data + metadata.
- `skb_cow()`: copy-on-write when a shared skb must be modified.

Zero-copy direction:

- RX: NIC DMA writes into memory pages; skb references those pages.
- TX: with offloads/zero-copy APIs, kernel can reference user or page-backed buffers instead of copying each packet payload.

### 2) Receive path details (NAPI, GRO, steering, XDP)
NAPI:

- Under load, driver disables frequent interrupts and uses `poll()` budgeted loops.
- Batch processing reduces interrupt storms and cache thrash.
- `netif_rx` path exists, but modern high-rate drivers are primarily NAPI-driven.
- Common poll budgets are intentionally finite. A NAPI poll weight of `64` packets and a host-wide `net.core.netdev_budget` around `300` packets per softirq cycle are common anchor values. Repeated budget exhaustion raises latency before the link itself is saturated.

Ring-size intuition:

- NIC RX/TX rings are often configured in the `256-4096` entry range
- too small and bursts overflow the ring
- too large and latency-sensitive traffic can sit behind oversized batches

GRO (Generic Receive Offload):

- Coalesces packets from same flow before upper-layer processing.
- Cuts per-packet overhead (fewer protocol traversals/allocations).
- Increases burst size delivered upward, which can affect latency under some workloads.

Steering:

- RPS (Receive Packet Steering): hashes flows and enqueues processing on selected CPUs.
- RFS (Receive Flow Steering): tries to align packet processing with CPU where consuming app thread runs.
- Useful when hardware RSS alone does not align flow-to-core locality.

Critical call chain:

- `netif_receive_skb()` -> `ip_rcv()` -> `tcp_v4_rcv()` -> socket queue.

XDP placement:

- XDP hook runs before skb allocation in driver path.
- Best for early drop/redirect and high-rate filtering.

### 3) Transmit path details (TSO/GSO)
Transmit chain:

- `send()` -> `tcp_sendmsg()` -> TCP segmentation logic -> `ip_output()` -> `dev_queue_xmit()` -> NIC driver.

Offload behavior:

- TSO (TCP Segmentation Offload): stack hands large segments to NIC; NIC emits MTU-sized frames.
- GSO (Generic Segmentation Offload): software fallback when NIC lacks TSO capability.

Why this matters:

- Fewer packets through expensive stack layers means lower CPU/pps overhead.
- Misconfigured/off-disabled offloads can cause sudden CPU spikes at same throughput.

### 4) Socket buffers and throughput math
Socket memory knobs:

```bash
cat /proc/sys/net/core/rmem_default
cat /proc/sys/net/core/rmem_max
cat /proc/sys/net/core/wmem_default
cat /proc/sys/net/core/wmem_max
cat /proc/sys/net/ipv4/tcp_rmem
cat /proc/sys/net/ipv4/tcp_wmem
```

Semantics:

- `setsockopt(SO_RCVBUF/SO_SNDBUF)` user value is internally doubled by kernel bookkeeping/accounting rules.
- TCP autotuning expands buffers within min/default/max (`tcp_rmem`, `tcp_wmem`) based on RTT and bandwidth signals.

Practical defaults to remember:

- `net.core.rmem_default` is often around `208 KiB`
- tuned `rmem_max` and `wmem_max` values are often in the multi-megabyte range

Capacity rule:

- Required buffer is approximately BDP (`bandwidth * RTT`).
- If socket windows are below BDP, throughput is capped even when link capacity is available.

### 5) TCP kernel behavior: queues, states, and controls
State machine includes:

- `LISTEN`, `SYN_SENT`, `SYN_RECV`, `ESTABLISHED`, `FIN_WAIT1`, `FIN_WAIT2`, `CLOSE_WAIT`, `CLOSING`, `LAST_ACK`, `TIME_WAIT`, `CLOSED`.

Listen path internals:

- SYN queue: half-open handshakes.
- Accept queue: fully established connections pending `accept()`.
- `listen(backlog)` and kernel caps determine effective queue depth.

SYN flood controls:

```bash
cat /proc/sys/net/ipv4/tcp_syncookies
```

TIME_WAIT:

- Holds closed connection tuple for around 2*MSL to prevent delayed-packet confusion.
- `SO_REUSEADDR` and `tcp_tw_reuse` change reuse behavior, but aggressive tuning can break assumptions in NAT/load-balanced environments.

Congestion control:

```bash
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_available_congestion_control
```

- CUBIC is common default; BBR and Reno are alternatives depending on path characteristics.

Nagle:

- Nagle coalesces small sends to reduce tiny-packet overhead.
- `TCP_NODELAY` disables it for latency-sensitive RPC/market-data style traffic.

### 6) Netfilter and nftables
Netfilter hook points:

- `PREROUTING`, `INPUT`, `FORWARD`, `OUTPUT`, `POSTROUTING`.

iptables vs nftables:

- iptables: legacy rule chains and match/target model.
- nftables: unified ruleset model with sets/maps plus an internal expression VM/JIT path, with better rule management and scaling characteristics.

Conntrack/NAT:

- Conntrack tracks flow state; table pressure causes drops and latency spikes.
- Sizing knob:

```bash
cat /proc/sys/net/netfilter/nf_conntrack_max
```

- NAT operations (`SNAT`, `DNAT`, `MASQUERADE`) are netfilter transformations over tracked flows.

Performance note:

- Long linear rulesets or overloaded conntrack can dominate CPU in busy gateways.
- For very high packet rates, move simple early policy to XDP/tc where possible.

### 7) Traffic Control (`tc`)
qdiscs and their role:

- `pfifo_fast`: historical default FIFO behavior.
- `fq` / `fq_codel`: fairness + queue management (common modern defaults vary by distro/kernel).
- `htb`: hierarchical shaping.
- `tbf`: token-bucket rate limiting.

Basic operations:

```bash
# Fair queue default
tc qdisc add dev eth0 root fq
# or fq_codel
tc qdisc add dev eth0 root fq_codel

# HTB shaping + class + filter example
tc qdisc add dev eth0 root handle 1: htb default 10
tc class add dev eth0 parent 1: classid 1:10 htb rate 5gbit ceil 5gbit
tc filter add dev eth0 protocol ip parent 1: prio 1 u32 match ip dport 443 0xffff flowid 1:10
```

`tc` supports shaping, policing, and classification chains (`tc class add`, `tc filter add`).

eBPF in tc:

- `cls_bpf` filters can classify, drop, rewrite, or redirect packets at ingress/egress qdisc hooks.

### 8) `SO_REUSEPORT`
`SO_REUSEPORT` lets multiple sockets bind the same `ip:port`.

Benefits:

- Kernel hashes incoming flows across listener sockets.
- Reduces accept lock contention in multi-thread/multi-process servers.
- Improves cache locality when each worker owns its socket.

Advanced:

- `BPF_PROG_TYPE_SK_REUSEPORT` can override default hash distribution for custom steering (for example, tenant-aware or CPU-aware selection).

### 9) Kernel bypass and selective bypass
DPDK:

- User-space drivers via UIO/VFIO, hugepages for mbufs, polling loop design.
- Avoids kernel network stack entirely for max packet rate and deterministic latency.
- Common in telecom, HFT, and high-throughput edge systems.

XDP and AF_XDP:

- XDP keeps processing in kernel driver path with low overhead.
- AF_XDP redirects selected flows to user-space sockets for targeted bypass without full DPDK architecture.

RDMA:

- RDMA NICs provide remote memory access with minimal CPU and kernel networking path involvement.
- Widely used in HPC and high-performance storage fabrics.

## Operational Relevance
- AI/GPU clusters: network microbursts and retransmits can look like storage or scheduler stalls at job level; stack-level counters disambiguate quickly.
- HPC and quant: tail latency is often dominated by queueing/softirq/core-locality effects, not link bandwidth.
- Distributed control planes: conntrack or nftables mis-sizing can fail entire clusters under rolling deploy spikes.
- Multi-tenant environments: steering (`RSS/RPS/RFS/SO_REUSEPORT`) and qdisc policy determine whether one noisy flow degrades all tenants.

## Debugging / Failure Scenarios
### 1) High packet drops on one node
Goal: identify whether drops happen at NIC, softnet backlog, qdisc, or TCP retransmit layer.

```bash
ip -s link
ethtool -S eth0
cat /proc/net/softnet_stat
ss -s
netstat -s
tc -s qdisc show dev eth0
```

Interpretation shortcuts:

- NIC RX drop/error counters rising: ring size/driver/NIC issue.
- `softnet_stat` drops/time_squeeze rising: CPU softirq saturation.
- qdisc drops rising: egress queue pressure/shaping mismatch.
- TCP retransmits rising with low drops: congestion/path quality issue.
- `rx_missed_errors > 0` or similar ring-overflow counters in `ethtool -S` usually mean the NIC/driver could not drain RX rings fast enough, not that the upstream network is inherently lossy.

### 2) Service accepts slowly under connection storms
Goal: determine queue pressure and listener scaling issues.

```bash
ss -lntp
ss -s
sysctl net.core.somaxconn
sysctl net.ipv4.tcp_max_syn_backlog
```

Actions:

- Validate app `listen(backlog)` vs kernel caps.
- Enable/tune `SO_REUSEPORT` with one listener per worker/core.
- Evaluate SYN cookie behavior during spikes.

### 3) Throughput lower than line rate on long-RTT links
Goal: test if socket/window sizing is below BDP.

```bash
sysctl net.ipv4.tcp_rmem
sysctl net.ipv4.tcp_wmem
sysctl net.core.rmem_max
sysctl net.core.wmem_max
ss -ti dst <peer_ip>
```

If cwnd/windows are capped below BDP, raise limits and retest.

### 4) Firewall path consumes too much CPU
Goal: isolate packet filtering and conntrack overhead.

```bash
nft list ruleset
cat /proc/sys/net/netfilter/nf_conntrack_max
cat /proc/sys/net/netfilter/nf_conntrack_count
perf top -a
```

If hot functions are conntrack or rule traversal, reduce rule depth, aggregate with sets/maps, or move early-drop logic to XDP/tc.

## Observability
Core commands:

```bash
ss -tulpen             # socket state
ss -s                  # summary stats
netstat -s             # protocol statistics (TCP errors, retransmits)
ip -s link             # NIC packet/error counters
ethtool -g eth0        # ring sizes
ethtool -l eth0        # RSS queue count
ethtool -S eth0        # NIC driver statistics
cat /proc/net/dev      # per-interface stats
cat /proc/net/sockstat # socket usage summary
tc -s qdisc show       # qdisc stats (dropped, overlimits)
cat /proc/net/softnet_stat # per-CPU softirq stats (drops, throttled)
```

bpftrace examples:

```bash
# TCP retransmit events
bpftrace -e 'kprobe:tcp_retransmit_skb { @[comm] = count(); }'

# TCP drops
bpftrace -e 'kprobe:tcp_drop { @[comm] = count(); }'

# Approximate in-kernel RX-to-TCP processing latency
bpftrace -e '
kprobe:netif_receive_skb { @ts[arg0] = nsecs; }
kprobe:tcp_v4_rcv /@ts[arg0]/ {
  @lat_us = hist((nsecs - @ts[arg0]) / 1000);
  delete(@ts[arg0]);
}'

# Packet drops by callsite
bpftrace -e 'kprobe:kfree_skb_reason { @[kstack] = count(); }'
```

perf network tracepoints:

```bash
perf stat -a -e net:* -- sleep 10
```

Production telemetry to keep:

1. Per-interface drop/error rates and queue occupancy trends.
2. Softirq/CPU distribution and packet steering effectiveness.
3. Retransmit, RTT, cwnd, and out-of-order metrics per service tier.
4. Conntrack utilization and eviction/failure events.
5. qdisc backlog, overlimits, and drop counters.

## References
- Linux kernel networking docs index: https://docs.kernel.org/networking/index.html
- Linux kernel `sk_buff` docs: https://docs.kernel.org/networking/skbuff.html
- Linux networking scaling (RPS/RFS/XPS): https://docs.kernel.org/networking/scaling.html
- Linux NAPI docs: https://docs.kernel.org/networking/napi.html
- Linux XDP docs (example page): https://docs.kernel.org/networking/xdp-rx-metadata.html
- Brendan Gregg blog (network performance and tracing): https://www.brendangregg.com/blog/
- Cloudflare on `SO_REUSEPORT`: https://blog.cloudflare.com/the-sad-state-of-linux-socket-balancing/
- Cloudflare on TIME_WAIT/port reuse behavior: https://blog.cloudflare.com/how-to-stop-running-out-of-ephemeral-ports-and-start-to-love-long-lived-connections/
- DPDK project: https://www.dpdk.org/
- DPDK documentation: https://doc.dpdk.org/guides/
- Cilium BPF and XDP reference guide: https://docs.cilium.io/en/stable/reference-guides/bpf/#bpf-and-xdp-reference-guide
- LWN networking index: https://lwn.net/Kernel/Index/#Networking
- LWN article on NAPI/GRO-era scaling context: https://lwn.net/Articles/358910/
- Julia Evans networking posts: https://jvns.ca/categories/networking/
- Julia Evans networking zine: https://wizardzines.com/zines/networking/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Network Stack Internals on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Network Stack Internals is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Network Stack Internals is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
