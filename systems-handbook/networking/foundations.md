---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

# Networking Foundations

## Key Questions
Questions this page equips you to answer:

1. A packet is dropped somewhere between hosts. Which layer should you test first, and why?
2. A service is reachable within one subnet but not across subnets. Is this an L2 adjacency issue, ARP/NDP, routing, ACL, or MTU path problem?
3. Why can blocking ICMP break production traffic even when TCP and UDP are "allowed"?
4. How do DSCP and ECN markings influence queueing and congestion behavior in real networks?
5. When does a /30 make sense operationally versus /31 or /29 in point-to-point infrastructure?
6. How do stale ARP/NDP entries manifest, and how do you prove neighbor resolution is the fault domain?
7. Why can jumbo frames improve throughput but also introduce blackholes in mixed-MTU paths?
8. How do VLAN trunk/access misconfigurations present differently from L3 routing failures?
9. What does the socket 5-tuple explain about conntrack/NAT behavior and flow stickiness?
10. Which single commands quickly isolate L2, L3, transport, and DNS failure domains?

## Mental Model
Networking diagnostics work fastest when you separate planes:

1. Link plane: can frames move on the local segment? (Ethernet, MAC, VLAN, ARP/NDP)
2. Network plane: can packets be routed end-to-end? (IP addresses, prefixes, routes, ICMP)
3. Transport plane: is the flow semantic what the app expects? (TCP/UDP ports and behavior)
4. Application/control plane: naming, policy, and service behavior (DNS, load balancers, ACLs)

The layered model is not just conceptual. It is the shortest path to fault isolation.

## Control Flow / Architecture
Typical packet path (simplified):

1. Application writes to socket (TCP/UDP).
2. Host chooses source IP/port and route.
3. If next-hop MAC unknown, ARP (IPv4) or NDP (IPv6) resolves neighbor.
4. L2 frame is built (dst/src MAC, EtherType, payload, FCS).
5. Switch forwards by MAC/VLAN; router forwards by IP prefix.
6. Each routed hop decrements TTL (or IPv6 hop limit).
7. Destination host demultiplexes by protocol + port tuple to socket.

Where this page stops:

- kernel queueing internals (`sk_buff`, NAPI, qdisc, XDP) are covered in [network-stack-internals.md](../linux/network-stack-internals.md).

## Internal Mechanics
### 1) Layered model (OSI and TCP/IP)
OSI 7-layer reference:

1. Physical: bits on wire/fiber/radio.
2. Data Link: frames, MAC addressing, local delivery.
3. Network: logical addressing and routing (IP).
4. Transport: end-to-end flow semantics (TCP/UDP).
5. Session: dialog/state coordination.
6. Presentation: encoding/encryption/compression.
7. Application: protocol semantics (HTTP, DNS, etc.).

TCP/IP operational model (common 4-layer view):

1. Link (OSI 1-2)
2. Internet (OSI 3)
3. Transport (OSI 4)
4. Application (OSI 5-7)

Diagnostic value:

- link failures: carrier, VLAN, MAC/ARP/NDP
- network failures: addressing, route, ICMP path behavior
- transport failures: port/listener/state/flow semantics
- app failures: DNS, protocol errors, auth, timeouts

### 2) IP addressing and subnetting
IPv4 basics:

- CIDR `/N` means `N` network bits and remaining host bits.
- broadcast exists per subnet (`all host bits = 1`, except point-to-point patterns).

Fast subnet math (address count, not "usable hosts"):

- `/24` -> 256 total addresses
- `/25` -> 128 total addresses
- `/30` -> 4 total addresses

Usable host count may be lower in classic broadcast subnets (network + broadcast reservations).

RFC1918 private IPv4 ranges:

- `10.0.0.0/8`
- `172.16.0.0/12`
- `192.168.0.0/16`

These are common for internal east-west fabrics, overlays, and tenant segmentation.

IPv6 basics:

- 128-bit addresses in hex groups.
- link-local: `fe80::/10`
- global unicast: `2000::/3`

Transition approaches:

- dual-stack (native v4 + v6)
- NAT64 (v6 clients to v4 services through translation)

### 3) Ethernet and link layer
Ethernet frame components (wire-level):

- preamble + SFD
- destination MAC
- source MAC
- EtherType (or length in legacy framing variants)
- payload
- FCS (CRC)

MAC addressing:

- globally administered addresses use vendor OUI assignments.
- locally administered bit indicates non-globally-assigned address space (often virtualized/overlay contexts).

MTU behavior:

- standard Ethernet MTU: 1500 bytes payload.
- jumbo frames: often ~9000 bytes.
- mixed MTU domains create PMTUD/fragmentation failure patterns if not engineered consistently.

### 4) ARP (IPv4) and NDP (IPv6)
ARP mechanics:

- request: "who has IP X?"
- reply: "IP X is at MAC Y."

ARP cache:

- neighbor entries age and can become stale.
- stale/incorrect entries cause unidirectional or intermittent failures.
- poisoning/spoofing is possible without L2 protections.

Gratuitous ARP:

- unsolicited ARP announcement used for failover and ownership updates (for example VRRP failover).

IPv6 NDP equivalent:

- Neighbor Solicitation (NS) / Neighbor Advertisement (NA)
- role-equivalent to ARP, but built on ICMPv6 mechanisms.

### 5) ICMP
ICMPv4 operational types:

- echo request/reply (ping)
- destination unreachable
- time exceeded
- redirect

Operational use:

- `ping`: reachability and round-trip sanity check
- `traceroute`/`tracepath`: hop discovery via TTL expiration
- PMTUD: "fragmentation needed" (IPv4) and equivalent PTB behavior in v6

ICMP blocking consequence:

- PMTUD can fail, causing blackholes for larger packets.
- traffic may appear "partially working" (small requests succeed, large payloads hang).

### 6) IP packet structure
IPv4 header fields:

- version, IHL
- DSCP/ECN
- total length
- identification
- flags (`DF`, `MF`)
- fragment offset
- TTL
- protocol
- header checksum
- source/destination IP

Operationally important fields:

- TTL: path length visibility (`traceroute`)
- DF: path-MTU behavior
- DSCP: QoS/queueing classification
- ECN: congestion signaling without drop

IPv6 differences:

- fixed 40-byte base header
- flow label support
- extension-header model
- routers do not fragment transit packets (source-driven fragmentation model)

### 7) Transport layer overview
TCP:

- reliable, ordered, connection-oriented byte stream.
- use when correctness/ordering outweigh per-packet overhead.

UDP:

- connectionless, no delivery/order guarantees.
- use when low overhead or application-level reliability/control is preferred.

Port ranges:

- well-known: `0-1023`
- registered: `1024-49151`
- ephemeral: `49152-65535` (common default class)

Socket identity:

- 5-tuple = protocol, source IP, source port, destination IP, destination port.
- fundamental for conntrack/NAT state and flow hashing.

### 8) Latency ladder and physical limits
Orders of magnitude worth memorizing:

- speed of light in fiber is roughly `5 us/km`, so geography sets a floor before protocol overhead exists.
- intra-rack and intra-datacenter RTT is often in the `50-500 us` class.
- cross-country RTT is commonly `30-60 ms`.
- intercontinental RTT is commonly `100-200 ms`.

Why this matters:

- bandwidth has improved much faster than latency, so distributed systems are usually constrained by round trips and queueing, not raw line rate alone.

### 9) Key infrastructure protocols (brief)
VLAN (802.1Q):

- adds tag for L2 segmentation.
- access port carries one VLAN untagged; trunk carries multiple VLANs tagged.
- common pattern is VLAN-per-tenant or VLAN-per-security-zone isolation.

STP/RSTP:

- prevents L2 loops in redundant topologies.
- blocks/selects forwarding paths based on tree logic.
- classic STP state progression includes blocking/listening/learning/forwarding (RSTP simplifies convergence semantics with rapid transitions).
- convergence behavior affects outage windows during failure transitions.

LACP (802.3ad/802.1AX):

- bundles multiple links into one logical channel.
- supports active/passive negotiation.
- load spread is hash-based, so per-flow throughput may still be bounded by one physical link.

### 10) Essential commands reference
Core command set:

```bash
# interfaces / addresses
ip addr
ip link
ip -s link

# routes
ip route
ip route get 8.8.8.8

# ARP / NDP
ip neigh
arp -n

# connectivity and path
ping -c 4 <host>
ping6 -c 4 <host>
mtr -n <host>
traceroute -n <host>
tracepath <host>

# sockets
ss -tulpen
ss -s

# DNS quick checks
dig +short <name>
drill <name>
host <name>
nslookup <name>

# packet capture
tcpdump -i eth0 -n -c 100
tcpdump -i eth0 -n 'tcp port 443 and host 10.0.0.10'
tcpdump -i eth0 -n 'icmp or icmp6'
```

## Operational Relevance
- Distributed training and storage systems are hypersensitive to small loss, MTU mismatch, and queueing behavior.
- Correctly separating L2/L3/transport issues reduces mean-time-to-restore during incidents.
- Addressing and subnet discipline directly impacts blast radius and automation reliability.
- Protocol-level knowledge (ARP/NDP/ICMP/PMTUD) is required to diagnose gray failures that basic health checks miss.

## Debugging / Failure Scenarios
### 1) Host can ping gateway but cannot reach remote subnet
1. Validate local route table and source IP selection (`ip route`, `ip route get`).
2. Verify next-hop neighbor resolution (`ip neigh`).
3. Check intermediate ACL/firewall and return path symmetry.
4. Confirm no MTU/PMTUD blackhole (`tracepath`, DF tests).

### 2) Service works for small payloads but large requests hang
1. Suspect PMTUD failure from blocked ICMP.
2. Compare MTU along path (`ip link`, `tracepath`).
3. Capture ICMP frag-needed/PTB behavior (`tcpdump`).
4. Remediate ICMP policy or clamp MSS where appropriate.

### 3) Intermittent failover packet loss on VIP move
1. Verify gratuitous ARP/NA announcements on failover.
2. Check neighbor cache churn/stale entries on peers.
3. Validate L2 convergence and FHRP/VRRP timing.

### 4) East-west traffic drops only on one VLAN
1. Check trunk/access mismatch and allowed VLAN set.
2. Inspect STP state on involved ports.
3. Validate SVI/subinterface addressing and route leakage boundaries.

### 5) High interface throughput but poor application performance
1. Separate packet rate, retransmits, and latency from raw bits/s.
2. Validate transport semantics (TCP HOL/retransmit or UDP loss sensitivity).
3. Capture representative traffic and inspect DSCP/ECN/MTU behavior.

## Observability
Minimum recurring checks:

```bash
ip -s link
ip route
ip neigh
ss -s
mtr -n <critical-destination>
```

Packet-level truth source:

```bash
tcpdump -i <iface> -n -c 200 'host <peer> and (tcp or udp or icmp or icmp6)'
```

High-signal heuristics:

1. L2 issue indicators: neighbor failures, MAC moves, VLAN/STP anomalies.
2. L3 issue indicators: route misses, asymmetric paths, TTL/ICMP abnormalities.
3. Transport issue indicators: socket backlog growth, retransmit/loss symptoms, PMTUD failure signatures.

## References
- RFC 791 (IPv4): https://www.rfc-editor.org/rfc/rfc791
- RFC 793 (TCP): https://www.rfc-editor.org/rfc/rfc793
- RFC 826 (ARP): https://www.rfc-editor.org/rfc/rfc826
- RFC 4443 (ICMPv6): https://www.rfc-editor.org/rfc/rfc4443
- RFC 4291 (IPv6 Addressing Architecture): https://www.rfc-editor.org/rfc/rfc4291
- RFC 1918 (Private IPv4 Address Space): https://www.rfc-editor.org/rfc/rfc1918
- IEEE 802.1Q (VLAN tagging) and IEEE 802.1AX/802.3ad (LACP) standards
- W. Richard Stevens, *TCP/IP Illustrated, Volume 1*
- `ip(8)` man page: https://man7.org/linux/man-pages/man8/ip.8.html
- `ss(8)` man page: https://man7.org/linux/man-pages/man8/ss.8.html
- `tcpdump(8)` man page: https://man7.org/linux/man-pages/man8/tcpdump.8.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Networking Foundations on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Networking Foundations is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Networking Foundations is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
