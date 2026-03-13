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

# Security Foundations

## Key Questions
Questions this page equips you to answer:

1. A new internal service handles model weights. Walk through STRIDE for this service. Which threat categories are highest priority?
2. "Our network is private so we don't need mTLS between services." What threat does this reasoning fail to address?
3. You need to grant a third-party vendor access to a monitoring dashboard. How do you apply least-privilege to this access grant?

## Mental Model

Security engineering is about **making attacks expensive relative to the value they yield**. A perfectly secure system is unusable; a usable system has an attack surface. The discipline is not eliminating risk — it is understanding which risks are worth accepting, which can be reduced cheaply, and which require investment.

The infrastructure engineer's frame: security failures are system design failures. A misconfigured IAM role, an unencrypted secret in an environment variable, or an unauthenticated internal API are engineering mistakes, not failures of vigilance. The right fix is automation and secure defaults, not telling engineers to be more careful.

## Control Flow / Architecture

### STRIDE threat categories

| Category | Question | Infrastructure example |
|---|---|---|
| **S**poofing | Can an attacker impersonate a legitimate identity? | Stolen JWT, forged service account token |
| **T**ampering | Can an attacker modify data in transit or at rest? | MitM on unencrypted internal HTTP, model weight file modification |
| **R**epudiation | Can an attacker deny having taken an action? | API call with no audit log, anonymous access to management plane |
| **I**nformation Disclosure | Can an attacker read data they shouldn't? | Unencrypted S3 bucket, secrets in environment variables, overly verbose error messages |
| **D**enial of Service | Can an attacker exhaust resources? | Unbounded GPU memory request, unauthenticated API with no rate limit |
| **E**levation of Privilege | Can an attacker gain capabilities beyond their authorization? | Container running as root, overly permissive IAM role |

### Data flow diagram (DFD) with trust boundaries

A DFD with trust boundaries is the starting artifact for threat modeling. Draw every component, every data flow, and every boundary where the trust level changes.

```
Internet
  │
  │  (untrusted)
  ▼
[API Gateway]  ──── jwt auth, rate limit, TLS termination
  │
  │  (authenticated, rate-limited)
  ▼
[Inference Service]  ──── reads weights, logs requests
  │                │
  ▼                ▼
[Model Storage]  [Logging Pipeline]
(S3/NFS)        (Kafka → S3)
```

Trust boundaries:
- Internet → API gateway: do not trust anything from the internet; validate everything.
- API gateway → inference service: trust that authentication has been done; do not trust the content of the request.
- Inference service → model storage: trust that the caller is the inference service (mTLS/IAM); do not trust files read from storage (validate before loading).

## Internal Mechanics

### 1. STRIDE applied to model weight service

For a service that stores and serves model weights:

**Spoofing (High priority)**: an attacker impersonates a legitimate service to retrieve weights. Mitigation: mutual authentication (mTLS or IAM role trust policy) for every request to the weight storage service. No unauthenticated read path.

**Tampering (High priority)**: an attacker modifies weights in storage to change model behavior. Mitigation: S3 Object Lock (WORM policy), weight file integrity verification (SHA256 hash checked at load time), immutable artifact registry with signed images.

**Repudiation (Medium)**: an engineer downloads weights without leaving an audit trail. Mitigation: S3 access logging and CloudTrail enabled; access logs shipped to an immutable store; alerts on unusual download patterns.

**Information Disclosure (Critical)**: weights exfiltrated to unauthorized parties. Mitigation: bucket policy restricts access to specific IAM roles; no public ACL; VPC endpoint access only (no public internet path); encryption at rest; DLP monitoring on outbound traffic from storage network.

**Denial of Service (Medium)**: a runaway job requests weights repeatedly, exhausting storage I/O bandwidth. Mitigation: rate limiting on the weight-serving endpoint; quota on data egress per service account per hour.

**Elevation of Privilege (High)**: a compromised inference service uses its storage access credentials to access other buckets or modify IAM policies. Mitigation: inference service IAM role restricted to read-only on the specific weight bucket; no IAM write permissions anywhere; resource-based bucket policy explicitly denies all other principals.

**Highest priority for weight service**: Information Disclosure and Tampering. Weights are the highest-value asset; exfiltration or corruption has irreversible consequences.

### 2. Why "private network" does not eliminate the need for mTLS

The claim "our network is private so we don't need mTLS" fails to address **lateral movement**: the threat from an attacker who has already compromised one component inside the network.

Concrete failure scenario:
1. An inference container is compromised via a vulnerability in a dependency (e.g., a deserialization exploit in an HTTP client library).
2. The attacker has network access to all other services on the same internal network.
3. Because internal services accept plain HTTP without authentication, the attacker can: read from the database, call internal admin APIs, read secrets from the metadata service.
4. Without mTLS, there is no mechanism to verify that the request comes from the inference service rather than from the compromised container.

mTLS addresses this because: every service must present a valid certificate issued by a trusted CA. A compromised container cannot forge a certificate for a different service. Even if the attacker has network access, they cannot impersonate a legitimate service.

**The assume-breach principle**: design systems under the assumption that at least one component is already compromised. "Private network" does not mean "uncompromised network." Defense in depth means that compromise of one component does not give access to all other components.

### 3. Defense-in-depth for AI infrastructure

No single control is sufficient. The layers:

```
Layer 1: Network isolation
  Training network, inference network, and management network on separate VLANs/subnets
  Default-deny network policy

Layer 2: Authentication
  mTLS between all internal services (Istio or SPIFFE/SPIRE)
  JWT for all external API requests

Layer 3: Authorization
  RBAC / IAM least-privilege per service
  No wildcard permissions

Layer 4: Secrets management
  Vault dynamic credentials
  No long-lived secrets in environment variables or config files

Layer 5: Audit logging
  Every request to sensitive endpoints logged (model weight access, inference API, admin APIs)
  Logs shipped to an immutable store in a separate account/environment

Layer 6: Supply chain
  Signed container images
  SBOM generation
  Dependency pinning
```

An attacker who defeats Layer 1 (network isolation) still encounters Layer 2 (authentication). An attacker who compromises a container with valid mTLS credentials is still limited by Layer 3 (authorization). Each layer is an independent stopping point.

### 4. Least-privilege for third-party vendor access

Concrete steps for granting a vendor access to a monitoring dashboard:

1. **Create a dedicated identity**: a service account or IAM user scoped only to this vendor. Never share an account used for other purposes.
2. **Scope the permission to the exact resource**: read access to the specific Grafana dashboard folder only; no access to alert configuration, data source management, or other dashboards.
3. **Use a time-bounded credential**: OAuth token with a 30-day expiry, or a session token that expires when the engagement ends. Document the expiry date.
4. **Require MFA** if the vendor access is interactive (human logging in, not a programmatic integration).
5. **Enable audit logging**: log every dashboard access (user, timestamp, resource, action). This is the evidence trail if the vendor's credentials are later compromised.
6. **Review and revoke at engagement end**: calendar reminder to revoke access when the vendor contract ends. Do not rely on the vendor to notify you.

**Principle**: grant the minimum access needed for the stated purpose, for the minimum time required, with the maximum visibility (audit logging).

### 5. Audit logging as a security primitive

Audit logs are the foundation of: incident investigation (what happened?), access governance (who has accessed what?), and compliance (can you prove access controls are working?).

**Minimum requirements for AI infrastructure audit logs**:
- **Who**: user identity, service account, or workload identity.
- **What**: resource accessed (model name, bucket path, API endpoint), action (read/write/delete), result (success/denied/error).
- **When**: UTC timestamp to millisecond precision.
- **Where**: source IP, source service name.

**Log integrity**: audit logs are useless if they can be modified by the entity being audited. Logs must be shipped to a separate environment where the infrastructure operator cannot modify them (a separate AWS account with Object Lock, a SIEM with write-once storage).

**Alert on audit log gaps**: if the audit log stream goes silent for > 5 minutes, alert. An attacker who can silence the audit log has effectively defeated this layer.

### 6. Security vs velocity

Security controls that block deployments or require manual approval for routine operations will be bypassed or worked around. The correct approach:

- **Secure defaults**: the default behavior is secure; insecure behavior requires explicit opt-in with visibility.
- **Automation over policy**: an automated admission webhook that rejects unsigned images is more reliable than a policy that says "engineers must only deploy signed images."
- **Visibility over blocking**: where automated blocking is not feasible, automated visibility (alerting on deviation from policy) still reduces risk.
- **Fix the sharp edges**: a secret accidentally committed to git is usually an engineer trying to do something quickly. The fix is to make the secure path (Vault, ESO) as easy as the insecure path.

## Operational Relevance

- **Threat models rot.** A threat model written at service launch is outdated when a new endpoint is added or a new data type is processed. Attach threat model reviews to architecture change reviews.
- **Security incidents are reliability incidents.** A DDoS attack, a credential compromise, or a data exfiltration are all production incidents. The incident management process applies: IC, timeline, mitigation-first, postmortem.
- **"Security debt" compounds.** Each deferred security control is an accepted risk. Track security debt the same way you track reliability debt — explicitly, with owners and due dates.

## Debugging / Failure Scenarios

### Scenario: Unauthorized access detected in audit logs

1. Identify the scope: what resources were accessed, when, by which identity?
2. Determine if the identity is legitimate: is this a known service account? Was this access expected?
3. If credential compromise suspected: revoke the credential immediately, even before root cause is known. The cost of a false positive (brief service disruption) is lower than the cost of continued unauthorized access.
4. Preserve evidence: take snapshots of audit logs before they roll over. Do not modify any affected resources until forensic review is complete.
5. Postmortem: how was this credential obtained? What data was accessed? What was the blast radius?

## Observability

- **Authentication failure rate**: alert on > 5× baseline authentication failures per service. Indicates credential scanning or brute-force attempt.
- **Unusual access patterns**: access to model weights outside business hours or from unexpected source IPs.
- **Audit log completeness**: monitor that audit log delivery is continuous; gap detection.
- **Overprivileged credentials in use**: regularly audit which IAM permissions are actually being used vs granted (AWS Access Analyzer, GCP Policy Analyzer).

## References
- Microsoft STRIDE documentation (microsoft.com/security/blog/2007/09/11/stride-chart).
- NIST SP 800-207: Zero Trust Architecture.
- CISA Zero Trust Maturity Model (cisa.gov).
- Anderson, Ross. "Security Engineering". Third edition. Wiley.
- OWASP Top 10 (owasp.org/www-project-top-ten).

## Labs
- [rbac-scope-lab.md](labs/rbac-scope-lab.md)
- [token-scope-drill.md](labs/token-scope-drill.md)
- [stride-threat-model-lab.md](labs/stride-threat-model-lab.md)
- [vault-kubernetes-auth-lab.md](labs/vault-kubernetes-auth-lab.md)
