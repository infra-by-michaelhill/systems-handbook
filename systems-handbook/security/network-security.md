---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - security/foundations.md
---

# Network Security

## Key Questions
Questions this page equips you to answer:

1. Two pods in the same namespace should not be able to communicate. How do you enforce this with Kubernetes network policy, and how do you verify it?
2. A service mesh is configured in PERMISSIVE mTLS mode. What does this mean for the security posture and why is it a transitional state?
3. An inference service is compromised. What network controls limit the blast radius?
4. Egress network policies block all external traffic. A data pipeline needs to pull data from S3. How do you allow S3 access without opening general internet egress?

## Mental Model

Network security is about enforcing the principle that communication between components should require explicit authorization, not be open by default. The failure mode in Kubernetes is the opposite of the failure mode in traditional networks: in a Kubernetes cluster without network policies, everything can reach everything. Default-open is the wrong default.

The correct posture: default-deny at both ingress and egress, then add explicit allow rules for known-good traffic paths. This is the network equivalent of the IAM principle: deny everything, then explicitly allow what is needed.

**Defense in depth for network**: network policies reduce the blast radius of a compromised pod (it cannot reach arbitrary services), mTLS ensures that network access does not imply trust (the request must be authenticated), and egress controls prevent data exfiltration.

## Control Flow / Architecture

### Kubernetes network traffic paths

```
External client
    │
    ▼ (TLS termination + JWT auth)
[Ingress Controller / API Gateway]  ← Layer 7 controls
    │
    ▼ (NetworkPolicy: allow from ingress namespace on port 8080)
[Inference Service pod]
    │           │           │
    ▼           ▼           ▼
[Model Store] [Cache]   [Logging]
  :2049         :6379      :9092
(NetworkPolicy enforces: inference → model-store:2049 only)
```

### mTLS enforcement levels

```
DISABLED → PERMISSIVE → STRICT

DISABLED: plaintext only, no mTLS possible
    ↓
PERMISSIVE: accepts both mTLS and plaintext
  (migration state — old services can still connect)
    ↓
STRICT: mTLS required, plaintext rejected
  (secure state — all connections authenticated)
```

## Internal Mechanics

### 1. Kubernetes NetworkPolicy: default-deny

Without any NetworkPolicy, all pods in a cluster can reach all other pods on any port. The first step is a default-deny policy in each namespace.

```yaml
# Default deny all ingress and egress in the inference namespace
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-all
  namespace: inference
spec:
  podSelector: {}  # matches all pods in the namespace
  policyTypes:
  - Ingress
  - Egress
  # No ingress or egress rules = deny all
```

After this policy, no pod in `inference` can send or receive any traffic. Add explicit allow rules for each required traffic path:

```yaml
# Allow inference-worker pods to receive traffic on port 8080
# from the api-gateway namespace only
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-inference-ingress
  namespace: inference
spec:
  podSelector:
    matchLabels:
      app: inference-worker
  policyTypes:
  - Ingress
  ingress:
  - from:
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: api-gateway
      podSelector:
        matchLabels:
          app: api-gateway
    ports:
    - protocol: TCP
      port: 8080
---
# Allow inference-worker to reach model-storage on NFS port
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-inference-to-storage
  namespace: inference
spec:
  podSelector:
    matchLabels:
      app: inference-worker
  policyTypes:
  - Egress
  egress:
  - to:
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: storage
      podSelector:
        matchLabels:
          app: model-storage
    ports:
    - protocol: TCP
      port: 2049  # NFS
---
# Allow DNS resolution (required for all egress to work)
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-dns
  namespace: inference
spec:
  podSelector: {}
  policyTypes:
  - Egress
  egress:
  - to:
    - namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: kube-system
      podSelector:
        matchLabels:
          k8s-app: kube-dns
    ports:
    - protocol: UDP
      port: 53
    - protocol: TCP
      port: 53
```

**Preventing intra-namespace communication** (two pods in the same namespace that should not communicate):
```yaml
# Use podSelector to match only the allowed communicating pods
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: isolate-gpu-jobs
  namespace: training
spec:
  podSelector:
    matchLabels:
      role: training-job
  policyTypes:
  - Ingress
  - Egress
  ingress:
  - from:
    - podSelector:
        matchLabels:
          role: training-coordinator  # only coordinator can send to jobs
  egress:
  - to:
    - podSelector:
        matchLabels:
          role: training-coordinator  # jobs can only reply to coordinator
```

**Verification**:
```bash
# Test that the policy is enforced (using a debug pod in the same namespace)
kubectl run policy-test --image=busybox --rm -it --namespace=inference \
  -- wget --timeout=5 http://other-service.inference.svc.cluster.local:8080 2>&1
# Should output: wget: download timed out (policy in effect)

# Or use Cilium's policy verdict if using Cilium CNI
kubectl exec -n kube-system -l k8s-app=cilium -- cilium policy verdict \
  --src-identity <inference-worker-identity> \
  --dst-identity <other-service-identity> \
  --dport 8080/TCP
```

### 2. Istio mTLS: PeerAuthentication and AuthorizationPolicy

Istio enforces mTLS at the service mesh level, transparent to applications. Every pod gets an Envoy sidecar that handles TLS on behalf of the application.

```yaml
# Enforce strict mTLS for all services in the inference namespace
apiVersion: security.istio.io/v1beta1
kind: PeerAuthentication
metadata:
  name: default
  namespace: inference
spec:
  mtls:
    mode: STRICT  # Reject all plaintext; require valid mTLS from Istio CA
```

**PERMISSIVE mode** accepts both mTLS and plaintext. It is a transitional state for migrating services into the mesh:
- Use PERMISSIVE while rolling out Istio sidecars. Old services without sidecars use plaintext; new services with sidecars use mTLS.
- PERMISSIVE does not provide authentication guarantees. A pod without a valid certificate can still connect.
- The migration path: deploy sidecars → verify mTLS connectivity → switch to STRICT → verify no plaintext connections (check Kiali or Istio telemetry).

**AuthorizationPolicy** provides L7 access control on top of mTLS:
```yaml
# Allow only api-gateway to call inference-worker's HTTP endpoints
apiVersion: security.istio.io/v1beta1
kind: AuthorizationPolicy
metadata:
  name: inference-worker-authz
  namespace: inference
spec:
  selector:
    matchLabels:
      app: inference-worker
  action: ALLOW
  rules:
  - from:
    - source:
        principals: ["cluster.local/ns/api-gateway/sa/api-gateway"]
  - to:
    - operation:
        methods: ["POST"]
        paths: ["/v1/completions", "/v1/chat/completions"]
```

**Verify mTLS is active**:
```bash
# Check that the connection between two services uses mTLS
istioctl x authz check <pod-name>

# Kiali dashboard shows mTLS lock icons on service graph edges

# Check Envoy stats for TLS handshakes
kubectl exec -it <pod-name> -c istio-proxy -- \
  pilot-agent request GET stats | grep ssl.handshake
```

### 3. Egress controls and S3 access without general internet egress

Default-deny egress blocks all external traffic. A data pipeline that needs S3 access has three options:

**Option 1: VPC endpoint for S3 (recommended)**

A VPC endpoint routes S3 traffic through AWS's private network rather than the public internet. The traffic never leaves the AWS backbone.

```bash
# Create a VPC endpoint for S3 (AWS)
aws ec2 create-vpc-endpoint \
  --vpc-id vpc-12345678 \
  --vpc-endpoint-type Gateway \
  --service-name com.amazonaws.us-east-1.s3 \
  --route-table-ids rtb-12345678

# The endpoint adds a route to the VPC route table:
# 0.0.0.0/0  →  igw-xxx  (default)
# 3.5.0.0/16 →  vpce-xxx  (S3 CIDR → VPC endpoint, no public internet path)
```

The Kubernetes egress policy allows access to S3 IP prefixes without opening general internet egress:
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-s3-via-vpc-endpoint
  namespace: training
spec:
  podSelector:
    matchLabels:
      app: data-pipeline
  policyTypes:
  - Egress
  egress:
  - to:
    - ipBlock:
        cidr: 0.0.0.0/0
        except:
        - 10.0.0.0/8    # block private ranges
        - 172.16.0.0/12
        - 192.168.0.0/16
    ports:
    - protocol: TCP
      port: 443
  # Combined with the VPC route table pointing S3 traffic to VPC endpoint,
  # this allows S3 but traffic never reaches the public internet
```

**Option 2: Allow specific S3 endpoint FQDN via DNS**

Using Cilium's FQDN-based egress policies:
```yaml
apiVersion: cilium.io/v2
kind: CiliumNetworkPolicy
metadata:
  name: allow-s3-fqdn
  namespace: training
spec:
  endpointSelector:
    matchLabels:
      app: data-pipeline
  egressDeny:
  - toEntities: ["world"]
  egress:
  - toFQDNs:
    - matchPattern: "*.s3.amazonaws.com"
    - matchPattern: "*.s3.us-east-1.amazonaws.com"
    toPorts:
    - ports:
      - port: "443"
        protocol: TCP
```

### 4. Blast radius of a compromised inference service

If an inference service pod is compromised (e.g., via a prompt injection attack that achieves code execution), what can the attacker do?

**Without network controls**:
- Connect to any service in the cluster (databases, caches, management APIs).
- Reach the cloud metadata service (`169.254.169.254`) and steal the node's IAM role credentials.
- Connect to any external endpoint (call out to attacker-controlled infrastructure, exfiltrate data).

**With proper network controls in place**:
```
Inference pod is compromised. Attacker has code execution.
    │
    ├── Egress to model-storage:2049 ── ALLOWED (expected traffic)
    ├── Egress to logging:9092 ── ALLOWED
    ├── Egress to database:5432 ── BLOCKED by NetworkPolicy
    ├── Egress to metadata service (169.254.169.254) ── BLOCKED by NetworkPolicy
    ├── Egress to any other internal service ── BLOCKED
    └── Egress to external internet ── BLOCKED
```

The attacker is confined to the surfaces explicitly permitted for the inference service. They can read model weights (expected) and write to the logging pipeline (expected), but cannot pivot to the database, steal IAM credentials, or exfiltrate data externally.

**Metadata service protection** (critical for cloud clusters):
```yaml
# Block access to AWS/GCP/Azure metadata service from pods
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: block-metadata-service
  namespace: inference
spec:
  podSelector: {}
  policyTypes:
  - Egress
  egress:
  - to:
    - ipBlock:
        cidr: 0.0.0.0/0
        except:
        - 169.254.169.254/32  # AWS metadata service
        - 169.254.0.0/16      # GCP metadata service
```

### 5. AI cluster network segmentation

AI training clusters require network segmentation across multiple fabrics:

```
Management plane (SSH, kubectl, Grafana, alerting)
  VLAN 10 / subnet 10.0.1.0/24
  ├── Jump hosts (only entry point)
  └── Firewall: allow SSH from corp VPN only

Training plane (GPU-to-GPU communication)
  VLAN 20 / RoCE fabric or InfiniBand
  ├── 10.0.2.0/24 (Ethernet control)
  └── InfiniBand fabric (separate physical network)
  Firewall: deny all external access; intra-cluster traffic only

Storage plane (checkpoint reads/writes)
  VLAN 30 / subnet 10.0.3.0/24
  ├── Lustre/NFS servers
  └── Object storage VPC endpoints
  Firewall: allow from training plane only

Inference plane (model serving)
  VLAN 40 / subnet 10.0.4.0/24
  ├── TGI/vLLM serving pods
  └── Access to model weight storage only
  Firewall: allow from API gateway only; deny from training plane
```

**The segmentation goal**: a compromised training node cannot reach the inference API, cannot modify model weights in the storage plane (read-only access), and cannot reach the management plane. Each plane has its own firewall rules.

### 6. Observability for network security

```bash
# Cilium Hubble: real-time traffic visibility
hubble observe --namespace inference --verdict DROPPED

# This shows which network policy drop rules are firing
# Useful for: verifying that default-deny is working, identifying unexpected traffic

# VPC Flow Logs: all traffic in and out of subnets
# Query for traffic that is not between expected sources and destinations
# Using Athena:
SELECT sourceaddress, destinationaddress, sourceport, destinationport, action
FROM vpc_flow_logs
WHERE action = 'REJECT'
  AND destinationaddress NOT IN (SELECT trusted_ip FROM allowlist)

# Istio telemetry: connection-level traffic metrics
# Alert on: new connections to unexpected services (graph topology change)
# Using PromQL:
istio_requests_total{destination_service_namespace="inference", source_workload_namespace!="api-gateway"}
```

## Operational Relevance

- **Network policies are not applied retroactively.** Adding a NetworkPolicy after a cluster has been running for months means existing connections may have already been established via paths that the policy would have blocked. Audit existing connections before enforcing.
- **CNI plugin matters.** Not all CNI plugins support all NetworkPolicy features. The basic Kubernetes NetworkPolicy spec is supported by most CNIs (Calico, Cilium, Weave). FQDN-based egress policies require Cilium or a similar extended CNI.
- **Service mesh adds latency.** Istio adds ~1ms of latency per service hop (Envoy sidecar processing). For AI inference where latency SLOs are tight, benchmark the overhead before enforcing STRICT mTLS cluster-wide.

## Debugging / Failure Scenarios

### Scenario: New NetworkPolicy breaks an existing service

1. Identify the failing pod and the connection it needs: `kubectl logs <pod>` → connection refused or timeout to specific endpoint.
2. Check existing NetworkPolicies in the pod's namespace: `kubectl get networkpolicies -n <namespace> -o yaml`.
3. Test connectivity from the pod: `kubectl exec -it <pod> -- wget --timeout=5 <target-service>:<port>`.
4. Use `kubectl describe pod` to see if Cilium/Calico is dropping packets.
5. Identify the missing allow rule: which selector, namespace, and port is needed.
6. Add the minimum allow rule and re-test.

## Observability

- **Policy drop rate by namespace**: Cilium `cilium_drop_count_total` or Calico `calico_denied_packets_total`. A spike indicates a new policy is blocking unexpected traffic.
- **Unexpected inter-namespace connections**: traffic from a namespace that should not communicate with another. Alert on any new service-to-service connection that wasn't observed in the previous 7 days.
- **mTLS handshake failure rate**: Istio `istio_tcp_connections_closed_total{response_flags="UF"}` (upstream connection failure). Indicates a service trying to connect without a valid certificate.
- **Metadata service access attempts**: any traffic to 169.254.169.254 that is blocked. Any traffic that is *not* blocked from an unexpected source is a critical alert.

## References
- Kubernetes NetworkPolicy documentation (kubernetes.io/docs/concepts/services-networking/network-policies).
- Istio security documentation (istio.io/latest/docs/concepts/security).
- Cilium documentation (docs.cilium.io/en/stable).
- NIST SP 800-204: Security Strategies for Microservices-based Application Systems.
- Calico network policy documentation (projectcalico.docs.tigera.io).

## Labs
- [token-scope-drill.md](labs/token-scope-drill.md)
- [stride-threat-model-lab.md](labs/stride-threat-model-lab.md)
