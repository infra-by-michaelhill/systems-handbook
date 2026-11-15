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

# Identity and Access Management

## Key Questions
Questions this page equips you to answer:

1. A service account has `AdministratorAccess` in AWS because "the team couldn't figure out exactly what permissions it needed." What is the risk and how do you remediate it without breaking the service?
2. SPIFFE/SPIRE vs Kubernetes service accounts for mTLS. When do you need SPIFFE and when are Kubernetes service accounts sufficient?
3. A Kubernetes pod needs to read from S3. What is the secure pattern, and what is wrong with mounting an AWS access key as an environment variable?
4. An engineer leaves the company. What is the complete checklist for revoking their access?

## Mental Model

Identity and access management is about binding **who** to **what they can do**, with the minimum surface area possible. The three concepts are distinct:

- **Identity**: a stable, verifiable name — `system:serviceaccount:inference:weight-reader`, an IAM ARN, a SPIFFE URI.
- **Authentication**: proving you are who you claim to be — presenting a certificate, signing a JWT with a known key.
- **Authorization**: what an authenticated identity is allowed to do — read from this S3 bucket, call this Kubernetes API.

The failure modes are symmetric: over-permissioning (too much access — blast radius when credentials are compromised) and under-permissioning (too little access — engineers work around controls by using shared credentials). Both are security failures.

## Control Flow / Architecture

### The IAM evaluation model

```
Request arrives (who am I? what do I want to do? on what resource?)
    │
    ▼
Authentication: validate the credential (JWT signature, cert chain, IAM sig)
    │
    ▼
Authorization: evaluate policies
    ├── Identity-based policy (attached to the principal)
    ├── Resource-based policy (attached to the resource)
    └── Permission boundaries / SCPs (org-level guardrails)
    │
    ▼
Explicit deny > Explicit allow > Implicit deny
```

In AWS, the evaluation order is fixed: if any policy has an explicit Deny, the request is denied regardless of any Allow. If no policy has an explicit Allow, the request is denied. This means the default is denial — which is the right default.

### RBAC decision model

```
Use RBAC when:                          Use ABAC when:
- Roles map to job functions            - Fine-grained access based on resource tags
- Bounded number of roles (~100)        - Multi-tenancy: access determined by
- Permissions are stable                  resource ownership attributes
- Auditing by role is sufficient        - RBAC would require 1000s of roles
```

RBAC is the right default for most infrastructure. ABAC adds complexity and is harder to audit.

## Internal Mechanics

### 1. Kubernetes RBAC

Kubernetes RBAC: Roles and ClusterRoles define permissions; RoleBindings and ClusterRoleBindings bind roles to subjects (users, groups, service accounts).

```yaml
# Scope: namespace-scoped role (inference namespace only)
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata:
  name: weight-reader
  namespace: inference
rules:
- apiGroups: [""]
  resources: ["configmaps"]
  verbs: ["get", "list"]
  resourceNames: ["model-config"]  # restrict to specific resource names
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata:
  name: inference-weight-reader
  namespace: inference
subjects:
- kind: ServiceAccount
  name: inference-worker
  namespace: inference
roleRef:
  kind: Role
  name: weight-reader
  apiGroup: rbac.authorization.k8s.io
```

**Principle of least privilege in RBAC**:
- Namespace-scoped Role over ClusterRole when the access is limited to one namespace.
- `resourceNames` to restrict to specific resource instances.
- Individual verbs (`get`, `list`) not wildcard (`*`).
- One ServiceAccount per Deployment, not shared accounts.

**Auditing RBAC**:
```bash
# What can this service account do?
kubectl auth can-i --list --as=system:serviceaccount:inference:inference-worker -n inference

# Who can do something sensitive?
kubectl get rolebindings,clusterrolebindings -A -o json | \
  jq '.items[] | select(.roleRef.name == "cluster-admin") | .subjects'
```

### 2. AWS IAM: remediation for AdministratorAccess

A service account with `AdministratorAccess` has implicit permission to do anything in the AWS account. Remediation without breaking the service:

**Step 1: discover what the service actually uses.**
```bash
# AWS Access Analyzer or CloudTrail last-accessed data
aws iam generate-service-last-accessed-details --arn arn:aws:iam::123:role/service-role
aws iam get-service-last-accessed-details --job-id <job-id>
```
This tells you which AWS services have been accessed in the last 90 days.

**Step 2: generate a policy from actual usage.**
```bash
# CloudTrail → Athena or S3 Select to find all API calls
aws cloudtrail lookup-events \
  --lookup-attributes AttributeKey=Username,AttributeValue=service-role \
  --start-time 2026-01-01 \
  --output json | jq '.Events[].CloudTrailEvent | fromjson | .eventName' | sort -u
```

**Step 3: draft and test a least-privilege policy.**
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:ListBucket"
      ],
      "Resource": [
        "arn:aws:s3:::model-weights-prod",
        "arn:aws:s3:::model-weights-prod/*"
      ]
    }
  ]
}
```

**Step 4: attach the new policy as a Permission Boundary first** (the boundary limits max permissions without removing the AdministratorAccess policy). Monitor in staging for access denied errors. Once validated, replace AdministratorAccess with the least-privilege policy.

**The risk while unremediated**: if the service is compromised (via a dependency vulnerability, SSRF, or container escape), an attacker with the service's credentials can create IAM users, exfiltrate any data in the account, disable CloudTrail, and establish persistence. `AdministratorAccess` means total account compromise.

### 3. Secure S3 access from Kubernetes pods

**Wrong pattern — environment variable secrets**:
```yaml
env:
- name: AWS_ACCESS_KEY_ID
  value: AKIAIOSFODNN7EXAMPLE  # hardcoded
- name: AWS_SECRET_ACCESS_KEY
  valueFrom:
    secretKeyRef:
      name: aws-creds
      key: secret
```

Problems: long-lived credentials stored in etcd (Kubernetes Secret); visible to anyone with `kubectl get secret`; no automatic rotation; if the pod is compromised, credentials remain valid until manually rotated; no pod-level audit trail.

**Correct pattern — IRSA (IAM Roles for Service Accounts)**:
```yaml
# Service account annotation links to IAM role
apiVersion: v1
kind: ServiceAccount
metadata:
  name: s3-reader
  namespace: inference
  annotations:
    eks.amazonaws.com/role-arn: arn:aws:iam::123456789012:role/inference-s3-reader
---
# IAM role trust policy allows this specific service account
{
  "Principal": {
    "Federated": "arn:aws:iam::123:oidc-provider/oidc.eks.us-east-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B716D3041E"
  },
  "Condition": {
    "StringEquals": {
      "oidc.eks.us-east-1.amazonaws.com/id/EXAMPLED539D4633E53DE1B716D3041E:sub":
        "system:serviceaccount:inference:s3-reader"
    }
  }
}
```

The pod's service account JWT is exchanged for a short-lived AWS credential (valid 1 hour). No long-lived key exists. The IAM role is scoped to read-only access on the specific bucket.

### 4. SPIFFE/SPIRE workload identity

SPIFFE (Secure Production Identity Framework For Everyone) provides workload identity that works across environments (Kubernetes, VMs, on-premises, cloud).

**Core concept**: every workload gets a SVID (SPIFFE Verifiable Identity Document) — an X.509 certificate with a URI SAN: `spiffe://trust-domain/ns/inference/sa/weight-reader`. The workload uses this certificate for mTLS. The certificate has a short TTL (1 hour typical) and is automatically rotated by SPIRE.

**When to use SPIFFE over Kubernetes service accounts**:
- Cross-cluster mTLS (two Kubernetes clusters need to authenticate to each other).
- Hybrid environments (VMs and Kubernetes pods need a unified identity model).
- Multi-cloud mTLS (AWS + GCP + on-premises).
- When Istio or Linkerd service mesh is not used but mTLS is required.

**When Kubernetes service accounts are sufficient**:
- mTLS within a single cluster handled by a service mesh (Istio handles cert issuance from its internal CA).
- AWS/GCP API access using IRSA or Workload Identity (no SPIFFE needed for cloud API auth).

**SPIRE architecture**:
```
SPIRE Server (cluster-level)
  ├── Validates node attestation (kubelet API, cloud instance identity)
  ├── Maintains registration entries (maps k8s SA → SPIFFE URI)
  └── Issues SVIDs via Workload API

SPIRE Agent (daemonset on each node)
  ├── Attests the node to the SPIRE Server
  ├── Exposes Workload API (Unix socket /run/spire/sockets/agent.sock)
  └── Delivers SVIDs to workloads on the node

Workload
  └── Calls Workload API → receives SVID (X.509 + private key)
      └── Uses SVID for mTLS to other services
```

### 5. Credential lifecycle and rotation

Credential types by TTL:
| Type | Target TTL | Rotation mechanism |
|---|---|---|
| Human session token | 8–12 hours | SSO re-authentication |
| OIDC access token | ~1 hour | Automatic refresh via IdP/session middleware |
| OIDC refresh token | 7–30 days typical | IdP policy + forced re-auth on expiry or revocation |
| Service API key | 90 days max | Automated rotation (Vault, AWS Secrets Manager) |
| Cloud IAM credential (IRSA) | 1 hour | Automatic (STS AssumeRole) |
| Kubernetes ServiceAccount JWT | 1 hour (projected volume) | Automatic (kubelet) |
| mTLS certificate (Istio) | 24 hours | Automatic (Istiod) |
| SPIFFE SVID | 1 hour | Automatic (SPIRE agent) |

**Long-lived credentials are a red flag**. An API key that never expires will eventually be leaked (committed to git, included in a log, exfiltrated). The correct response is automatic rotation, not telling engineers to be careful.
Short-lived credentials only help if refresh is actually reliable: inconsistent token caching, stale sidecars, or clock skew between nodes and the issuer can make a healthy IAM design fail closed in production.

### 6. Break-glass access

Break-glass is just-in-time elevated access for emergency situations (production incident requiring manual database access, security incident requiring audit of another team's systems).

**Requirements**:
1. **JIT provisioning**: elevated role is not attached to the engineer's identity by default; it is provisioned on-demand.
2. **Time bound**: the elevated access expires automatically (e.g., 4 hours).
3. **Mandatory audit**: every action taken with the elevated access is logged, and the engineer acknowledges this before the access is granted.
4. **Automated follow-up**: access grant creates a ticket that requires postmortem or justification within 48 hours.

```bash
# Example: AWS SSO permission set "BreakGlass-DatabaseAdmin"
# Provisioned via: aws sso-admin create-account-assignment --permission-set BreakGlass-DatabaseAdmin
# Time-bound via TTL on the assignment
# Audit via CloudTrail + SIEM alert on any action by BreakGlass role
```

### 7. Engineer offboarding checklist

Complete offboarding checklist for an engineer leaving:

**Day of departure** (immediate, blocking):
- [ ] Revoke SSO/IdP account (this revokes all federated sessions).
- [ ] Revoke VPN certificates.
- [ ] Revoke GitHub/GitLab access.
- [ ] Revoke PagerDuty and on-call responsibilities.
- [ ] Revoke shared password manager access.

**Within 24 hours** (same business day):
- [ ] Rotate all secrets the engineer had access to (Vault, AWS access keys if any were personally scoped).
- [ ] Transfer ownership of any services, pipelines, or cron jobs running under their account.
- [ ] Remove from all shared accounts (Grafana, Slack, internal tools).

**Within 1 week** (audit):
- [ ] Search git history for their email — verify no secrets committed.
- [ ] Audit CloudTrail and access logs for any actions taken in the 48 hours before departure.
- [ ] Verify no active sessions, tokens, or long-lived credentials remain.

**The risk of incomplete offboarding**: a former engineer with a valid session token or API key can read sensitive data, exfiltrate model weights, or create backdoor accounts. The time window between departure and revocation is the exposure window.

## Operational Relevance

- **IAM debt accumulates fast.** A 6-month-old service has accumulated permissions it doesn't use. Schedule quarterly IAM reviews.
- **Shared service accounts are a liability.** When a shared account's key is rotated, it breaks multiple services simultaneously. Dedicated accounts per service prevent this.
- **The overpermissioned service account is a privilege escalation path.** An attacker who compromises an inference service with `AdministratorAccess` has compromised the whole AWS account. Least-privilege contains the blast radius to the compromised service's actual function.

## Debugging / Failure Scenarios

### Scenario: Access denied after IRSA setup

1. Verify the ServiceAccount annotation: `kubectl get sa <name> -o yaml | grep role-arn`.
2. Verify the IAM role trust policy contains the correct OIDC issuer URL and service account subject.
3. Verify the pod is using the annotated ServiceAccount: `kubectl get pod <name> -o yaml | grep serviceAccountName`.
4. Check that the projected token volume is mounted: `/var/run/secrets/eks.amazonaws.com/serviceaccount/token`.
5. Test the token exchange: `aws sts assume-role-with-web-identity --role-arn <arn> --web-identity-token file:///var/run/secrets/eks.amazonaws.com/serviceaccount/token --role-session-name test`.
6. If the JWT looks valid but STS still rejects it, decode the token `exp`/`nbf` claims and compare pod/node UTC time. Short-lived OIDC and projected-service-account tokens are sensitive to clock skew on the order of minutes, not hours.

## Observability

- **IAM permission usage**: weekly report of IAM permissions granted vs used (AWS Access Analyzer, GCP Policy Analyzer). Granted - Used = privilege debt.
- **Failed authentication rate per service account**: a spike indicates credential scanning or a misconfiguration.
- **Credential age**: alert on any IAM key or certificate that has not been rotated in > 90 days.
- **Break-glass activations**: alert on every break-glass access grant; require justification within 24 hours.

## References
- SPIFFE/SPIRE documentation (spiffe.io/docs/latest/spire-about).
- AWS IAM best practices (docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html).
- Kubernetes RBAC documentation (kubernetes.io/docs/reference/access-authn-authz/rbac).
- Gilman, Barth. "Zero Trust Networks". O'Reilly.
- NIST SP 800-207: Zero Trust Architecture.

## Labs
- [rbac-scope-lab.md](labs/rbac-scope-lab.md)
- [token-scope-drill.md](labs/token-scope-drill.md)
- [vault-kubernetes-auth-lab.md](labs/vault-kubernetes-auth-lab.md)
