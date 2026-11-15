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

# Network Observability

## Key Questions
Questions this page equips you to answer:

1. A service's p99 latency doubles while CPU/memory are normal. How do you isolate network versus application delay?
2. Link utilization is low, but retransmits are high. Is this congestion, path loss, NIC error, or middlebox behavior?
3. How do you prove a connection problem is conntrack exhaustion and not backend unavailability?
4. Why can `ss --tcp --info` show healthy RTT while user-facing latency is still poor?
5. Which capture point (sender, receiver, SPAN) is authoritative for a suspected packet-loss incident?
6. How do you use flow sampling data correctly without over-interpreting single-flow behavior?
7. What metrics should be network SLIs versus diagnostic-only telemetry?
8. How do you correlate BGP/session events with transport-level symptoms in services?
9. Why can `rx_dropped` rise with no hardware errors, and what queue path does that imply?
10. How do you build an observability stack that catches transient network faults without full-time packet capture?

## Mental Model
Network observability is a layered evidence problem:

1. Link layer tells you what NICs and queues are doing.
2. Transport layer tells you what flows/sockets are doing.
3. Application layer tells you user-visible impact.
4. Network control layer tells you where routes and topology are changing.

No single tool gives truth. Reliable diagnosis comes from correlating:

- packet/counter evidence
- socket/flow behavior
- control-plane events
- service latency/error outcomes

## Control Flow / Architecture
Practical observability workflow:

1. Start from symptom domain:
   - "service slow" -> application and transport first.
   - "host unreachable" -> link and route path first.
2. Validate local host evidence:
   - NIC counters, socket queues, conntrack, route selection.
3. Validate path evidence:
   - traceroute/mtr and cross-side packet capture.
4. Validate network-wide evidence:
   - flow sampling, BGP events, topology changes.
5. Correlate timeline:
   - when metrics shifted, when route changed, when SLI moved.

## Internal Mechanics
### 1) Observability layers
Interface/link layer (per NIC):

- bytes/packets, errors, drops, queue pressure, driver counters.

Transport layer (per socket/flow):

- TCP state, RTT, retransmits, cwnd/ssthresh, send/recv queue growth.

Application layer (per service):

- request rate, error rate, latency percentiles.

Network-wide layer (across devices):

- per-flow volume, path selection, BGP session/prefix state.

Where to start:

- if service is slow but reachable: app + transport first, then link/path.
- if host/service is unreachable: link + route + ARP/NDP + transport handshake.

### 2) Interface counters and NIC statistics
Core host counters:

- `/proc/net/dev`: fast, high-level per-interface packet/byte/error/drop.
- `ip -s link`: concise interface counters.
- `sar -n DEV`: historical interface stats for post-incident correlation.

Driver/firmware counters:

- `ethtool -S <iface>` exposes queue- and driver-specific signals.
- high-signal fields include:
  - `rx_missed_errors` (receive ring overrun / host not draining fast enough)
  - `rx_crc_errors` (physical integrity issue)
  - `tx_queue_stopped` (egress queue backpressure conditions)

Drop interpretation:

- `rx_dropped`: receive path drop (ring pressure, DMA backlog, software path pressure).
- `tx_dropped`: transmit path drop (egress queue/full policy).
- software drops from per-CPU softirq path are visible in `/proc/net/softnet_stat` (see [network-stack-internals.md](../linux/network-stack-internals.md)).

### 3) Socket and connection state
Socket inventory:

- `ss -tulpen`: process, local/remote endpoint, state, queues.

TCP internals per socket:

- `ss --tcp --info` exposes RTT, cwnd, ssthresh, retransmits, `bytes_sent`, `bytes_acked`.

State-focused views:

- `ss -t state established`
- `ss -t state time-wait` (detect TIME_WAIT accumulation/churn patterns)

Kernel tables:

- `/proc/net/tcp` for scripted parsing (hex encoded rows).
- conntrack state via `/proc/net/nf_conntrack` or `conntrack -L`.
- `conntrack -S` for summary counters; table exhaustion causes new flow drops/timeouts.

Socket buffer pressure:

- defaults from `net.core.rmem_default` / `wmem_default` (effective `so_rcvbuf` / `so_sndbuf` behavior depends on stack/autotuning).
- `Recv-Q` growing => application not draining quickly enough.
- `Send-Q` growing => sender buffered data not yet ACKed/delivered.

### 4) Packet capture and analysis
tcpdump fundamentals:

- `-i` interface
- `-n` no reverse DNS
- `-c` capture limit
- `-w` write pcap
- `-r` read pcap

Capture strategy:

- sender capture: proves whether packet left source host.
- receiver capture: proves packet arrived at destination host.
- intermediate SPAN/RSPAN: helps localize where packets disappear.

Rolling capture for transient events:

- `tcpdump -W <num> -C <size> -w trace.pcap` keeps rotating files for burst incidents.

BPF filter construction:

- combine primitives: `host`, `port`, `tcp/udp`, `and/or/not`.
- examples:
  - `tcpdump -i eth0 -n 'host 10.0.0.5 and port 443'`
  - `tcpdump -i eth0 -n 'tcp and (port 80 or port 443)'`
  - `tcpdump -i eth0 -n 'tcp[tcpflags] & tcp-syn != 0'` (handshake/SYN visibility)

Wireshark strengths:

- TCP stream follow, IO graph, retransmission analysis, Expert Info.
- TLS analysis with key logs (`SSLKEYLOGFILE`) where policy allows.

### 5) Flow data (sFlow, NetFlow, IPFIX)
Role of sampled flow telemetry:

- excellent for fleet-level traffic matrix and top-talkers.
- unsuitable for exact single-flow timing or payload-level diagnosis.

sFlow:

- in-band hardware sampling, vendor-neutral (RFC 3176), low collector overhead.

NetFlow/IPFIX:

- flow records keyed by 5-tuple with byte/packet counters and timing.
- common for datacenter switch export and capacity planning.

Analysis ecosystem:

- ntopng, flow-tools, pmacct, Elastic-based pipelines.

Best use cases:

- DDoS detection, hotspot detection, inter-rack traffic matrix, capacity forecasting.

What flow data misses:

- payload semantics
- exact retransmission packet timing
- application protocol detail

### 6) Distributed tracing for network latency
Trace context:

- W3C Trace Context or B3 headers propagate correlation IDs across services.

Latency decomposition:

- client-send -> server-receive span gap approximates network transfer delay.
- server internal span isolates service processing time.

eBPF-assisted flow tracing:

- Cilium Hubble, Pixie, Beyla provide flow-level observability with limited/no app instrumentation.
- useful for pod-to-pod RTT and policy path diagnostics in Kubernetes.

RUM:

- captures user-path DNS, TLS handshake, and TTFB.
- essential for proving that "network is fine in DC" is not equivalent to "user path is fine."

### 7) BGP and routing observability
Control-plane inspection:

- FRRouting/BIRD:
  - `show bgp summary`
  - `show bgp neighbors <addr>`

Event correlation:

- BGP up/down and prefix update logs should be correlated with latency/loss spikes and black-hole windows.

Data-plane validation:

- `ip route` and `ip route get <addr>` verify selected next-hop from host perspective.
- ECMP verification via `ip route show exact <prefix>` and nexthop-group checks to confirm all expected paths are present.

External visibility:

- RIPE Atlas and BGP monitoring feeds (often referenced as BGPmon class tools) help detect route leaks/hijacks and convergence anomalies.

### 8) SLI design for network health
High-value network SLIs:

- retransmit percentage by service endpoint
- TCP RST rate
- ICMP unreachable rate
- SYN->ESTABLISHED success rate
- flow throughput percentiles (p50/p95/p99)
- path RTT trend by critical route

Interpretation:

- low connection-establish success suggests network/transport path issues before app logic.
- throughput distribution catches emerging saturation before full outage.

What not to use alone:

- raw bandwidth utilization; high utilization can be healthy, while low utilization can coexist with severe loss.

### 9) Key observability tools reference
| Layer | Tool | What it shows |
|-------|------|---------------|
| Link | `ethtool -S` | NIC driver counters, errors, ring buffer |
| Link | `ip -s link`, `/proc/net/dev` | Basic byte/packet/error counts |
| Network | `ip route`, `ip neigh` | Route table, ARP/NDP cache |
| Network | `mtr`, `traceroute` | Path, per-hop loss/latency |
| Transport | `ss --tcp --info` | TCP socket internals (`cwnd`, `rtt`, retransmits) |
| Transport | `tcpdump`, Wireshark | Packet-level capture and analysis |
| Flow | sFlow/NetFlow + ntopng | Traffic matrix, top talkers |
| eBPF | Hubble, bpftrace | Flow latency without instrumentation |
| BGP | `vtysh` (FRR), `birdc` | BGP session state, prefix table |
| Conntrack | `conntrack -L`, `conntrack -S` | NAT/firewall connection state |
| History | `sar -n DEV` | Historical interface stats |

## Operational Relevance
- Network observability quality determines how fast you can separate "service bug" from "path degradation."
- The most expensive outages are usually gray failures where each layer alone looks mostly healthy.
- High-fidelity baseline telemetry (link + transport + routing events) is required before incidents, not during them.
- Fleet-scale visibility requires combining sampled flow systems with targeted packet captures and endpoint metrics.

## Debugging / Failure Scenarios
### 1) p99 latency doubles, no app errors
1. Check application spans for network gap versus service processing growth.
2. Inspect `ss --tcp --info` for retransmit and RTT trend shifts.
3. Validate NIC counters and softnet drops.
4. Correlate with route/BGP changes and flow-path imbalance.

### 2) Server unreachable from one segment only
1. Validate local route/neighbor (`ip route get`, `ip neigh`).
2. Compare traceroute from both sides.
3. Capture SYN/SYN-ACK at sender and receiver.
4. Check ACL/NAT/conntrack state and table limits.

### 3) Rising `rx_dropped`, no CRC errors
1. Inspect ring/queue counters in `ethtool -S`.
2. Check CPU softirq pressure and `/proc/net/softnet_stat`.
3. Tune ring sizes/coalescing if appropriate and retest.
4. Verify application drain rate and receive buffer sizing.

### 4) Intermittent packet loss not reproducible on demand
1. Enable rolling packet capture (`-W/-C`) during incident window.
2. Compare flow telemetry for top-talkers and burst periods.
3. Align packet/counter spikes with BGP and maintenance timeline.
4. Isolate failing hop by comparing sender/receiver/intermediate captures.

### 5) New connection failures under peak load
1. Check conntrack count/max and insertion-failure counters.
2. Inspect SYN backlog and socket queue pressure.
3. Validate NAT state timeout/port-space behavior.
4. Scale stateful edge tier or reduce new-connection churn via pooling.

## Observability
High-signal command set:

```bash
# Link layer
ip -s link
cat /proc/net/dev
ethtool -S eth0
sar -n DEV 1

# Transport/socket layer
ss -tulpen
ss --tcp --info
ss -t state established
ss -t state time-wait
cat /proc/net/tcp

# Conntrack
conntrack -S
conntrack -L | head
cat /proc/net/nf_conntrack | head

# Capture
tcpdump -i eth0 -n -c 200 'host 10.0.0.5 and tcp port 443'
tcpdump -i eth0 -n -W 10 -C 100 -w /tmp/netcap.pcap 'tcp port 443'
```

Collection strategy:

1. Keep low-cost counters always on (NIC, socket, conntrack, BGP events).
2. Use sampled flow data for topology-scale situational awareness.
3. Trigger short, rolling packet captures for transient high-severity incidents.
4. Retain enough history (`sar`, TSDB) to correlate before/after event state.

## References
- `ethtool(8)` man page: https://man7.org/linux/man-pages/man8/ethtool.8.html
- `ss(8)` man page: https://man7.org/linux/man-pages/man8/ss.8.html
- `tcpdump(8)` man page: https://man7.org/linux/man-pages/man8/tcpdump.8.html
- `ip(8)` man page: https://man7.org/linux/man-pages/man8/ip.8.html
- Brendan Gregg network performance resources: https://www.brendangregg.com/network.html
- Cilium Hubble documentation: https://docs.cilium.io/en/stable/observability/hubble/
- RFC 3176 (sFlow): https://www.rfc-editor.org/rfc/rfc3176
- RFC 7011 (IPFIX protocol): https://www.rfc-editor.org/rfc/rfc7011
- Linux conntrack documentation: https://docs.kernel.org/networking/nf_conntrack-sysctl.html
- Wireshark display filter reference: https://www.wireshark.org/docs/dfref/
- sysstat (`sar`) documentation: https://github.com/sysstat/sysstat

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Network Observability on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Network Observability is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Network Observability is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
