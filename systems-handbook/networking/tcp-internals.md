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

# TCP Internals

## Key Questions
Questions this page equips you to answer:

1. BBR is enabled but long-RTT throughput is still low. Is the limit rwnd, pacing, loss, policing, or path MTU?
2. Why does a service accumulate `CLOSE_WAIT`, and which side is failing to close correctly?
3. A host has thousands of `TIME_WAIT` sockets. Is this expected client behavior or an indicator of connection churn pathology?
4. How do you distinguish `RST`-driven failures from silent drops during connection setup?
5. Why can low packet loss still produce large p99 latency spikes for TCP applications?
6. How do you prove a throughput cap is BDP-window limited rather than CPU or NIC limited?
7. When does `TCP_NODELAY` reduce latency, and when does it increase packet overhead with no real gain?
8. How do SACK and timestamps change retransmission behavior and incident triage?
9. Which sysctls materially affect handshake timeout, `FIN_WAIT_2`, and `TIME_WAIT` behavior in production?
10. How do PMTUD blackholes present at TCP level, and which packet/header fields confirm the diagnosis?

## Mental Model
TCP is a control system, not just a reliable byte stream.

1. Reliability loop: sequence numbers, ACKs, retransmissions.
2. Flow-control loop: receiver window (`rwnd`) prevents receiver overrun.
3. Congestion-control loop: sender window (`cwnd`) adapts to path congestion.

Effective send rate at any moment is bounded by:

- `inflight <= min(cwnd, rwnd)`

Most production TCP problems are one of: state-machine mismatch, window limitation, loss/retransmit behavior, or path signaling failure (ECN/ICMP/PMTUD).

## Control Flow / Architecture
Lifecycle overview:

1. 3-way handshake establishes connection state and negotiates options (MSS, SACK, timestamps, window scale).
2. Data transfer advances sequence space; receiver sends cumulative ACKs (plus optional SACK blocks).
3. Sender updates RTT/RTO estimates, retransmits on timeout or fast-retransmit signals.
4. Flow control (`rwnd`) and congestion control (`cwnd`) jointly constrain inflight bytes.
5. Connection closes via FIN/ACK exchange (or abrupt RST).
6. Endpoint that sends final ACK enters `TIME_WAIT` to protect future connections from old segments.

Protocol behavior focus:

- kernel object internals (`sk_buff`, socket queues, `tcp_sendmsg`) are covered in [network-stack-internals.md](../linux/network-stack-internals.md).

## Internal Mechanics
### 1) Connection lifecycle
Three-way handshake:

1. Client: `SYN` (`SYN_SENT`)
2. Server: `SYN-ACK` (`SYN_RECEIVED`)
3. Client: `ACK` (both transition to `ESTABLISHED`)

Core TCP states:

- `LISTEN`, `SYN_SENT`, `SYN_RECEIVED`, `ESTABLISHED`
- `FIN_WAIT_1`, `FIN_WAIT_2`, `CLOSE_WAIT`, `LAST_ACK`
- `TIME_WAIT`, `CLOSED`

Four-way close (common graceful case):

1. A sends `FIN` -> A enters `FIN_WAIT_1`
2. B ACKs -> A enters `FIN_WAIT_2`, B enters `CLOSE_WAIT`
3. B later sends `FIN` -> B enters `LAST_ACK`
4. A ACKs and enters `TIME_WAIT`; B transitions to `CLOSED` after ACK

`CLOSE_WAIT` meaning:

- peer already closed; local app has not closed its socket yet.
- persistent `CLOSE_WAIT` usually means application close-path bug/leak.

`TIME_WAIT` purpose:

- prevents old delayed segments from corrupting new connections with reused 4-tuples.
- ensures reliability of final ACK handling.

Duration:

- protocol model is `2*MSL` (historically often cited as 240s).
- practical OS defaults vary; Linux commonly uses shorter effective values (often ~60s class).

Handling high `TIME_WAIT`:

- expected on high-rate client/outbound connection churn.
- reuse and fan-out strategies: `SO_REUSEADDR`, `SO_REUSEPORT`, `net.ipv4.tcp_tw_reuse` (with care and timestamps).

RST semantics:

- sent for invalid state/port, aborted connections, or policy rejection.
- receiving RST means connection is immediately terminated/reset (not graceful close).

### 2) Sequence numbers and reliability
Sequence space:

- TCP sequence/ACK numbers track bytes, not packets.
- ACK `N` means "all bytes `< N` received in-order."

ISN (Initial Sequence Number):

- randomized to reduce spoofing/prediction attacks and old-segment confusion.

Cumulative ACK:

- acknowledges contiguous prefix only.
- does not individually ACK each packet unless contiguous delivery is intact.

RTO estimation (conceptual):

- based on smoothed RTT (`SRTT`) and RTT variance (`RTTVAR`).
- classic form from RFC6298 family: `RTO ~= SRTT + max(G, 4*RTTVAR)`.
- Karn's algorithm avoids ambiguous RTT samples from retransmitted segments.

Fast retransmit:

- triggered by 3 duplicate ACKs (classic Reno behavior family).
- repairs likely loss without waiting for full RTO expiry.

### 3) Flow control
Receiver window (`rwnd`):

- advertised by receiver to limit sender inflight data.
- protects receiver buffers/application from overrun.

Window scaling:

- TCP option negotiated in handshake.
- extends effective window beyond 65,535 bytes for high-BDP paths.

Zero window:

- receiver advertises `rwnd=0`; sender must pause new data.
- sender uses zero-window probes to test if window reopens.
- sustained zero-window often indicates slow or wedged consumer path.

Nagle algorithm:

- coalesces small writes to reduce tiny packets.
- can add latency for interactive/request-response patterns.
- `TCP_NODELAY` disables Nagle when low-latency small writes are more important than packet efficiency.

### 4) Congestion control
Slow start:

- starts from initial congestion window (IW, commonly IW10 class).
- with a typical Ethernet MSS of `1460` bytes, IW10 means only about `14.6 KB` can be in flight before the first RTT completes.
- `cwnd` grows roughly exponentially per RTT until threshold (`ssthresh`) or loss/congestion signal.

Congestion avoidance:

- additive increase (roughly linear cwnd growth per RTT).

Multiplicative decrease:

- on congestion/loss signal, sender reduces window (classic rule: `ssthresh = cwnd/2` family).

CUBIC:

- default on many Linux systems.
- cubic growth function around previous max cwnd.
- designed for high-BDP paths and RTT fairness improvements over pure Reno.

BBR / BBRv2:

- model-based control using bottleneck bandwidth and min RTT estimates.
- does not treat packet loss as sole primary congestion signal.
- can improve throughput/latency on some paths but needs careful evaluation in shallow-buffer/policed environments.
- BBRv2 improves coexistence/fairness and loss behavior versus early BBR.

ECN:

- routers mark congestion (CE) instead of dropping packets.
- endpoints negotiate ECN capability (ECT/CE signaling path).
- Linux control via `net.ipv4.tcp_ecn`; practical deployment typically requires `tcp_ecn=1` (or equivalent policy) on both endpoints plus path support.
- relevant interactions exist with datacenter congestion schemes (for example DCQCN in RDMA fabrics).

BDP (bandwidth-delay product):

- `BDP = bandwidth * RTT`
- if receive/send windows are below BDP, throughput cannot reach link potential.
- practical ceiling example: `throughput <= rwnd / RTT` when flow-control limited.

### 5) Head-of-line blocking
TCP HOL blocking:

- one missing segment blocks delivery of subsequent bytes, even if later segments arrived.
- inherent to in-order stream semantics.

Operational effect:

- even modest loss can produce bursty tail-latency amplification (p99/p999 spikes).

Mitigations:

- application-level sharding/multiple connections
- protocol-level shift to QUIC stream multiplexing when appropriate

### 6) TCP options
MSS:

- negotiated during handshake.
- typically derived from MTU minus IP/TCP headers.
- bad MSS/path-MTU assumptions can cause fragmentation or blackhole behavior.

SACK:

- receiver reports non-contiguous received ranges.
- sender retransmits missing blocks more precisely.
- verify option state and per-socket info via `ss --tcp --info`.

Timestamps (TSopt):

- improves RTT measurement and retransmission behavior.
- enables PAWS (Protection Against Wrapped Sequence numbers).
- can leak coarse uptime characteristics.

Window scale:

- handshake option allowing windows >64KiB.

TCP Fast Open (TFO):

- allows data in SYN with cookie mechanisms.
- can reduce handshake latency for repeat clients.
- limited deployment due to middlebox/security/operational constraints.

### 7) Key Linux tuning parameters
High-impact sysctls:

- `net.ipv4.tcp_congestion_control`
  - active CC algorithm (for example `cubic`, `bbr`).
- `net.ipv4.tcp_rmem`, `net.ipv4.tcp_wmem`
  - min/default/max autotune ranges; must align with expected BDP.
- `net.core.rmem_max`, `net.core.wmem_max`
  - hard ceilings for socket buffers.
- `net.ipv4.tcp_tw_reuse`
  - allows outbound reuse behavior for `TIME_WAIT` sockets (timestamps important).
- `net.ipv4.tcp_syn_retries`, `net.ipv4.tcp_synack_retries`
  - handshake retry/timeout behavior.
- `net.ipv4.tcp_fin_timeout`
  - impacts lingering in `FIN_WAIT_2`-related behavior.
- `net.ipv4.tcp_fastopen`
  - bitmask enabling TFO client/server paths.

Inspection/apply:

```bash
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_rmem net.ipv4.tcp_wmem
sysctl net.core.rmem_max net.core.wmem_max
sysctl net.ipv4.tcp_tw_reuse net.ipv4.tcp_syn_retries net.ipv4.tcp_synack_retries
sysctl net.ipv4.tcp_fin_timeout net.ipv4.tcp_fastopen
```

### 8) Common TCP failure patterns
Connection refused:

- RST in response to SYN (no listener or active reject policy).

Connection timeout:

- SYN sent, no reply (drop/blackhole, route or ACL issue, unreachable peer).

Established hang:

- zero-window receiver stall
- asymmetric route + stateful middlebox mismatch
- half-open session after one-side crash/NAT timeout

Low throughput:

- too-small receive/send buffers (`ss --tcp --info`, `rcv_space`, `cwnd` clues)
- `cwnd` suppression from loss/congestion
- BDP larger than effective window

Retransmits on established flow:

- real packet loss/congestion
- PMTUD blackhole (DF path issue causing silent large-segment drops)

## Operational Relevance
- TCP behavior dominates service tail latency and WAN data transfer efficiency.
- Connection churn, handshake policy, and close semantics directly impact socket-state pressure (`TIME_WAIT`, `CLOSE_WAIT`).
- Congestion algorithm and window sizing choices materially affect distributed job runtime and replication performance.
- PMTUD/ICMP policy decisions can silently degrade application reliability.

## Debugging / Failure Scenarios
### 1) BBR configured, throughput still low on high-latency path
1. Check receiver window and socket buffer ceilings (`ss --tcp --info`, `sysctl` limits).
2. Validate RTT/loss and possible policing.
3. Verify pacing/offload interactions and CPU saturation.
4. Confirm MSS/PMTUD is healthy (no DF blackhole).

### 2) Large `CLOSE_WAIT` accumulation
1. Confirm sockets stuck in `CLOSE_WAIT` with `ss -tan state close-wait`.
2. Identify owning process/fd leaks.
3. Fix application close path (socket close after peer FIN).

### 3) High `TIME_WAIT` count on frontends
1. Determine if host is active closer/client churn source.
2. Check ephemeral port pressure and outbound connection reuse strategy.
3. Validate keepalive/reuse/pooling before forcing aggressive sysctl changes.

### 4) Intermittent connection setup failures
1. Differentiate `RST` vs timeout via packet capture.
2. Verify listener/backlog and firewall behavior.
3. Check SYN/SYN-ACK retries and asymmetric path/firewall state.

### 5) Throughput collapse during mild packet loss
1. Inspect retransmit rate and cwnd dynamics.
2. Verify SACK/timestamps negotiated.
3. Evaluate congestion algorithm suitability (CUBIC vs BBR profile).

## Observability
High-signal TCP checks:

```bash
# socket state and TCP internals
ss -tan
ss --tcp --info -tan
ss -s

# sysctl state
sysctl net.ipv4.tcp_congestion_control
sysctl net.ipv4.tcp_rmem net.ipv4.tcp_wmem
sysctl net.core.rmem_max net.core.wmem_max
sysctl net.ipv4.tcp_tw_reuse net.ipv4.tcp_fastopen

# retransmit and packet-level evidence
nstat -s | grep -i tcp
netstat -s | grep -i retrans
tcpdump -i <iface> -n 'tcp and host <peer>'
```

Useful triage focus:

1. State distribution (`ESTABLISHED`, `TIME_WAIT`, `CLOSE_WAIT`).
2. Per-flow `cwnd`/`rtt`/`rcv_space` clues (`ss --tcp --info`).
3. Retransmission pattern and ICMP PTB/frag-needed evidence.

## References
- RFC 793 (TCP): https://www.rfc-editor.org/rfc/rfc793
- RFC 5681 (TCP Congestion Control): https://www.rfc-editor.org/rfc/rfc5681
- RFC 6582 (NewReno/Fast Recovery behavior): https://www.rfc-editor.org/rfc/rfc6582
- RFC 7414 (A Roadmap for TCP Specification Documents): https://www.rfc-editor.org/rfc/rfc7414
- RFC 6298 (RTO calculation): https://www.rfc-editor.org/rfc/rfc6298
- RFC 7323 (TCP Timestamps and PAWS): https://www.rfc-editor.org/rfc/rfc7323
- RFC 8312 (CUBIC): https://www.rfc-editor.org/rfc/rfc8312
- Ha et al., "CUBIC: A New TCP-Friendly High-Speed TCP Variant" (SIGOPS Operating Systems Review, 2008)
- Cardwell et al., "BBR: Congestion-Based Congestion Control" (ACM Queue, 2016): https://queue.acm.org/detail.cfm?id=3022184
- Linux `tcp(7)` man page: https://man7.org/linux/man-pages/man7/tcp.7.html
- Brendan Gregg TCP analysis resources: https://www.brendangregg.com/tcp.html
- `ss(8)` man page: https://man7.org/linux/man-pages/man8/ss.8.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from TCP Internals on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where TCP Internals is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where TCP Internals is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
