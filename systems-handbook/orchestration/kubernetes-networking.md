---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - orchestration/foundations.md
---

## Key Questions
1. Trace a packet from Pod A to a Service ClusterIP backend Pod B. Where do routing and DNAT decisions occur in iptables, IPVS, and eBPF dataplanes?
2. Why does `ndots: 5` cause query amplification, and how does that inflate p99 latency for microservice call chains?
3. A NetworkPolicy is present but traffic still flows. Is the root cause policy semantics, label selection, CNI capability gap, or host-network bypass?
4. At what scale does kube-proxy iptables rule explosion become a measurable latency/CPU issue compared with IPVS or eBPF mode?
5. Why are NodePort services healthy while LoadBalancer services remain `Pending`, and which control-plane component owns that path?
6. What does Kubernetes "pod IP routability" require from underlay networking in overlay vs routed CNI models?
7. How do Flannel VXLAN, Calico BGP, and Cilium eBPF differ operationally under node churn and large service counts?
8. Which observability signals identify conntrack exhaustion vs DNS latency vs CNI route programming failures?

## Mental Model
Kubernetes networking is a composition of layers, not one subsystem.

- Pod network creation: CNI on each node.
- Service virtual IP translation: kube-proxy or eBPF replacement.
- Name resolution: CoreDNS and resolver behavior in pods.
- Policy enforcement: CNI dataplane features implementing NetworkPolicy semantics.

The Kubernetes contract is simple but strict:

- Every pod gets an IP.
- Pods can reach other pods without NAT in-cluster.
- Services provide stable virtual endpoints over changing pod backends.

Operational failures usually come from layer mismatch: control plane says endpoints exist, dataplane rules lag or DNS resolution path is slow.

## Control Flow / Architecture
### Pod creation network path
1. Scheduler binds pod to node.
2. Kubelet calls CRI runtime for pod sandbox.
3. Runtime invokes CNI plugin with `ADD` and network config.
4. CNI sets up veth pair, namespace interface, IP assignment, routes, and policy hooks.
5. Pod starts with routable IP.

CNI lifecycle verbs:

- `ADD`: create wiring.
- `DEL`: teardown.
- `CHECK`: optional consistency verification.

### Service traffic path
- ClusterIP:
  - Client sends to virtual IP.
  - Dataplane translates destination to one backend endpoint.
- NodePort:
  - Node listens on allocated high port and forwards to service backends.
- LoadBalancer:
  - Cloud controller programs external LB -> node/service targets.
- Headless:
  - No VIP; DNS returns pod records directly.

### DNS resolution path
1. App resolver reads `/etc/resolv.conf` in pod.
2. Resolver tries search domains according to `ndots` and query type.
3. CoreDNS resolves cluster records or forwards upstream.
4. Negative and positive caching influence repeated lookup cost.

## Internal Mechanics
### Kubernetes network model and underlay requirements
The model requires pod-to-pod reachability across nodes.

Implementation styles:

- Overlay (VXLAN/encap):
  - Encapsulates pod traffic over underlay IP network.
  - Simpler underlay requirements, added encapsulation overhead.
- Routed/BGP model:
  - Advertises pod CIDRs/routes into network fabric.
  - Better raw dataplane efficiency, tighter network integration demands.

### CNI plugin architecture
CNI is a local executable contract with JSON input/output.

Plugin responsibilities:

- Interface setup (veth or equivalent).
- IPAM interaction for address assignment.
- Route programming and gateway selection.
- Optional policy hooks and cleanup behavior.

Kubelet does not implement dataplane; it delegates to CNI and only reports success/failure.

### Flannel vs Calico vs Cilium (mechanistic differences)
- Flannel:
  - Primarily simple pod networking (often VXLAN).
  - Limited/no native NetworkPolicy enforcement by itself.
- Calico:
  - Supports routed or encapsulated modes.
  - NetworkPolicy enforcement with iptables/eBPF options; BGP routing model in many deployments.
- Cilium:
  - eBPF-based dataplane replacing significant iptables/kube-proxy paths.
  - Policy and observability integrated at flow identity level.

Selection implications:

- Operational skill in network routing vs overlay operations.
- Service count and rule scale.
- Need for richer policy/observability at L3-L7.

### kube-proxy modes
#### iptables mode
- Programs NAT/filter chains with per-service/backend rules.
- Load balancing via probabilistic rule traversal.
- Scaling issue: large rule sets increase update churn and lookup overhead.
- In practice, clusters with `~5000+` services or very large EndpointSlice sets often start to feel rule-sync and CPU costs here first.

#### IPVS mode
- Uses kernel IPVS tables for service load balancing.
- Better behavior for high service/backend counts than raw iptables chains.
- Still relies on surrounding netfilter/conntrack interactions.
- Operationally this is the usual next step once service count moves into the high-thousands to `10K+` range.

#### eBPF replacement
- Service translation and policy in BPF programs.
- Reduces dependency on large iptables chain management.
- Enables earlier packet decisions and richer flow telemetry.
- eBPF dataplanes such as Cilium often cut kube-proxy rule-churn pain and improve tail latency at larger service counts, but they trade that for higher kernel and CNI sophistication requirements.

### CoreDNS and resolver amplification
`ndots` behavior can multiply queries.

- With high `ndots`, short names trigger multiple search-path attempts before absolute resolution.
- In Kubernetes, default search path often includes multiple cluster domains.
- Negative caching can reduce repeated misses but stale behavior must be tuned.

Operational cost:

- Increased DNS QPS.
- Latency amplification per request chain.
- Hidden dependency where DNS tail latency becomes app tail latency.

### Service type mechanics
- `ClusterIP`: virtual service identity; backend changes handled by endpoint updates.
- `NodePort`: static port on each node for external reachability path.
- `LoadBalancer`: cloud provider integration creates external VIP and target mapping.
- `ExternalName`: DNS CNAME indirection only, no kube-proxy dataplane.
- Headless service:
  - Used for stateful peer discovery and direct endpoint addressing.

### NetworkPolicy semantics and gaps
Kubernetes NetworkPolicy is L3/L4 label/namespace based allow-listing model.

Common pitfalls:

- Plugin does not enforce policy (for example plain Flannel setups).
- Policy selects wrong pod labels or namespaces.
- Only ingress policy set; egress remains unrestricted by default model assumptions.
- HostNetwork or node-local paths bypass expected policy points.

### eBPF dataplane specifics (Cilium class)
- Hook points allow in-kernel decisions before deep netfilter traversal.
- Can implement service LB, policy enforcement, and telemetry with identity context.
- XDP can drop/filter earlier for DDoS or noisy traffic control.

## Operational Relevance
- Network path inefficiencies directly reduce application SLOs and training throughput.
- DNS misconfiguration is a high-frequency multiplier of tail latency.
- Service scalability depends on dataplane mode and conntrack health.
- Policy correctness depends as much on enforcement engine as YAML policy definitions.

Useful command set:

```bash
kubectl get svc,endpoints,endpointslices -A
kubectl get networkpolicy -A
kubectl exec -it <pod> -- cat /etc/resolv.conf
kubectl exec -it <pod> -- nslookup kubernetes.default.svc
cilium status
iptables-save | grep KUBE-
ipvsadm -Ln
conntrack -S
```

## Debugging / Failure Scenarios
### Scenario: Pod -> Service intermittent timeouts
1. Verify endpoint objects are populated and healthy.
2. Inspect kube-proxy/cilium agent rule programming lag.
3. Check conntrack table usage and drop counters.
4. Compare node-local behavior to isolate per-node dataplane drift.

### Scenario: DNS latency explosion
1. Check pod resolver config (`ndots`, search domains).
2. Measure CoreDNS request rate, cache hit/miss, upstream latency.
3. Identify query amplification from short-name lookups.
4. Reduce `ndots`, use FQDNs for hot paths, tune CoreDNS cache and replicas.

### Scenario: NetworkPolicy ineffective
1. Confirm CNI supports and has policy enforcement enabled.
2. Validate policy selectors match intended pods/namespaces.
3. Test ingress and egress paths separately.
4. Check for host-network or node-local traffic bypassing policy assumptions.

### Scenario: NodePort works, LoadBalancer pending
Likely causes:

- cloud-controller-manager unavailable or misconfigured.
- Cloud API permission/quota failure.
- Unsupported service annotations or target type mismatch.

### Scenario: Cross-node pod traffic broken after node restart
Likely causes:

- CNI route/overlay state not reconciled.
- BGP session down (routed CNIs).
- MTU mismatch causing fragmentation/drop issues.

## Observability
- CNI layer:
  - Pod IP allocation failures.
  - CNI add/del latency and error rates.
  - Route programming/BGP session status.
- Service dataplane:
  - kube-proxy sync duration and error counters.
  - Service/backend rule counts.
  - Conntrack utilization and eviction rates.
- DNS:
  - CoreDNS QPS, latency, SERVFAIL/NXDOMAIN rates, cache hit ratio.
  - Upstream resolver latency.
- Policy:
  - Allowed/denied flow counters by policy.
  - Policy update convergence time.
- End-to-end:
  - Pod-to-pod RTT and drop rate.
  - Request latency breakdown including DNS/connect phases.

## References
- Kubernetes networking model docs: https://kubernetes.io/docs/concepts/cluster-administration/networking/
- CNI specification: https://github.com/containernetworking/cni
- kube-proxy docs: iptables and IPVS operation.
- CoreDNS Kubernetes plugin docs: https://coredns.io/plugins/kubernetes/
- Calico architecture docs.
- Cilium docs and Hubble observability docs.
- Rice. "Container Networking: From Docker to Kubernetes".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Networking on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Networking is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Networking is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
