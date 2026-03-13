---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - networking/foundations.md
---

# Network Reliability

## Key Questions
Questions this page equips you to answer:

1. A TCP connection completes handshake but large responses stall while small responses succeed. Is this PMTUD blackholing, and how do you prove it quickly?
2. High retransmits appear without interface CRC errors. Is this congestion at a remote queue or a local hardware fault?
3. Why can a network incident evade "up/down" monitoring while still crushing p99 latency?
4. How do you distinguish asymmetric routing from stateful firewall failure in under 10 minutes?
5. What signals separate a BGP control-plane flap from a data-plane black hole?
6. How do you detect one-directional loss when only one side reports symptoms?
7. When does retransmission behavior indicate incast-driven collapse versus random packet corruption?
8. Which counters confirm partial optical/NIC degradation before complete link failure?
9. How do you triage correlated failures when multiple services break after one routing or firmware event?
10. What is the minimum reliable workflow to move from symptom to root cause without making the outage worse?

## Mental Model
Network reliability failures are usually multi-layer interactions:

1. Physical/link issues (CRC, symbol errors, flap).
2. Forwarding/routing issues (wrong next-hop, withdraw lag, asymmetry).
3. Transport control effects (cwnd collapse, RTO storms, HOL blocking).
4. Middlebox state problems (NAT/conntrack/firewall path affinity).

The dangerous class is the gray failure: packets still move, but not predictably enough for application SLOs.

## Control Flow / Architecture
Failure propagation chain (typical):

1. Trigger event occurs (queue saturation, optics degradation, route change, firmware bug).
2. Packet loss/latency becomes flow-specific or direction-specific.
3. TCP/RDMA control loops react (retransmit, window reduction, timeout escalation).
4. Application sees retries/timeouts, often misattributed to service code.
5. Recovery depends on whether root cause is capacity, routing policy, or hardware quality.

Key point:

- identical symptoms at application layer (timeouts) can come from entirely different remediation paths.

## Internal Mechanics
### 1) Failure taxonomy
Hard failures:

- link down, interface admin-down, device unreachable, immediate connection refused.
- typically detectable by binary health checks.

Gray failures:

- partial loss, per-flow latency spikes, intermittent retransmits, asymmetric paths.
- often do not trigger simple "host up" monitoring.

Silent black holes:

- packets are forwarded into a path that drops without useful ICMP feedback.
- connection may appear established while data never arrives.

Correlated failures:

- one control/firmware/fabric event causes simultaneous faults across many nodes.
- examples: bad BGP policy push, optics batch failure, switch firmware regression.

### 2) Packet loss vs congestion: distinguishing signals
Congestive loss pattern:

- bursty drops near saturated queue.
- often correlates with high egress utilization and queue depth.
- ECN-capable paths show CE marks before hard drops.

Random/hardware loss pattern:

- uncorrelated with load.
- tied to physical/silicon anomalies (optic, cable, NIC, ASIC path, including occasional cosmic-ray bit flips).
- retransmits appear without matching congestion signatures.

How to separate:

- compare interface error counters (`rx_crc_errors`, `rx_frame_errors`, etc.) vs queue/drop counters.
- CE marks with clean physical counters -> likely congestion.
- physical errors without utilization pressure -> likely hardware path issue.

Retransmit interpretation:

- high retransmits + zero local interface errors: often remote congestion/drop.
- retransmits + rising local errors: local hardware/link integrity issue.

Why distinction matters:

- congestion fix: shaping, backpressure, QoS/ECN tuning, capacity.
- hardware fix: replace optic/cable/NIC/port, adjust signal path.

### 3) MTU and PMTUD failures
Fragmentation rules:

- IPv4 routers may fragment when DF is not set.
- IPv6 routers do not fragment in transit; source must adapt packet size.

DF behavior:

- modern TCP generally sets DF.
- routers that cannot forward must return ICMP "fragmentation needed" (IPv4 type 3 code 4).

PMTUD mechanism:

- sender probes effective path MTU and adjusts MSS/segment size.
- relies on ICMP feedback for classic PMTUD.

PMTUD black hole:

- ICMP blocked between bottleneck and sender.
- SYN/SYN-ACK (small) succeeds, bulk data (large) is dropped silently.

Symptoms:

- handshake succeeds.
- small payload requests succeed.
- larger responses hang with retransmits and no explicit reject.

Diagnosis:

- `tracepath` to observe discovered MTU transitions.
- `ping -M do -s <size>` sweep to find break point.
- `tcpdump` to verify whether ICMP frag-needed/PTB messages are returning.

Fixes:

- allow required ICMP control traffic through firewalls.
- clamp MSS at choke points (`iptables -j TCPMSS --clamp-mss-to-pmtu`).
- enforce consistent MTU across interfaces/tunnels/VLAN paths.
- enable jumbo frames only when every hop supports them.

### 4) Asymmetric routing
Definition:

- forward path and return path use different network devices/links.

Common causes:

- ECMP hash asymmetry across direction-specific 5-tuples.
- divergent BGP policy on ingress/egress.
- failover pairs (VRRP/HSRP-like) without symmetric state handling.

Why it breaks sessions:

- stateful NAT/firewalls track one path.
- return traffic via different state owner is dropped or reset.

Diagnosis:

- run traceroute/mtr from both endpoints.
- compare observed hop/TTL signatures per direction.
- correlate firewall hit counters per path/device.

Fix:

- make path stateless when possible.
- otherwise force symmetry with policy routing/source routing and consistent ECMP policy.

### 5) TCP blackholes
Definition:

- TCP session reaches `ESTABLISHED`, then payload path silently drops packets.

Common causes:

- PMTUD failure.
- route/ECMP change post-handshake.
- stateful middlebox state loss.

Symptoms:

- `send()` succeeds (kernel buffer accepts data).
- peer receives little/no data; `recv()` blocks.
- no RST/ICMP, repeated retransmits until timeout (often 10+ minutes depending stack policy).

Diagnosis:

- packet capture confirms retransmit attempts and missing ACK progress.
- `ss --tcp --info` shows retransmit growth/RTT backoff.
- check contemporaneous route and conntrack state.

Linux probing note:

- Linux supports TCP MTU probing controls (`net.ipv4.tcp_mtu_probing`, `tcp_probe_interval`, `tcp_probe_threshold`) to mitigate some blackhole cases; behavior is workload/path dependent.

### 6) Retransmission storms
Mechanism:

- loss burst hits many flows simultaneously.
- many flows enter timeout/recovery together.
- effective throughput collapses as control traffic and backoff dominate.

Incast:

- fan-in to one receiver creates synchronized microbursts.
- shallow switch buffers drop bursts before senders react.

Where seen:

- distributed storage fan-in reads.
- scatter-gather RPC.
- collective patterns in AI/HPC (e.g., AllReduce phases under pressure).

Mitigations:

- ECN before drop.
- receiver/app flow control and request shaping.
- per-connection RTO jitter (already present in Linux retry behavior) to avoid lockstep retries.
- RDMA fabrics: DCQCN and queue management.

Congestive collapse:

- extreme state where retransmits consume link while useful goodput trends toward zero.

### 7) Gray failure patterns
- Partial link degradation: rising `rx_crc_errors`/`rx_frame_errors`, intermittent loss, no hard down event.
- One-directional loss: only one direction drops; sender-side telemetry appears incomplete.
- Route flapping: repeated withdraw/reannounce windows create intermittent blackholes.
- Flapping LAG member: only flows hashed to unstable member fail intermittently.
- Hardware rate limiting/firmware policing: throughput plateaus at unexpected threshold with low visible utilization elsewhere.

### 8) Debugging workflow for network reliability
1. Verify baseline reachability and where loss begins (`ping`, `traceroute`, `mtr`).
2. Separate transport behavior from path behavior (`tcpdump`, retransmit/ACK progression).
3. Inspect interface counters and soft drops (`ethtool -S`, `/proc/net/dev`, softnet/queue stats).
4. Compare both directions from source and destination.
5. Inspect conntrack and neighbor state for stale entries/path asymmetry.
6. Correlate timing with routing events, maintenance actions, and hardware alerts.

## Operational Relevance
- Reliability engineering must optimize for partial-failure detectability, not only binary availability.
- Queue management and routing policy discipline usually matter more than peak bandwidth specs.
- The fastest remediation path depends on classifying failure correctly (congestion vs hardware vs state mismatch).
- Runbooks should bias toward read-only evidence first; avoid config churn during ambiguous incidents.

## Debugging / Failure Scenarios
### 1) Handshake works, large payload hangs
1. Suspect PMTUD blackhole first.
2. Reproduce with DF ping size sweep.
3. Check ICMP frag-needed visibility with tcpdump.
4. Apply temporary MSS clamp, then fix firewall ICMP policy.

### 2) p99 spikes with no host-down alerts
1. Compare retransmits and CE marks versus interface physical errors.
2. Identify whether issue is congestion or random loss.
3. Verify queue saturation/hot links and ECMP skew.
4. Confirm no LAG member flap or optic degradation.

### 3) One-sided connection resets after routing maintenance
1. Validate forward/return path symmetry.
2. Check conntrack ownership/path and NAT state consistency.
3. Examine ECMP member changes and hash remap impact.
4. Drain/remap stateful paths before next topology change.

### 4) Many services fail simultaneously after control-plane change
1. Build event timeline: BGP updates, firmware jobs, switch changes.
2. Identify common dependency (fabric segment, RR cluster, shared LB/NAT tier).
3. Compare affected prefixes and path changes.
4. Roll back smallest correlated change first.

### 5) Intermittent errors isolated to subset of flows
1. Check per-port/LAG-member counters.
2. Map failing flows to hash bucket/path member.
3. Disable suspect member or move traffic to validate hypothesis.
4. Replace/repair degraded physical component.

## Observability
High-signal command set:

```bash
# Connectivity/path
ping -c 20 <dst>
traceroute -n <dst>
mtr -rwzbc 100 <dst>
tracepath <dst>

# PMTUD probing
ping -M do -s 1400 <dst>
ping -M do -s 1472 <dst>

# Transport evidence
ss --tcp --info
tcpdump -i <iface> -nn 'host <peer> and (tcp or icmp)'

# Interface + driver counters
ip -s link
cat /proc/net/dev
ethtool -S <iface>

# Conntrack / neighbor state
conntrack -S
conntrack -L | head
ip neigh show
```

Metrics to track continuously:

1. Retransmit rate by service and link segment.
2. ECN CE mark rate (where enabled) vs drop/error counters.
3. Per-interface CRC/frame/symbol errors.
4. Queue drops and softnet drops.
5. BGP flap/withdraw rates.
6. Conntrack occupancy and insertion failures.

## References
- RFC 4821 (Packetization Layer PMTUD): https://www.rfc-editor.org/rfc/rfc4821
- RFC 1191 (Classic PMTUD for IPv4): https://www.rfc-editor.org/rfc/rfc1191
- Incast study (SIGCOMM 2008): "Incast Congestion in Data Center Networks": https://www.usenix.org/legacy/events/osdi08/tech/full_papers/nagle/nagle.pdf
- DCTCP paper (SIGCOMM 2010): https://dl.acm.org/doi/10.1145/1851182.1851192
- Verizon route leak incident analysis (Cloudflare): https://blog.cloudflare.com/how-verizon-and-a-bgp-optimizer-knocked-large-parts-of-the-internet-offline-today/
- Brendan Gregg network performance/debugging resources: https://www.brendangregg.com/network.html
- `tcpdump(8)` man page: https://man7.org/linux/man-pages/man8/tcpdump.8.html
- `ethtool(8)` man page: https://man7.org/linux/man-pages/man8/ethtool.8.html
- Linux conntrack kernel docs: https://docs.kernel.org/networking/nf_conntrack-sysctl.html
- Linux conntrack documentation: https://conntrack-tools.netfilter.org/manual.html
- MTR tool documentation: https://www.man7.org/linux/man-pages/man8/mtr.8.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Network Reliability on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Network Reliability is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Network Reliability is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
