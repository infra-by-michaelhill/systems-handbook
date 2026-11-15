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

# UDP and QUIC

## Key Questions
Questions this page equips you to answer:

1. A UDP service shows intermittent loss but no explicit errors. Is it receive-buffer overflow, firewall timeout, queue drops, or path congestion?
2. Why can DNS appear healthy for small queries but fail for larger responses unless TCP fallback works?
3. When should you keep a protocol on UDP and implement reliability yourself versus using TCP?
4. A QUIC/HTTP/3 service underperforms TCP/TLS on the same path. Is the bottleneck userspace CPU, pacing, middleboxes, or congestion control choice?
5. How do QUIC connection IDs change load-balancer affinity and migration behavior during NAT rebinding?
6. Why can UDP-based protocols amplify DDoS traffic, and which controls reduce the blast radius?
7. When does DTLS fit better than QUIC for real-time media/control traffic?
8. Why do traditional packet tools lose visibility with QUIC, and what endpoint-side telemetry is required?
9. How do per-stream and connection-level flow control interact in QUIC under mixed fast/slow streams?
10. A gRPC service uses HTTP/3 but network tools show missing/opaque flows. What is the correct observability approach?

## Mental Model
UDP and QUIC solve different problems:

1. UDP is a minimal datagram substrate: no built-in reliability, ordering, or congestion semantics.
2. QUIC is a full transport protocol over UDP: reliability, congestion control, stream multiplexing, and TLS 1.3 are in userspace.

Operationally:

- UDP gives maximum flexibility with minimum guarantees.
- QUIC gives modern transport behavior while avoiding TCP connection-level HOL blocking.

## Control Flow / Architecture
UDP path (conceptual):

1. App writes datagram to `SOCK_DGRAM` socket.
2. Kernel emits one UDP packet (subject to MTU and IP behavior).
3. Receiver gets independent datagrams via `recvfrom`.

QUIC path (conceptual):

1. App uses QUIC library in userspace.
2. Library performs handshake, encryption, reliability, stream scheduling, and congestion control.
3. QUIC packets are carried over UDP.
4. Endpoint library reassembles stream data and exposes ordered bytes per stream.

Scope boundary:

- kernel packet-path internals are in [network-stack-internals.md](../linux/network-stack-internals.md).

## Internal Mechanics
### 1) UDP protocol mechanics
UDP semantics:

- connectionless datagrams
- no built-in ordering
- no built-in retransmission/reliability

Header fields:

- source port
- destination port
- length
- checksum

Checksum behavior:

- covers pseudo-header + UDP header + payload.
- IPv4: checksum can be zero (disabled in specific contexts).
- IPv6: checksum is mandatory.

Socket behavior:

- typical API style is `sendto`/`recvfrom` on `SOCK_DGRAM`.
- no `listen`/`accept` connection loop.

One-to-many patterns:

- broadcast and multicast naturally map to UDP datagrams.
- IGMP snooping on switches controls multicast delivery scope and can become a failure point when misconfigured.

### 2) When UDP is the right transport
Good UDP fits:

- latency-sensitive, loss-tolerant traffic (real-time telemetry, gaming state, NTP/PTP timing channels)
- protocols with custom reliability/ordering logic (QUIC, DTLS, bespoke ack schemes)

DNS behavior:

- UDP is default for short request/response transactions.
- TCP is used for truncation/large responses (`TC`), zone transfers, and some fallback paths when EDNS behavior/path MTU is problematic.
- packet-rate intuition matters: a `1 Gbps` UDP stream with `~1400`-byte packets is roughly `89K` packets/sec, so drops can come from CPU or ring pressure long before the link looks saturated in bits/sec.

Infrastructure examples:

- multicast market data and heartbeat distribution
- RoCEv2 transport encapsulation uses UDP/IP framing for routable RDMA traffic

### 3) UDP operational failure modes
Silent drop behavior:

- many firewalls/NATs drop UDP without useful ICMP feedback.
- symptoms appear as timeouts/retry storms at application layer.

Buffer overflow:

- receiver socket buffer exhaustion drops datagrams.
- many Linux systems start from socket receive-buffer defaults in the low hundreds of KB (`~208 KB` class), which is easy to overflow at high packet rates.
- inspect `/proc/net/udp`, socket stats, and `SO_RCVBUF` sizing.

Amplification risk:

- spoofed-source UDP against open responders (DNS/NTP/memcached class attacks).
- mitigation: BCP38 egress filtering, response rate limiting, access controls.

Stateful middleboxes:

- UDP "sessions" are pseudo-state keyed by 5-tuple with short idle timers.
- NAT timeout churn breaks long-idle flows and drives hole-punch keepalive patterns.

### 4) QUIC protocol architecture
QUIC properties:

- UDP-based transport
- encrypted by default
- multiplexed streams in one connection
- designed to avoid TCP connection-level HOL blocking and reduce handshake overhead

QUIC vs TCP split:

- TCP puts reliability/congestion in kernel.
- QUIC puts reliability/congestion/stream framing in userspace library.

Operational impact:

- faster protocol iteration and custom CC options
- higher userspace CPU cost and different observability surface

Streams and ordering:

- each QUIC stream is independently ordered.
- loss in one stream does not block delivery of data on unrelated streams.

Connection IDs:

- stable connection identity not tied to one 4-tuple.
- supports NAT rebinding and path migration scenarios.

Encryption model:

- TLS 1.3 integrated into QUIC transport.
- middleboxes cannot inspect most transport/application metadata as they can with plaintext TCP headers.

### 5) QUIC handshake and 0-RTT
Initial handshake:

- standard path is 1-RTT to complete full handshake before regular protected application data exchange.
- QUIC transport setup and TLS handshake are integrated.

0-RTT:

- resumed sessions can send early data with session ticket.
- risk: replay of early data by attacker.
- mitigation: restrict 0-RTT to idempotent/safe operations and apply anti-replay controls.

Version negotiation:

- QUIC includes explicit versioning in protocol packets.
- unsupported version triggers version negotiation behavior, enabling wire evolution without TCP ossification constraints.

### 6) QUIC congestion control and flow control
Congestion control:

- QUIC is CC-agnostic by design.
- implementations can use CUBIC, BBR, or custom algorithms.

Flow control layers:

- per-stream credit windows
- connection-level aggregate window

Why this matters:

- one slow or blocked stream cannot consume all receive credit for unrelated streams the same way single-stream TCP semantics can.

### 7) QUIC operational characteristics
Deployment patterns:

- HTTP/3
- emerging gRPC-over-QUIC designs
- large internal RPC deployments in hyperscaler environments

Middlebox interactions:

- some enterprise networks still block/deprioritize UDP.
- common strategy is QUIC attempt with fallback to TCP+TLS.
- Alt-Svc advertisement coordinates client upgrade path to HTTP/3 endpoints.

Implementation model:

- userspace libraries (`quiche`, `msquic`, `lsquic`, `ngtcp2`).
- no mainstream in-kernel QUIC transport stack in Linux data path today.

Cost profile:

- userspace crypto + reliability bookkeeping increases CPU overhead compared to heavily optimized kernel TCP offload paths in some environments.

Observability gaps:

- payload and most control details are encrypted.
- passive network visibility is largely limited to outer UDP metadata, connection IDs, packet numbers, timing, and volume.

### 8) DTLS (brief)
DTLS:

- TLS adapted to datagram transport (handles reorder/loss in handshake and record delivery).

Common uses:

- WebRTC stacks
- VPN/media/control channels needing datagram semantics

DTLS vs QUIC choice:

- choose DTLS when you need secure datagrams but not QUIC stream model/HTTP/3 ecosystem.
- choose QUIC when you need multiplexed reliable streams plus migration and modern transport controls.

## Operational Relevance
- UDP reliability behavior is entirely application-dependent; production SLOs require explicit retry/time/ordering design.
- QUIC can reduce latency and HOL effects for multiplexed application traffic, but requires endpoint-centric telemetry and tuning.
- Middlebox policy (UDP allow/timeout/rate limits) is often the dominant deployment constraint.
- Security posture must account for UDP amplification and QUIC 0-RTT replay tradeoffs.

## Debugging / Failure Scenarios
### 1) UDP service intermittently loses packets
1. Check socket receive buffer pressure and drops.
2. Verify path MTU and fragmentation behavior.
3. Inspect firewall/NAT timeout and state churn.
4. Confirm sender pacing does not exceed receiver processing budget.

### 2) DNS over UDP fails for some domains
1. Check truncation (`TC`) and fallback-to-TCP behavior.
2. Validate EDNS size policy and path MTU.
3. Capture ICMP PTB/frag-needed and dropped fragment patterns.

### 3) HTTP/3 handshake fails but HTTPS works
1. Validate UDP reachability on target path.
2. Inspect Alt-Svc advertisement and client support.
3. Confirm middlebox policy on UDP/443 and idle timeout.

### 4) QUIC throughput lower than expected
1. Compare congestion-control choice and RTT/loss profile.
2. Check userspace CPU saturation and crypto overhead.
3. Inspect pacing/burst behavior and receive credit limits.

### 5) Suspected QUIC observability blind spot
1. Add endpoint QUIC library metrics (streams, cwnd, loss, RTT).
2. Correlate with flow-level UDP telemetry and host counters.
3. Use qlog/qvis or implementation-specific tracing for encrypted control-path insight.

## Observability
High-signal command set:

```bash
# UDP sockets and kernel summary
ss -u -a -n -i
ss -s
ss -u -n -p
cat /proc/net/udp

# Path and packet checks
tcpdump -i <iface> -n 'udp and host <peer>'
tracepath <peer>
netstat -su
ethtool -S <iface>

# DNS behavior
dig +tcp <name>
dig +notcp <name>

# QUIC endpoint/stack level (examples)
qlog capture (implementation dependent)
```

Practical observability guidance:

1. For UDP, prioritize loss/drop counters and socket-buffer telemetry.
2. For QUIC, prioritize endpoint metrics (RTT, loss, cwnd, stream stalls, handshake mode, retry/fallback counts).
3. Treat passive middlebox-only visibility as incomplete for QUIC root cause.

## References
- RFC 768 (UDP): https://www.rfc-editor.org/rfc/rfc768
- RFC 9000 (QUIC Transport): https://www.rfc-editor.org/rfc/rfc9000
- RFC 9114 (HTTP/3): https://www.rfc-editor.org/rfc/rfc9114
- RFC 6347 (DTLS 1.2): https://www.rfc-editor.org/rfc/rfc6347
- RFC 9001 (Using TLS to Secure QUIC): https://www.rfc-editor.org/rfc/rfc9001
- Google QUIC design (2015, historical): https://www.chromium.org/quic/
- Cloudflare QUIC engineering blog (example): https://blog.cloudflare.com/the-road-to-quic/
- quiche project: https://github.com/cloudflare/quiche
- msquic project: https://github.com/microsoft/msquic
- lsquic project: https://github.com/litespeedtech/lsquic
- ngtcp2 project: https://github.com/ngtcp2/ngtcp2
- Wireshark QUIC dissector notes: https://wiki.wireshark.org/QUIC

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from UDP and QUIC on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where UDP and QUIC is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where UDP and QUIC is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
