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
1. If an attacker compromises a Pod using a service account with `get secrets` in its namespace, what lateral movement and credential theft paths become possible?
2. Pod Security `restricted` blocks a workload. Which fields usually violate policy, and what is the minimal remediation path?
3. How do OPA/Gatekeeper and Kyverno differ in evaluation model and operational ergonomics for policy-as-code at scale?
4. etcd encryption at rest is enabled. Why can cluster-admin still read plaintext secrets via API, and what threat does encryption actually mitigate?
5. How does Workload Identity/IRSA mechanically exchange Kubernetes identity for cloud credentials, and why is it safer than static cloud keys in secrets?
6. Why are wildcard RBAC rules and broad ClusterRoleBindings the most common privilege-escalation root cause?
7. What Kubernetes NetworkPolicy cannot express without CNI extensions, and where do L7 controls fit?
8. Why is requesting `CAP_NET_ADMIN` high risk even in non-privileged pods?

## Mental Model
Kubernetes security is layered control, not a single feature.

- Identity and authorization: who can ask for what.
- Admission policy: what objects are allowed into cluster state.
- Runtime confinement: what process can do once running.
- Network/data protection: where traffic and secrets can flow.

Compromise prevention requires all layers. Any one weak layer can nullify the rest.

Security decisions are enforced at different times:

- Admission-time controls block bad config before execution.
- Runtime controls limit damage after execution begins.
- Audit/telemetry detects drift and abuse.

## Control Flow / Architecture
### Access and policy flow
1. Client authenticates to API server (user/service account/OIDC).
2. API server authorizes request via RBAC and configured authorizers.
3. Admission chain mutates/validates object against security policy.
4. Object persisted in etcd.
5. Kubelet/runtime enforce pod-level runtime security settings on node.

### Principal security control points
- RBAC and bindings (API permissions).
- Admission controllers/webhooks (policy gate).
- Pod Security Admission labels per namespace.
- CNI policy enforcement for network segmentation.
- Runtime seccomp/apparmor/capability and user settings.
- Secret storage and delivery path.

## Internal Mechanics
### RBAC model and common failure patterns
Objects:

- `Role` / `ClusterRole`
- `RoleBinding` / `ClusterRoleBinding`
- Subjects: `User`, `Group`, `ServiceAccount`

Key mechanics:

- Rules are additive allow, no explicit deny in RBAC model.
- ClusterRole can be bound namespaced or cluster-wide.
- Aggregated ClusterRoles compose rule sets via labels.

Misconfigurations:

- Wildcard verbs/resources (`*`).
- Excessive `cluster-admin` bindings.
- Service accounts bound to broad ClusterRoles when namespace Role suffices.

### Service account token mechanics
- Legacy tokens:
  - Secret-backed, long-lived, broad audience risk.
- Bound projected tokens:
  - Short-lived, audience-scoped, pod-bound claims.
  - In modern clusters these are typically around the `1h` lifetime class unless operators intentionally change defaults.

Validation path:

- API server verifies signature, issuer, audience, expiry.
- TokenReview API can validate in external integrations.

Workload Identity/IRSA pattern:

- Pod identity token is exchanged with cloud STS for short-lived cloud creds.
- No static cloud keys in Kubernetes secrets.

### Pod Security Standards (PSS)
Profiles:

- `privileged`
- `baseline`
- `restricted`

Operational use:

- `baseline` blocks well-known privilege-escalation patterns while still allowing many ordinary workloads.
- `restricted` is the hardened default target for most application namespaces and usually requires explicit remediation for legacy images or host-integrated agents.

Namespace labels define modes:

- `enforce`
- `audit`
- `warn`

`restricted` commonly blocks:

- Privileged containers.
- Host namespace access (`hostPID`, `hostNetwork`, `hostIPC`).
- HostPath volumes.
- Capability additions beyond safe baseline.
- Unsafe seccomp/user settings.

### Admission for security policy
- Mutating admission: can inject defaults/sidecars/labels.
- Validating admission: final policy gate.

OPA/Gatekeeper:

- Rego policy language, constraint templates/constraints.
- Strong expressiveness and policy reuse.

Kyverno:

- Kubernetes-native policy CRDs, YAML-centric pattern matching/mutation.
- Lower barrier for teams preferring declarative YAML over Rego.

Admission is the right enforcement point for configuration policy because it prevents insecure objects before runtime.

### Image supply chain controls
- Signing and provenance:
  - cosign/Sigstore signatures and attestations.
- Admission verification:
  - Reject unsigned/untrusted images at admission.
- Scanning:
  - Finds known CVEs pre-deploy.
  - Does not replace runtime controls or exploit detection.

### Network policy scope and gaps
Kubernetes NetworkPolicy provides L3/L4 allow rules by labels/namespaces/IP blocks.

Gaps:

- Native model lacks rich L7 semantics.
- External egress intent can be hard without stable CIDRs/FQDN-aware controls.
- Enforcement depends on CNI implementation.

Cilium and similar dataplanes can extend toward L7 policy and richer identity-based control.

### Runtime hardening
- seccomp:
  - `RuntimeDefault` preferred baseline.
  - Custom profiles for high-risk workloads.
- AppArmor/SELinux:
  - Mandatory access control profiles where supported.
- Capabilities:
  - Drop all by default, add minimal required.

`CAP_NET_ADMIN` risk:

- Can alter network interfaces/routes/firewall behavior inside namespace.
- Combined with other misconfigurations can aid escape/lateral movement.

### Secrets management boundaries
- etcd encryption at rest:
  - Protects stolen disk/snapshot scenarios.
  - Does not prevent authorized API reads.
- External secret managers:
  - ESO/Vault agent pattern limits secret sprawl and rotation burden.
- Trust boundary reality:
  - Cluster-admin can typically access all namespace secrets via API authority.

## Operational Relevance
- Security posture is mostly determined by defaults and guardrails, not ad hoc review.
- Admission policy and RBAC hygiene provide highest leverage for reducing blast radius.
- Runtime hardening reduces exploitability when admission misses something.
- Identity federation (Workload Identity) materially reduces credential leakage impact.

Practical command set:

```bash
kubectl auth can-i --as=system:serviceaccount:ns:sa get secrets -n ns
kubectl get role,rolebinding,clusterrole,clusterrolebinding -A
kubectl get ns --show-labels | grep pod-security
kubectl get validatingwebhookconfigurations,mutatingwebhookconfigurations
kubectl get secrets -A
```

## Debugging / Failure Scenarios
### Scenario: Namespace compromise via over-privileged service account
Actions:

1. Enumerate SA RBAC permissions and reachable secrets/configmaps.
2. Revoke/rotate exposed credentials.
3. Tighten Role/Binding scope and remove wildcard permissions.
4. Add admission checks preventing high-risk service account use.

### Scenario: Deployment rejected under PSS restricted
Typical fixes:

- Remove privileged mode and host namespace flags.
- Drop extra capabilities.
- Set `runAsNonRoot` and seccomp defaults.
- Replace hostPath with safer volume types.

### Scenario: Admission policy outage
- Fail-closed policies can block cluster writes if webhook backend fails.
- Fail-open policies preserve availability but allow policy bypass.

Response:

- Triage webhook service health quickly.
- Maintain break-glass policy for critical control-plane operations.
- Keep webhook timeout and match scope tight to reduce blast radius.

### Scenario: Secret leaked despite encryption at rest
Likely path:

- API-level read by over-privileged identity, not disk theft.

Actions:

- Audit API access.
- Reduce RBAC scope.
- Enable secret access monitoring and anomaly detection.

### Scenario: NetworkPolicy exists but exfil path remains
Likely causes:

- Missing egress policy.
- CNI enforcement gap.
- Traffic over path not governed by intended policy.

## Observability
- RBAC:
  - Audit log denied/allowed sensitive operations.
  - Drift in high-privilege bindings.
- Admission:
  - Webhook latency, timeout, reject rates.
  - Policy violation counts by namespace/team.
- Runtime:
  - seccomp/apparmor violation signals.
  - Capability usage and privileged pod count.
- Supply chain:
  - Unsigned image attempts.
  - Vulnerability scan trend and remediation SLA.
- Secrets:
  - Secret read access patterns.
  - Rotation age and stale secret inventory.

## References
- Kubernetes RBAC docs: https://kubernetes.io/docs/reference/access-authn-authz/rbac/
- Service account token projection docs.
- Pod Security Standards docs and KEP.
- OPA Gatekeeper docs: https://open-policy-agent.github.io/gatekeeper/
- Kyverno docs: https://kyverno.io/docs/
- Sigstore/cosign docs: https://docs.sigstore.dev/
- NIST SP 800-190 (Application Container Security Guide).
- "Kubernetes Security" texts by Liz Rice and collaborators.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Kubernetes Security on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Kubernetes Security is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Kubernetes Security is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
