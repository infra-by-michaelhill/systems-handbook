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

# Load Balancing

## Key Questions
Questions this page equips you to answer:

1. gRPC load is concentrated on two of 20 pods behind ECMP. Why does this happen, and how do you fix it without changing application code?
2. When is L4 load balancing objectively better than L7, even if it gives you less routing flexibility?
3. Why can DSR dramatically improve throughput for response-heavy workloads, and what hidden operational constraints come with it?
4. How do you choose between consistent hashing ring, rendezvous hashing, and Maglev for minimizing disruption during backend churn?
5. Why do healthy probes pass while user latency explodes, and which outlier signals should remove a backend early?
6. What is the safe drain sequence for Kubernetes pods behind multiple proxy layers to avoid reset storms?
7. How do sticky sessions interact with autoscaling and failure domains, and when should you remove affinity entirely?
8. Why can anycast load balancers improve global availability but still break long-lived TCP sessions during routing shifts?
9. A single L7 proxy tier is saturating before backends. Which measurements prove LB saturation versus backend saturation?
10. TLS offload CPU is your bottleneck at peak connection rate. Which architectural changes provide the highest leverage?

## Mental Model
Load balancing is placement plus state management.

1. Placement chooses which backend handles a request/connection.
2. State management decides where connection/session/protocol state lives.
3. Failure handling determines how quickly traffic shifts when a backend degrades.

The key tradeoff:

- L4 gives lower overhead and high throughput but little application awareness.
- L7 gives rich routing and protocol control but adds hop cost, state, and operational complexity.

## Control Flow / Architecture
Common traffic path patterns:

1. L4/NAT proxy path: client -> LB (DNAT/SNAT/conntrack) -> backend -> LB -> client.
2. DSR path: client -> LB (inbound only) -> backend -> client (direct return).
3. L7 proxy path: client TCP/TLS terminates on LB; LB opens separate upstream connection(s) to backend pool.
4. Anycast/GSLB path: global steering picks region/edge first, regional LB then picks backend.

State placement:

- Per-flow state can live in conntrack tables (L4 NAT) or in proxy process memory (L7).
- Session/state affinity decisions determine failure blast radius and rebalance behavior.

## Internal Mechanics
### 1) Load balancing layers
L3/L4 load balancing:

- routes/forwards using IP and port tuples.
- no payload/header semantics beyond transport fields.
- very fast data plane; can be mostly stateless depending mode.
- common targets are `10^5-10^6+` concurrent connections with added hop cost in the low-microsecond class when the dataplane stays simple.

L7 load balancing:

- terminates transport session, parses protocol metadata (HTTP headers, gRPC method, URL path, cookies).
- routes per request/stream rather than per TCP connection.
- higher flexibility with higher CPU/memory overhead.
- practical costs are often `~100 us` to low-`ms` class added latency plus lower concurrent-connection scale than a comparable L4 dataplane.

When each is appropriate:

- L4: cache/database clusters, high-throughput low-latency service meshes with uniform backend behavior.
- L7: HTTP APIs, gRPC, WebSocket, canary/A-B routing, header-based policy.

### 2) L4 load balancing approaches
DNAT (stateful NAT LB):

- destination IP/port rewritten to selected backend.
- reply path often requires SNAT/conntrack symmetry.
- practical scaling is constrained by conntrack capacity and per-flow state.

DSR (Direct Server Return):

- LB handles inbound selection only.
- backend returns response directly to client, bypassing LB on egress.
- excellent for asymmetric workloads (large responses) because outbound does not consume LB bandwidth.
- backend typically needs VIP ownership/acceptance on loopback/secondary interface, with no source NAT on return path.

IP-in-IP / GRE for DSR:

- LB encapsulates packet to real server.
- server decapsulates and emits direct response to client.
- avoids strict shared-L2 requirements and can cross routed domains.

ECMP + stateless LB:

- route hash determines backend/next-hop.
- works best when backend tier is stateless or independently stateful per node.
- Maglev-style table mapping can preserve affinity while reducing remap on pool changes.

### 3) Consistent hashing
Why modulo hashing fails:

- `hash(key) % N` remaps most keys whenever `N` changes.
- pool scale events or failures break affinity and cause cache/session churn.

Consistent hashing ring:

- map backends to positions on a ring.
- key maps to first backend clockwise.
- adding/removing one backend remaps roughly `1/N` keyspace instead of near-total remap.

Rendezvous (HRW) hashing:

- compute score for each backend per key; pick highest score.
- deterministic and low-disruption on membership change.
- simple to implement without maintaining ring structures.

Maglev hashing:

- permutation/table-based mapping built for high-speed L4 load balancers.
- produces near-uniform spread and low churn under backend failures.
- commonly paired with ECMP/anycast frontend designs.

Virtual nodes:

- multiple points per backend improve balance when backend weights/capacities are non-uniform.

### 4) L7 load balancing
Connection lifecycle:

- LB terminates downstream client connection.
- LB opens/maintains separate upstream connections to backends.
- effectively two independent transport sessions per proxied flow.

Connection pooling:

- proxy reuses persistent upstream connections.
- critical for reducing handshake overhead and for HTTP/2 multiplexing efficiency.

Protocol-specific behavior:

- HTTP/1.1: balancing often appears connection/request coupled.
- HTTP/2 and gRPC: many streams multiplex over one TCP connection; connection-level balancing is insufficient.
- L7 termination is required to rebalance at request/stream level for gRPC/H2.

Header/method routing:

- host/path/header/gRPC method based policy supports canaries, version routing, tenancy, and targeted failover.

### 5) Health checking
Passive checks:

- infer backend health from observed real traffic errors/timeouts.
- low extra load, but detection can lag under sparse traffic.

Active checks:

- independent probes per backend.
- common forms: TCP connect, HTTP status/path, gRPC health protocol.

Key parameters:

- interval
- timeout
- healthy threshold (consecutive passes)
- unhealthy threshold (consecutive failures)

What checks miss:

- backend reachable but degraded (high latency, dependency failure, disk-full, partial threadpool starvation).
- add outlier detection (latency/error-rate based ejection) to complement binary health.

Cascading failure pattern:

- failed backend removed -> extra load on survivors -> survivors degrade/fail -> repeated eviction.
- mitigations: circuit breakers, concurrency limits, slow-start reintroduction, load-shedding.

### 6) Session affinity (sticky sessions)
Why affinity exists:

- application stores user/session state locally.
- repeat requests must hit same backend for correctness/performance.

Cookie affinity:

- LB injects backend identity token.
- subsequent requests route by cookie key.

IP-hash affinity:

- backend chosen from client IP hash.
- breaks under CGNAT/proxies where many users share one source IP.

Operational risk:

- backend loss invalidates many sticky sessions at once.
- choose between session migration, graceful drain, or redesign toward externalized/shared session state.

### 7) Connection draining
Purpose:

- remove backend without breaking in-flight work.

Drain lifecycle:

1. Mark backend as draining.
2. Stop assigning new connections/requests.
3. Let active sessions complete within timeout.
4. Force close remaining long-tail connections after deadline.
5. Remove backend from pool.

Drain timeout:

- must exceed longest expected request/stream lifetime or you convert graceful drain into hard reset.
- common drain windows are `30-300s`, but long-lived gRPC streams, WebSockets, and uploads often need materially longer values.

Kubernetes specifics:

- `preStop` hook plus `terminationGracePeriodSeconds` define app-side drain window.
- endpoint removal propagation through kube-proxy/Envoy is not instantaneous.
- race: pod exits before all data planes stop sending traffic.
- mitigation: fail readiness first, delay process exit, and keep grace window > propagation delay + max request time.

### 8) Anycast and global load balancing
Anycast LB:

- many LB nodes advertise one VIP.
- clients reach nearest healthy site, avoiding central choke points.

GeoDNS:

- DNS answer varies by resolver geography/policy.
- coarse steering compared to anycast, but can fail over quickly with low TTL.

GSLB:

- combines DNS steering with health and latency signals across regions.
- typical for active-active multi-region services.
- policy can optimize for latency, capacity, regulatory boundaries, or failover posture.

### 9) Common load-balancing failure patterns
- Thundering herd after backend restart: all instances cold, cache miss storms; mitigate with slow-start and staged re-entry.
- Asymmetric load under ECMP: hash imbalance and elephant connections; mitigate with weighted ECMP or L7 request balancing.
- Health checks pass but user path degraded: add latency-sensitive outlier ejection.
- LB bottleneck: proxy tier saturates CPU, file descriptors, or NIC queues before backend tier.
- TLS offload bottleneck: handshake-heavy traffic dominates CPU; mitigate with session resumption, connection reuse, and hardware acceleration.

## Operational Relevance
- Load balancing policy directly determines p99 latency, failure blast radius, and recovery behavior.
- Wrong state placement (conntrack/proxy/session) turns routine node churn into user-visible outages.
- For multiplexed protocols (H2/gRPC), request-level balancing and outlier handling matter more than raw connection count.
- Global availability depends on coordinated regional steering (anycast/GSLB) and local drain discipline.

## Debugging / Failure Scenarios
### 1) gRPC load concentrated on a few pods
1. Verify balancing mode is connection-level versus request/stream-level.
2. Check whether H2 long-lived connections pin many streams to few backends.
3. Enable/validate L7 stream-aware LB policy and upstream connection pool settings.
4. Add outlier ejection and slow-start for rejoining endpoints.

### 2) Frequent resets during deployment rollouts
1. Confirm backend drain sequence and timeout versus max in-flight request duration.
2. Check Kubernetes endpoint propagation delay versus pod termination timing.
3. Verify readiness transitions occur before process shutdown.
4. Correlate reset spikes with backend removal/addition timestamps.

### 3) Healthy probes, bad user latency
1. Compare active probe latency to real request latency percentile.
2. Inspect backend dependency health (DB/cache) and saturation.
3. Enable passive failure/outlier detection with latency thresholds.
4. Check queue depth and upstream connection reuse behavior.

### 4) L4 NAT LB dropping new connections
1. Check conntrack occupancy and insertion failure counters.
2. Inspect SNAT port exhaustion and timeout tuning.
3. Verify return-path symmetry to preserve conntrack state ownership.
4. Scale horizontally or shard flows by source prefix/mark.

### 5) Anycast regional failover instability
1. Validate route announcements/withdrawals and BGP convergence timing.
2. Compare per-region LB load and error rate after failover.
3. Ensure session-affinity and retry policy are region-aware.
4. Confirm long-lived TCP traffic is not assumed anycast-stable across path shifts.

## Observability
High-signal checks:

```bash
# Socket and queue pressure on LB nodes
ss -s
ss -tnp state established '( sport = :443 or sport = :80 )'

# NIC and packet/drop counters
ip -s link
ethtool -S <iface>

# Conntrack/NAT state (L4 NAT mode)
conntrack -S
cat /proc/sys/net/netfilter/nf_conntrack_count
cat /proc/sys/net/netfilter/nf_conntrack_max
ipvsadm -L --stats

# Kubernetes endpoint/drain visibility
kubectl get endpoints,endpointslices -n <ns> <service>
kubectl describe pod <pod> -n <ns>

# Envoy / HAProxy examples
curl -s http://127.0.0.1:9901/clusters
curl -s http://127.0.0.1:9901/stats | grep -E 'upstream_rq_(5xx|timeout)|outlier|cx_'
echo "show stat" | socat - /run/haproxy/admin.sock
```

Metrics to alert on:

1. Backend skew (requests/connections per backend distribution).
2. LB saturation (CPU, listener backlog, open connections, upstream queue depth).
3. Health-state churn rate (flap frequency).
4. Drain-related reset/error spikes during rollouts.
5. TLS handshake rate and handshake failure/latency.

## References
- Maglev paper (Google, 2016): https://research.google/pubs/pub44824/
- HAProxy documentation: https://www.haproxy.org/#docs
- Envoy load balancing architecture: https://www.envoyproxy.io/docs/envoy/latest/intro/arch_overview/upstream/load_balancing/load_balancing
- NGINX load balancing documentation: https://nginx.org/en/docs/http/load_balancing.html
- RFC 2992 (ECMP analysis): https://www.rfc-editor.org/rfc/rfc2992
- Consistent Hashing (Karger et al., 1997): https://www.cs.princeton.edu/courses/archive/fall09/cos518/papers/chash.pdf
- Rendezvous hashing (HRW overview): https://en.wikipedia.org/wiki/Rendezvous_hashing
- Kubernetes Services documentation: https://kubernetes.io/docs/concepts/services-networking/service/
- Kubernetes EndpointSlice documentation: https://kubernetes.io/docs/concepts/services-networking/endpoint-slices/
- Google SRE book, load balancing chapter: https://sre.google/sre-book/load-balancing-frontend/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Load Balancing on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Load Balancing is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Load Balancing is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
