---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - security/foundations.md
---

# Lab: STRIDE Threat Model — AI Inference API

**Type**: Hands-on Lab
**Section**: security/foundations.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Text editor; no software required

## Objective

Perform a complete STRIDE threat model on an AI inference API. You will: draw a data flow diagram with trust boundaries, enumerate concrete threats for each STRIDE category, assess likelihood and impact, specify mitigations, and produce a completed threat model document. This exercise builds the discipline of systematic threat enumeration — the skill transfers to any new service you design or review.

## Prerequisites

### Prior Reading
- [Security Foundations](../foundations.md) — STRIDE categories, trust boundaries, defense-in-depth
- [Network Security](../network-security.md) — mTLS, NetworkPolicy, egress controls
- [ML Security](../ml-security.md) — model weight protection, prompt injection, model extraction

## Setup

```bash
mkdir -p ~/labs/threat-model && cd ~/labs/threat-model
```

No software required. This is a design/analysis exercise. Use the provided templates.

## Target System

The system to threat-model:

**An AI inference API** with the following components:

1. **API Gateway**: public HTTPS endpoint. Validates JWT Bearer tokens. Enforces rate limits (60 req/min per user). Terminates TLS. Routes to inference service.

2. **Inference Service**: runs LLM inference. Loads model weights from storage at startup. Logs every request. Accepts: `{prompt: string, max_tokens: int}`. Returns: `{response: string, tokens_used: int}`.

3. **Model Weight Storage**: S3 bucket (`model-weights-prod`). Contains weights files (35GB each). Accessed by inference service only via IAM role.

4. **Request/Response Logging Pipeline**: inference service writes request metadata (user ID, prompt hash, response hash, latency) to Kafka → S3. Separate from application logs.

4. **Authentication Service**: validates JWT tokens. Called by API gateway for every request. Issues tokens with 1-hour expiry after OAuth2 PKCE flow.

## Exercise 1: Draw the Data Flow Diagram

Draw the DFD before reading further. Include:
- Every component listed above
- Every data flow between components (labeled with data type and protocol)
- Every trust boundary (where the trust level changes)
- External actors

**Reference DFD** (compare to yours):

```
                    TRUST BOUNDARY: Internet → Cluster
                           │
External User ─── HTTPS ──▶│  [API Gateway]
(untrusted)         JWT    │   └── TLS termination
                           │   └── JWT validation (→ Auth Service)
                           │   └── Rate limiting
                           │   └── Forward request (HTTP, authenticated)
                           │
                    TRUST BOUNDARY: API Gateway → Internal Services
                           │
              [Auth Service] ◀── JWT validation ──── API Gateway
              (trusted, read-only)
                           │
              [Inference Service] ◀── Authenticated HTTP ─── API Gateway
              (trusted, processes inputs)
               │                  │
               │ IAM role / S3    │ Kafka (plaintext log)
               ▼                  ▼
       [Model Weight Storage]  [Logging Pipeline]
       (S3: model-weights-prod) (Kafka → S3)
       TRUST BOUNDARY: Inference → Storage
       (IAM role, not mTLS)

Trust boundaries:
- Internet → API Gateway: nothing from the internet is trusted; all inputs validated
- API Gateway → Auth Service: trusted channel; Auth Service validates JWT claims
- API Gateway → Inference Service: request is authenticated; prompt content is NOT trusted
- Inference Service → Model Storage: IAM role authentication; file content NOT trusted (verify checksum)
- Inference Service → Logging: assume log content may contain sensitive data; log only hashes
```

## Exercise 2: STRIDE Threat Enumeration

For each STRIDE category, write at least 2 concrete threats. Use the format:

```
Threat: [description]
Affected component: [which component]
Likelihood: High / Medium / Low
Impact: High / Medium / Low
Mitigation: [specific control]
Residual risk: [what remains after mitigation]
```

Work through each category before reading the examples.

---

### Spoofing

Threats where an attacker impersonates a legitimate identity.

**Write your Spoofing threats here.**

**Example threats**:

**Threat S1: Stolen JWT token used to impersonate a legitimate user**
- Affected component: API Gateway
- Likelihood: Medium (JWTs are transmitted over HTTPS but may leak via logs, browser storage, or compromised client)
- Impact: High (attacker can make requests as the user, potentially running expensive jobs or accessing user-specific data)
- Mitigation: Short JWT TTL (1 hour). JWT binding to device fingerprint or mTLS client certificate. Monitor for concurrent sessions from different IPs.
- Residual risk: Within the 1-hour TTL window, a stolen token provides full access. Token binding reduces but does not eliminate risk.

**Threat S2: Compromised inference service impersonates auth service to API gateway**
- Affected component: Auth Service / API Gateway
- Likelihood: Low (requires prior compromise of inference service)
- Impact: High (could bypass authentication for all requests)
- Mitigation: mTLS between internal services. API gateway verifies auth service certificate. Auth service and inference service have separate certificates issued by separate intermediate CAs.
- Residual risk: If the CA is compromised, impersonation is possible. CA certificate rotation process must exist.

---

### Tampering

Threats where an attacker modifies data in transit or at rest.

**Write your Tampering threats here.**

**Example threats**:

**Threat T1: Adversarial input crafted to manipulate model behavior (prompt injection)**
- Affected component: Inference Service (processing user input)
- Likelihood: High (well-documented attack class; any user can attempt it)
- Impact: Medium (can cause model to ignore safety guidelines or produce harmful content; cannot directly access other systems)
- Mitigation: Input sanitization (pattern-based blocking of known injection phrases). System prompt in a separate, higher-priority position. Output validation for anomalous patterns.
- Residual risk: Prompt injection is not fully solvable. A sufficiently novel injection may bypass pattern-based filters. Residual risk: safety guideline bypass for a fraction of inputs.

**Threat T2: Model weight file modified in storage between upload and load**
- Affected component: Model Weight Storage
- Likelihood: Low (requires compromised IAM credentials with write access to S3)
- Impact: Critical (modified weights could cause harmful outputs, backdoor behavior, or model degradation without obvious detection)
- Mitigation: S3 Object Lock (WORM policy on released weights). SHA256 checksum verified at load time against a manifest stored in a separate, read-only location. Alert on any PUT/DELETE to weight bucket outside of the release pipeline IAM role.
- Residual risk: If the release pipeline IAM role is compromised, Object Lock does not apply to that specific IAM role's writes (Lock prevents delete, not overwrite within TTL). Mitigation: use COMPLIANCE mode with external approver for any lock override.

---

### Repudiation

Threats where an attacker or user denies having taken an action.

**Write your Repudiation threats here.**

**Example threats**:

**Threat R1: User denies submitting a harmful prompt; no evidence exists**
- Affected component: Logging Pipeline
- Likelihood: Medium (any user can claim they did not make a specific request)
- Impact: Medium (inability to investigate abuse claims, potential legal liability)
- Mitigation: Log every request with: user ID (from JWT), timestamp, prompt hash (SHA256), response hash. Store logs in an immutable store (S3 with Object Lock). Use HMAC-signed log entries with a key the user does not have access to.
- Residual risk: Logs contain hashes, not the original prompt. Proving the content of the prompt requires maintaining the full content (privacy tradeoff). A separate high-security log store with full content, accessible only with legal/compliance authorization, handles this tradeoff.

**Threat R2: Inference service processes requests without emitting logs**
- Affected component: Inference Service / Logging Pipeline
- Likelihood: Low (would require software fault or intentional modification)
- Impact: High (all accountability for the period with missing logs is lost)
- Mitigation: Kafka consumer lag monitoring. Alert if the logging Kafka topic shows no messages for > 5 minutes during business hours. Health check on logging pipeline is a startup dependency.
- Residual risk: A gap in logs between alert fire and alert acknowledgment (~5 min) would have no audit trail.

---

### Information Disclosure

Threats where an attacker reads data they should not have access to.

**Write your Information Disclosure threats here.**

**Example threats**:

**Threat I1: Model weights exfiltrated by an attacker who compromised the inference service IAM role**
- Affected component: Model Weight Storage / Inference Service
- Likelihood: Low (requires IAM credential compromise)
- Impact: Critical (35GB weight file is the primary IP of the organization; exfiltration is irreversible)
- Mitigation: IAM role restricted to `s3:GetObject` on specific bucket and prefix. VPC endpoint access only (no public internet path). CloudTrail alert on any download > 1GB per 5 minutes from an unexpected source IP or IAM role. Bucket lifecycle policy restricts objects to specific KMS key.
- Residual risk: If the inference service itself is compromised (code execution on the pod), it has legitimate access to weights for serving. Network egress controls from the inference pod to external destinations mitigate exfiltration risk.

**Threat I2: Training data memorized by the model, regurgitated in API responses**
- Affected component: Inference Service / Model
- Likelihood: Medium (documented behavior in LLMs; high-frequency training data has higher memorization rate)
- Impact: High (PII, copyrighted text, or confidential data in training corpus may appear in outputs)
- Mitigation: PII detection and filtering on training data before training. Output scanning for known sensitive patterns (PII regex, CSAM hash matching). Monitoring for verbatim output of training corpus passages.
- Residual risk: Memorization detection is imperfect. Adversarially crafted prompts can reliably extract memorized content. Full mitigation requires careful training data governance, not just output filtering.

---

### Denial of Service

Threats where an attacker exhausts resources.

**Write your Denial of Service threats here.**

**Example threats**:

**Threat D1: Long-context prompts exhaust GPU memory, causing inference service OOM**
- Affected component: Inference Service
- Likelihood: Medium (any authenticated user can submit a long prompt; token counting is the defense)
- Impact: High (OOM in inference service crashes the pod; affects all users)
- Mitigation: Enforce maximum prompt token limit (e.g., 4096 tokens) at the API gateway before forwarding. Token count validation on the inference service as a second defense. Pod memory limits with graceful restart policy.
- Residual risk: If token counting is bypassed (e.g., via encoding tricks), a single oversized request can crash the pod. Mitigation: test the tokenizer with adversarial inputs in CI.

**Threat D2: Unauthenticated API scanning to find rate-limit bypass or injection vectors**
- Affected component: API Gateway
- Likelihood: High (any external actor can probe the public endpoint)
- Impact: Low (without authentication, no inference is possible; but scanning creates log noise and network load)
- Mitigation: Return generic 401 responses to unauthenticated requests without processing. DDoS protection at the API gateway layer (AWS Shield / CloudFlare). Alert on authentication failure rate > 1000/min.
- Residual risk: DDoS at scale (volumetric attack beyond gateway capacity) is not fully preventable; CDN/WAF provides first-layer mitigation.

---

### Elevation of Privilege

Threats where an attacker gains capabilities beyond their authorization.

**Write your Elevation of Privilege threats here.**

**Example threats**:

**Threat E1: Inference service pod running as root; container escape grants host access**
- Affected component: Inference Service (Kubernetes pod)
- Likelihood: Low (requires container escape vulnerability — rare but not impossible)
- Impact: Critical (host access means access to all other pods on the node, all mounted secrets, and node IAM credentials)
- Mitigation: Run inference pod as non-root user (`runAsNonRoot: true`, `runAsUser: 10000`). Read-only root filesystem (`readOnlyRootFilesystem: true`). No `privileged: true`. No `hostPID`, `hostNetwork`, `hostIPC`. Seccomp and AppArmor profiles. Admission policy enforces all of the above.
- Residual risk: Container escape vulnerabilities in the kernel or container runtime are zero-days; even with these controls, a novel escape could succeed. Mitigation: node-level isolation (inference pods on dedicated nodes), fast patching cadence.

**Threat E2: Inference service IAM role used to escalate to other AWS resources**
- Affected component: AWS IAM / Inference Service
- Likelihood: Low (requires compromising the pod or the IRSA token)
- Impact: High (if IAM role has excessive permissions, attacker pivots to other AWS services)
- Mitigation: IAM role for inference service has only: `s3:GetObject` on weight bucket, `s3:PutObject` on logging bucket. No IAM write permissions. Permission boundary prevents self-escalation. Monthly IAM Access Analyzer review.
- Residual risk: If the weight bucket contains other sensitive files (not just weights), the IAM role gives access to those too. Mitigation: weights-only bucket with strict prefix structure.

## Exercise 3: Build the Completed Threat Model Table

Compile your threats into a summary table:

```markdown
| ID | Category | Threat | Component | Likelihood | Impact | Priority | Mitigation |
|----|----------|--------|-----------|------------|--------|----------|------------|
| S1 | Spoofing | Stolen JWT | API Gateway | Med | High | High | Short TTL, token binding |
| S2 | Spoofing | Inference impersonates auth | Auth/Gateway | Low | High | Med | mTLS internal |
| T1 | Tampering | Prompt injection | Inference | High | Med | High | Input sanitization, output validation |
| T2 | Tampering | Weight file modification | S3 | Low | Critical | High | Object Lock, checksum |
| R1 | Repudiation | Deny harmful prompt | Logging | Med | Med | Med | Immutable log + hash |
| R2 | Repudiation | Missing audit logs | Logging | Low | High | Med | Kafka lag alert |
| I1 | Info Disclosure | Weight exfiltration | S3/IAM | Low | Critical | High | VPC endpoint, alert |
| I2 | Info Disclosure | Training data regurgitation | Model | Med | High | High | Data governance, output scan |
| D1 | DoS | Long-context OOM | Inference | Med | High | High | Token limit enforcement |
| D2 | DoS | Unauthenticated scanning | Gateway | High | Low | Low | Rate limit, WAF |
| E1 | EoP | Root container escape | Pod | Low | Critical | High | Non-root, seccomp |
| E2 | EoP | IAM role escalation | AWS IAM | Low | High | High | Least-privilege IAM |
```

**Priority calculation**: Impact × Likelihood. A Low-likelihood / Critical-impact threat is High priority because the impact of occurrence justifies the mitigation cost.

## Exercise 4: Identify the Top 3 Unmitigated or Under-Mitigated Threats

Review your completed table. Which three threats have the weakest mitigations relative to their priority?

**Example answer**:

1. **T1 (Prompt injection)** — Residual risk is high because no complete mitigation exists. The action item is to build a monitoring pipeline that detects successful injections in production outputs (anomaly detection on output embeddings) and implement a rapid response process.

2. **I2 (Training data regurgitation)** — Output scanning has high false negative rate for novel patterns. Action item: build a red-team exercise where the team attempts to extract known training data passages and verify that monitoring detects it.

3. **E1 (Container escape)** — Even with non-root and seccomp profiles, a kernel zero-day can bypass these controls. Action item: implement node-level isolation (inference pods on dedicated nodes with no other workloads) so a container escape does not expose other workloads' secrets.

## Validation

Review your threat model against this checklist:

```python
python3 - << 'PYEOF'
criteria = [
    "DFD includes all 5 components (gateway, auth, inference, storage, logging)",
    "DFD marks all 4 trust boundaries",
    "At least 2 threats per STRIDE category (12+ total)",
    "Every threat has: likelihood, impact, mitigation, residual risk",
    "All High-priority threats have a specific (not vague) mitigation",
    "Prompt injection is identified and acknowledged as not fully solvable",
    "Weight exfiltration is identified as Critical impact",
    "Container privilege escalation is identified and mitigated",
    "Audit log integrity (not just existence) is addressed",
    "Top 3 unmitigated threats are identified with action items",
]

print("Threat Model Completeness Checklist:")
print()
for c in criteria:
    print(f"  [ ] {c}")

print()
print("Target: 9/10 or higher. Complete threat models are never perfect.")
print("A threat model that identifies its own gaps is more valuable than")
print("one that claims to be complete.")
PYEOF
```

Pass criteria:
- All 6 STRIDE categories covered with at least 2 threats each
- Every High-likelihood threat has a specific, implementable mitigation (not "improve security")
- The three highest-priority unmitigated threats are identified with action items

## Teardown

```bash
cd ~
rm -rf ~/labs/threat-model
```

## Discussion

**What this exercise demonstrates**:

1. **Threat modeling is structured creativity.** STRIDE provides the structure; your knowledge of the system provides the creativity. Working through each category in order prevents the common failure of focusing only on the most obvious threats (usually Spoofing) and missing less obvious ones (usually Repudiation and Elevation of Privilege).

2. **High-priority threats are not always high-likelihood.** Weight exfiltration (Threat I1) is Low likelihood but Critical impact — it is correctly High priority. A threat model that only lists likely threats will systematically under-invest in rare but catastrophic events.

3. **Residual risk must be acknowledged.** Prompt injection (T1) has no complete mitigation. Documenting this is more honest and more useful than claiming the mitigation is complete. Residual risk acknowledgment drives ongoing investment and monitoring.

4. **Threat models are living documents.** This threat model is valid for the system as described. When a new component is added (e.g., a fine-tuning endpoint), the threat model must be updated. The practice of threat model review as part of architecture change review is what keeps it current.

5. **The DFD reveals implicit assumptions.** Drawing the trust boundaries often reveals that some boundaries are assumed but not enforced. In this system: the trust boundary between API Gateway and Inference Service assumes the Gateway validates JWTs, but if the Inference Service also accepts unauthenticated requests on its internal port, the boundary is not actually enforced.
