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

# Routing

## Key Questions
Questions this page equips you to answer:

1. A BGP session is `Established`, but traffic is black-holing in one direction. Which control-plane and data-plane checks isolate the fault fastest?
2. Why does longest-prefix match sometimes send traffic to an unexpected next-hop even when a "more preferred" route appears present?
3. How do you prove an outage is ECMP rehash disruption of stateful flows versus pure link failure?
4. When should you use policy routing (`ip rule`) instead of adding more static routes to `main`?
5. Why can anycast improve latency and resiliency for DNS, but still break long-lived TCP sessions during routing churn?
6. Which BGP attributes should you change first (`LOCAL_PREF`, `MED`, community policy) for deterministic path steering with minimal blast radius?
7. How do route reflectors alter iBGP scaling and failure domains, and when is confederation a better design?
8. Why does conntrack exhaustion look like random connection failures rather than obvious "NAT down" symptoms?
9. In a leaf-spine fabric, what specific symptoms indicate route redistribution error versus EVPN/VXLAN control-plane failure?
10. How do you safely drain an ECMP next-hop without triggering mass connection resets?

## Mental Model
Routing is split into two planes:

1. Control plane computes reachability and best paths (BGP, static config, IGP redistribution).
2. Data plane forwards packets at line rate using forwarding tables (FIB/adjacency, switch ASIC TCAM).

Core idea:

- routers store many candidate routes in RIB/control structures;
- packets are forwarded using the selected FIB entry for the most specific prefix (longest-prefix match).

Most incidents come from mismatch between these planes:

- control plane looks healthy (`session up`) but FIB programming, adjacency, ACL, conntrack, or next-hop reachability is broken.

## Control Flow / Architecture
End-to-end forwarding flow:

1. Packet arrives at host/router interface.
2. Device performs destination-prefix lookup (LPM) in FIB.
3. If multipath exists, ECMP hash selects next-hop.
4. Packet is forwarded to next-hop adjacency (L2 rewrite/encapsulation as needed).
5. Downstream devices repeat until destination network is reached.

Route-origin and propagation flow:

1. Route is learned from connected/static/IGP or advertised via BGP.
2. BGP policy and attributes determine route eligibility and preference.
3. Best route is installed in RIB, then programmed into FIB.
4. Changes (withdraw/update) propagate to peers and trigger FIB updates.

## Internal Mechanics
### 1) Route table mechanics
Linux route selection:

- longest-prefix match wins first.
- if prefix length is equal, route metric/policy determines choice.
- policy routing (`ip rule`) can select alternate tables before `main`.

Route entry fields that matter operationally:

- destination prefix
- next-hop (gateway)
- egress interface
- metric / preference
- scope / protocol origin (`kernel`, `static`, `bgp`, etc.)

Policy routing:

- `ip rule` selects route table by source prefix, fwmark, TOS, interface, and priority.
- `ip route show table <name>` defines per-table forwarding intent.
- common uses: multi-homed servers, VRFs, container networking, asymmetric-return control, service-specific egress.

Route sources:

- connected routes: directly attached subnet/interface.
- static routes: operator-configured.
- dynamic routes: learned from BGP/IGP daemons.

Hardware lookup:

- switch/router ASICs use TCAM/LPM hardware for deterministic line-rate prefix lookup.
- TCAM is finite; excessive prefix scale or policy entries can force design tradeoffs (aggregation vs granularity).

### 2) BGP internals
Roles:

- eBGP: between different ASNs.
- iBGP: inside one ASN.

Session establishment:

1. TCP connection on port 179.
2. OPEN exchange (ASN, hold timer, capabilities).
3. KEEPALIVE heartbeat.
4. UPDATE messages for NLRI/attribute changes.
5. NOTIFICATION on protocol errors/session teardown.

High-impact attributes:

- `AS_PATH`: loop prevention, coarse preference.
- `NEXT_HOP`: forwarding target.
- `LOCAL_PREF`: iBGP-wide outbound path preference (higher usually preferred).
- `MED`: suggested inbound preference across multiple exits (lower usually preferred, policy-dependent).
- `COMMUNITY`: route tagging for policy automation (standard/extended/large communities).

Best-path (vendor-policy simplified ordering):

1. weight (vendor-local, often Cisco-specific)
2. highest `LOCAL_PREF`
3. locally originated
4. shortest `AS_PATH`
5. lowest origin type
6. lowest `MED` (subject to policy/neighbor-AS rules)
7. eBGP over iBGP
8. lowest IGP cost to next-hop
9. deterministic tie-breakers (router ID, neighbor address)

iBGP scale patterns:

- route reflectors (RR): avoid full mesh; introduce reflection topology and cluster/ORIGINATOR-ID loop prevention.
- confederations: split large AS into sub-AS domains to reduce iBGP mesh complexity while appearing as one AS externally.

### 3) BGP convergence
Convergence definition:

- elapsed time from failure/change to stable, correct forwarding across affected routers.

Failure detection:

- hold timer/keepalive provides liveness but defaults (often 90s hold-time class) can be too slow for datacenter needs.
- BFD adds sub-second failure detection independent of BGP keepalive pacing.
- where OSPF is in the picture, defaults are commonly `10s` hello and `40s` dead intervals unless operators tune them down.

Withdrawal behavior:

- path withdrawals propagate hop-by-hop.
- path-vector reconvergence is typically slower than interior protocols and can transiently black-hole or reroute suboptimally.

Route flap dampening:

- suppresses repeatedly unstable prefixes using penalty/decay model.
- helps Internet-edge stability but can conflict with fast-recovery goals in modern DC fabrics if too aggressive.

### 4) ECMP (Equal-Cost Multi-Path)
Definition:

- same-destination prefix has multiple equal-cost next-hops.
- forwarding engine selects path per hash, not round-robin packets (in most designs).

Hash behavior:

- usually 5-tuple (`proto`, `src/dst IP`, `src/dst port`).
- few large elephant flows can create uneven utilization despite many equal paths (the elephant-flow imbalance problem).
- modern Linux and network stacks can support large ECMP fanout, commonly up to `256` next-hops in a route, but effective balance still depends on real flow cardinality.

Stateful impact:

- path membership change can rehash existing flows.
- stateful middleboxes/NAT/firewalls may drop flows when return path/state ownership changes.

Linux ECMP examples:

- `ip route add 10.0.0.0/24 nexthop via 192.0.2.1 dev eth0 weight 1 nexthop via 192.0.2.2 dev eth1 weight 1`
- resilient ECMP support (kernel 5.11+ class and platform-dependent implementations) reduces remap churn when next-hop set changes.

Failure behavior:

- when one next-hop fails, remaining next-hops absorb load.
- immediate rehash can create bursty retransmits/resets if connection affinity is not preserved.

### 5) Anycast
Definition:

- multiple nodes advertise the same service prefix/IP.
- routing sends client to topologically nearest advertisement.

Mechanism:

- every anycast site originates same prefix via BGP.
- best-path process picks closest/preferred path at each upstream hop.

Common uses:

- DNS resolvers and root infrastructure (for example root-server anycast, `8.8.8.8`, `1.1.1.1`)
- CDN edge entry points
- DDoS sink/scrubbing entry
- globally distributed load-balancer front doors (including Maglev-style deployments)

Failure behavior:

- node/site failure triggers route withdrawal.
- traffic re-converges to remaining sites at BGP timescale (convergence window is the BGP convergence interval).

Anycast with TCP:

- routing shift mid-session can move packets to a different backend/site and break connection state.
- best fit is stateless or short-lived protocols (notably DNS/UDP), or anycast fronted by L7/session-affinity designs.

### 6) NAT and connection tracking
SNAT/MASQUERADE:

- rewrites source IP/port for outbound flows from private space.
- requires conntrack state for reply mapping.

DNAT:

- rewrites destination (VIP/port-forward patterns).
- commonly used by load balancers and ingress gateways.

Conntrack table behavior:

- finite state table for tracked flows.
- exhaustion causes new-flow drops/timeouts despite healthy links.
- inspect with `conntrack -S` and `/proc/net/nf_conntrack` (or nftables counters depending platform).

Conntrack x ECMP:

- connection state is path/device-local in many designs.
- rehashing a flow onto a different stateful device can produce asymmetric drops/resets.

Hairpin NAT:

- internal client targets external VIP that resolves back into same private domain.
- success depends on loopback NAT behavior, policy symmetry, and implementation-specific handling (including cases where DSR-style designs avoid hairpin translation).

### 7) Common routing failure patterns
- Routing loop: packets bounce until TTL expires (`ICMP time exceeded`).
- Route leak: unintended internal prefixes propagated externally; mitigated with prefix filters and community policy guards.
- BGP flap: session oscillation from instability, MTU/control-plane mismatch, timer/buffer issues.
- Black hole: route exists but packets dropped silently on path.
- Asymmetric routing: forward/return mismatch breaks stateful firewall/NAT assumptions.
- ECMP rehash storm: topology maintenance remaps many active flows simultaneously.

### 8) Routing at datacenter scale
Leaf-spine:

- every leaf connects to every spine.
- host-to-host path is usually two L3 hops (leaf -> spine -> leaf) plus ECMP fanout.

Datacenter BGP model:

- often eBGP underlay between leaf and spine with distinct ASNs per role/device.
- reduces iBGP full-mesh complexity and keeps failure domains explicit.

Route redistribution:

- controlled exchange between kernel/FIB, BGP, and possibly OSPF/IS-IS domains.
- policy mistakes here create feedback loops, leaks, and hard-to-debug path oscillation.

VXLAN/EVPN:

- VXLAN encapsulates L2 segments over L3 underlay using VTEPs.
- BGP EVPN distributes MAC/IP reachability and VTEP metadata.
- common in modern CNIs and DC fabrics (for example Calico/Cilium deployments depending mode).

## Operational Relevance
- Routing design sets failure-domain boundaries and reconvergence SLOs.
- Fast failure detection (BFD), deterministic policy, and stable ECMP behavior are first-order reliability controls.
- Anycast and ECMP improve scale and resiliency only if state handling is explicit.
- NAT/conntrack capacity is a routing-adjacent bottleneck that frequently masquerades as random network instability.
- MTU mismatches remain one of the fastest ways to create partial reachability: `1500` bytes is still the default Ethernet assumption, `9000` is common for engineered jumbo domains, and `1280` is the minimum IPv6 MTU.

## Debugging / Failure Scenarios
### 1) BGP established, one-way blackhole
1. Verify both directions with `traceroute`/`mtr` from each endpoint.
2. Confirm route exists in RIB and FIB (`show bgp`, `ip route get`).
3. Validate next-hop reachability and ARP/ND adjacency.
4. Check ACL/conntrack/NAT state asymmetry on middleboxes.
5. Correlate with recent withdrawals/ECMP member changes.

### 2) Sudden connection resets during maintenance
1. Confirm ECMP next-hop set changed and flows were rehashed.
2. Check whether stateful services/firewalls required path affinity.
3. Use resilient hashing or drain sequence before removing next-hop.
4. Re-run with connection-drain and observe retransmit/reset deltas.

### 3) Intermittent reachability to one prefix
1. Inspect BGP flap history and hold/BFD event logs.
2. Check route dampening suppression state.
3. Validate MTU and control-plane policing on peer links.
4. Compare accepted prefix/policy across neighbors.

### 4) NAT gateway appears healthy but clients cannot open new flows
1. Check conntrack utilization and insertion-failure counters.
2. Inspect SNAT port-space exhaustion and timeout settings.
3. Verify asymmetric return path is not bypassing owning state node.
4. Add capacity/sharding and rebalance egress policy.

### 5) Anycast latency/regional shift anomaly
1. Validate BGP announcements and upstream path preference changes.
2. Compare per-region anycast hit ratios and RTT.
3. Check for partial site withdrawal, policy leak, or prepending error.
4. Confirm long-lived TCP traffic is not pinned to unstable anycast edge.

## Observability
High-signal command set:

```bash
# Host routing view
ip route
ip route get 203.0.113.10
ip rule
ip route show table all

# Conntrack/NAT state
conntrack -S
conntrack -L | head
cat /proc/net/nf_conntrack | head

# Path diagnostics
mtr -rwzbc 100 203.0.113.10
traceroute -n 203.0.113.10

# FRRouting examples
vtysh -c 'show bgp summary'
vtysh -c 'show bgp ipv4 unicast 203.0.113.0/24'
vtysh -c 'show bfd peers'

# BIRD examples
birdc show protocols
birdc show route for 203.0.113.0/24 all
```

Metrics and events to track:

1. BGP session state changes, flap rate, hold/BFD timeout counts.
2. Prefix count deltas by neighbor and unexpected withdrawal spikes.
3. ECMP next-hop health and per-path utilization skew.
4. Conntrack occupancy, insertion failures, and eviction rate.
5. Anycast regional traffic distribution and RTT drift.

## References
- RFC 4271 (BGP-4): https://www.rfc-editor.org/rfc/rfc4271
- RFC 2992 (Analysis of an Equal-Cost Multi-Path Algorithm): https://www.rfc-editor.org/rfc/rfc2992
- RFC 7938 (Use of BGP for Routing in Large-Scale Data Centers): https://www.rfc-editor.org/rfc/rfc7938
- RFC 4456 (BGP Route Reflection): https://www.rfc-editor.org/rfc/rfc4456
- RFC 5065 (BGP Confederations): https://www.rfc-editor.org/rfc/rfc5065
- RFC 1997 (BGP Communities Attribute): https://www.rfc-editor.org/rfc/rfc1997
- RFC 8092 (BGP Large Communities): https://www.rfc-editor.org/rfc/rfc8092
- Linux `ip-route(8)` man page: https://man7.org/linux/man-pages/man8/ip-route.8.html
- FRRouting documentation: https://docs.frrouting.org/
- BIRD documentation: https://bird.network.cz/?get_doc
- Juniper ECMP overview: https://www.juniper.net/documentation/
- Arista EOS ECMP documentation: https://www.arista.com/en/support/toi/eos

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Routing on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Routing is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Routing is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
