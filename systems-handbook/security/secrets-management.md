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

# Secrets Management

## Key Questions
Questions this page equips you to answer:

1. A Vault instance fails during a production incident. What is the blast radius and how long can services continue to operate without Vault?
2. A developer accidentally commits a database password to git. The password was retrieved from Vault dynamically. What is the actual risk?
3. The Vault unseal key holders are unavailable. Vault needs to be restarted. What is the emergency procedure and what does this tell you about your unseal design?
4. An ExternalSecret is failing to sync. The pod that uses this secret is in `Init:Error`. What is the diagnostic sequence?

## Mental Model

Secrets management solves a bootstrapping problem: services need credentials to access resources, but the credentials themselves must be protected. The naive solution (credentials in environment variables, config files, or git) fails because it creates the same problem recursively — how do you protect the config file that contains the database password?

The right abstraction: a secrets store that is itself secured by a small number of high-entropy keys (Vault's unseal keys, a cloud KMS key). Services authenticate to the secrets store using a credential that doesn't require a secret to bootstrap (Kubernetes service account JWT, AWS IAM role, cloud instance identity). The secrets store validates the service's identity and issues short-lived credentials.

**The key insight**: replace long-lived secrets (API keys, passwords) with short-lived dynamic credentials. A dynamic database credential that expires in 1 hour has an exposure window of 1 hour if leaked. A static database password has an exposure window of forever.

## Control Flow / Architecture

### Vault architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Vault Cluster                         │
│                                                              │
│  ┌──────────────┐    ┌──────────────┐    ┌──────────────┐  │
│  │ Vault Active │    │ Vault Standby│    │ Vault Standby│  │
│  │   :8200      │    │   :8200      │    │   :8200      │  │
│  └──────┬───────┘    └──────────────┘    └──────────────┘  │
│         │                                                     │
│         ▼ (all writes forwarded to active)                   │
│  ┌──────────────────────────────────────────────────────┐   │
│  │           Integrated Storage (Raft)                   │   │
│  │   raft-data-1   raft-data-2   raft-data-3             │   │
│  └──────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
              ▲                         ▲
    ┌─────────┴──────────┐    ┌─────────┴──────────┐
    │  Kubernetes Auth   │    │   AWS IAM Auth      │
    │  (ServiceAccount   │    │   (Instance/role    │
    │   JWT validation)  │    │    validation)      │
    └────────────────────┘    └────────────────────┘
```

### Secret engines

| Engine | Purpose | Use case |
|---|---|---|
| KV v2 | Static key-value storage (versioned) | API keys, config values |
| Database | Dynamic credentials (per-lease username/password) | Postgres, MySQL, MongoDB |
| PKI | Certificate Authority, short-lived certs | mTLS certs, internal CA |
| Transit | Encrypt/decrypt without exposing keys | Application-level encryption |
| SSH | Short-lived signed SSH certificates | Just-in-time SSH access |
| AWS | Dynamic AWS IAM credentials | Cross-account AWS API access |

## Internal Mechanics

### 1. Vault unsealing and initialization

Vault starts in a sealed state — it cannot serve requests until unsealed. Initialization creates the root token and unseal keys.

**Shamir's secret sharing**: the master key is split into N shares; K shares are required to reconstruct it. Default is 5 shares / 3 threshold. Each key holder gets one share.

```bash
# Initialize Vault (run once on first start)
vault operator init -key-shares=5 -key-threshold=3

# Output: 5 Unseal Keys + 1 Initial Root Token
# Store each Unseal Key with a different trusted person

# Unsealing (run on restart, requires 3 of 5 key holders)
vault operator unseal <unseal-key-1>
vault operator unseal <unseal-key-2>
vault operator unseal <unseal-key-3>
# Vault is now unsealed
```

**Auto-unseal (production recommended)**: delegate the master key to a cloud KMS key. Vault automatically retrieves and decrypts the master key on startup. No human key holders required for routine restarts.

```hcl
# vault.hcl
seal "awskms" {
  region     = "us-east-1"
  kms_key_id = "arn:aws:kms:us-east-1:123456789012:key/mrk-12345"
}
```

**The unseal key holder problem**: if using Shamir unsealing and the key holders are unavailable, Vault cannot be restarted. This is a reliability failure. Design for auto-unseal in production; use Shamir only for break-glass emergency recovery.
If Vault comes up sealed after a routine restart, the likely fault domain is usually KMS reachability or auto-unseal configuration drift, not an application-level problem.

### 2. Kubernetes auth method

The Kubernetes auth method allows pods to authenticate to Vault using their service account JWT without any pre-provisioned credential.

```bash
# Enable the Kubernetes auth method
vault auth enable kubernetes

# Configure it with the cluster's API server
vault write auth/kubernetes/config \
  kubernetes_host="https://kubernetes.default.svc" \
  kubernetes_ca_cert=@/var/run/secrets/kubernetes.io/serviceaccount/ca.crt \
  token_reviewer_jwt="$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)"

# Create a policy
vault policy write inference-reader - <<EOF
path "secret/data/inference/*" {
  capabilities = ["read"]
}
EOF

# Create a role binding ServiceAccount → policy
vault write auth/kubernetes/role/inference-reader \
  bound_service_account_names=inference-worker \
  bound_service_account_namespaces=inference \
  policies=inference-reader \
  ttl=1h
```

**Authentication flow**:
1. Pod has a projected ServiceAccount token mounted at `/var/run/secrets/kubernetes.io/serviceaccount/token`.
2. Pod sends the JWT to Vault's login endpoint: `POST /v1/auth/kubernetes/login`.
3. Vault validates the JWT by calling the Kubernetes TokenReview API.
4. Vault returns a short-lived Vault token (TTL: 1 hour) with the bound policies.
5. Pod uses the Vault token to read secrets.

### 3. Dynamic database credentials

Static database passwords are the most common credential vulnerability. Dynamic credentials solve this:

```bash
# Enable database secret engine
vault secrets enable database

# Configure for PostgreSQL
vault write database/config/inference-db \
  plugin_name=postgresql-database-plugin \
  connection_url="postgresql://{{username}}:{{password}}@postgres.inference.svc:5432/inference" \
  allowed_roles="inference-app" \
  username="vault-root" \
  password="vault-root-pass"

# Define a role: what SQL does Vault run to create a credential?
vault write database/roles/inference-app \
  db_name=inference-db \
  creation_statements="CREATE ROLE \"{{name}}\" WITH LOGIN PASSWORD '{{password}}' VALID UNTIL '{{expiration}}'; GRANT SELECT ON ALL TABLES IN SCHEMA public TO \"{{name}}\";" \
  default_ttl="1h" \
  max_ttl="24h"

# Requesting a credential (done by the application)
vault read database/creds/inference-app
# Returns: username=v-k8s-inferenc-AbCdEf  password=A1b2C3d4...  lease_duration=1h
```

The returned credential exists only for 1 hour. When the application's lease expires, Vault drops the PostgreSQL role. If the credential is leaked (logs, memory dump), it expires automatically.

**Zero-downtime rotation**: the application must be written to renew its lease before expiry. If the application holds two credentials simultaneously during rotation, there is no downtime. The Vault Agent sidecar handles lease renewal transparently.

### 4. Vault Agent Injector

The Vault Agent Injector is a Kubernetes mutating webhook that injects a Vault Agent sidecar into pods. The sidecar handles authentication and secret retrieval; the application reads secrets as files.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: inference-worker
  namespace: inference
spec:
  template:
    metadata:
      annotations:
        vault.hashicorp.com/agent-inject: "true"
        vault.hashicorp.com/role: "inference-reader"
        # Inject secret as /vault/secrets/db-creds
        vault.hashicorp.com/agent-inject-secret-db-creds: "database/creds/inference-app"
        # Template formats the output
        vault.hashicorp.com/agent-inject-template-db-creds: |
          {{- with secret "database/creds/inference-app" -}}
          export DB_USERNAME="{{ .Data.username }}"
          export DB_PASSWORD="{{ .Data.password }}"
          {{- end }}
    spec:
      serviceAccountName: inference-worker
      containers:
      - name: inference
        image: inference:v1.2.3
        # Secret is available at /vault/secrets/db-creds
        # Source it before connecting to the database
```

**Vault Agent handles**:
- Authenticating to Vault using the pod's ServiceAccount JWT.
- Writing the secret to a shared in-memory volume at `/vault/secrets/`.
- Renewing the Vault token and secret lease before expiry.
- Updating the file if the secret is rotated.

### 5. External Secrets Operator

ESO is a Kubernetes controller that syncs secrets from external stores into Kubernetes Secrets. Useful when the application cannot use the Vault Agent pattern (legacy apps, third-party charts).

```yaml
# ClusterSecretStore: defines the connection to the external store
apiVersion: external-secrets.io/v1beta1
kind: ClusterSecretStore
metadata:
  name: vault-backend
spec:
  provider:
    vault:
      server: "http://vault.vault.svc.cluster.local:8200"
      path: "secret"
      version: "v2"
      auth:
        kubernetes:
          mountPath: "kubernetes"
          role: "eso-reader"
          serviceAccountRef:
            name: external-secrets
---
# ExternalSecret: maps a Vault path to a Kubernetes Secret
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: inference-db-creds
  namespace: inference
spec:
  refreshInterval: 15m
  secretStoreRef:
    name: vault-backend
    kind: ClusterSecretStore
  target:
    name: inference-db-creds
    creationPolicy: Owner
  data:
  - secretKey: db-password
    remoteRef:
      key: inference/db
      property: password
```

The resulting Kubernetes Secret `inference-db-creds` is created and kept in sync with the Vault value. ESO refreshes the secret every 15 minutes; if the value changes in Vault, the Secret is updated.

**Diagnosing a failed ExternalSecret sync**:
```bash
# Check the ExternalSecret status
kubectl get externalsecret inference-db-creds -n inference -o yaml | grep -A10 status

# Look for sync conditions
kubectl describe externalsecret inference-db-creds -n inference
# Common failures:
# - "SecretSyncedError": Vault returned 403 — policy doesn't allow ESO service account to read the path
# - "StoreError": Vault is unreachable — network policy blocking ESO → Vault
# - "SecretSyncedError": path doesn't exist in Vault

# Check ESO controller logs
kubectl logs -n external-secrets -l app.kubernetes.io/name=external-secrets --tail=50
```

### 6. Transit secret engine: encryption as a service

The transit engine lets applications encrypt/decrypt data without the application ever handling an encryption key.

```bash
# Enable and create a named key
vault secrets enable transit
vault write -f transit/keys/model-metadata

# Encrypt data (application calls this)
vault write transit/encrypt/model-metadata \
  plaintext=$(echo -n "s3://weights/llama-3.1-405b/v2.ckpt" | base64)
# Returns: ciphertext=vault:v1:AbCdEf...

# Decrypt (application calls this to retrieve the original value)
vault write transit/decrypt/model-metadata \
  ciphertext=vault:v1:AbCdEf...
# Returns: plaintext=czM6Ly93ZWlnaHRzL2xsYW1hLTMuMS00MDViL3YyLmNrcHQ=
echo "czM6Ly93ZWlnaHRzL2xsYW1hLTMuMS00MDViL3YyLmNrcHQ=" | base64 -d
# s3://weights/llama-3.1-405b/v2.ckpt
```

**Use case for AI infrastructure**: encrypt model weight paths, API keys stored in the database, and training run metadata. If the database is exfiltrated, the values are ciphertext; the attacker needs to compromise Vault to decrypt.

### 7. Vault audit logging

Every Vault operation is audit-logged. Audit logs must be configured explicitly:

```bash
vault audit enable file file_path=/var/log/vault/audit.log
# Or send to syslog for shipping to SIEM
vault audit enable syslog tag=vault facility=AUTH
```

**What is logged**: timestamp, client token (hashed), operation (auth/read/write), path, response status, client IP. Sensitive values (secret data) are HMAC-hashed by default — the log shows that a secret was read but not the secret's value.

**Log integrity**: Vault audit logs must be shipped to an immutable store in a separate environment from Vault itself. If an attacker compromises Vault, they should not be able to modify the audit trail.

## Operational Relevance

- **Vault is a critical dependency.** Every service that uses dynamic credentials depends on Vault being available. Vault HA (3+ nodes, Raft consensus) and auto-unseal are not optional for production.
- **Vault seal events are serious.** A Vault seal (from a Vault crash or intentional seal) means all services that depend on Vault for secret retrieval will fail when their current credentials expire. Time to recovery = time to unseal + time for all services to re-authenticate.
- **The Vault token hierarchy matters.** Do not use the root token for anything except initial bootstrap and emergency recovery. Create narrowly-scoped tokens and policies for everything else. The root token should be sealed away after use.

## Debugging / Failure Scenarios

### Scenario: Services running normally when Vault fails

1. Services with cached credentials continue to work until their TTL expires.
2. With 1-hour TTL credentials, services begin failing within 1 hour of Vault becoming unavailable.
3. Services using Vault Agent will retry authentication; pods may crash if agent cannot renew.
4. Mitigation: configure Vault Agent with `exit-after-auth: false` so it retries; use Kubernetes `livenessProbe` that does not depend on secret refresh.
5. For planned Vault maintenance: pre-renew all leases (up to max_ttl) before maintenance window.

### Scenario: Developer commits database password to git

If the password was a dynamic Vault credential (TTL: 1 hour):
- The credential has at most 1 hour remaining validity from when it was committed.
- If committed more than 1 hour ago: the credential is already expired. No action needed on the credential.
- If committed less than 1 hour ago: revoke the specific lease in Vault immediately.

```bash
# Find the lease for the credential (match by username from git history)
vault list sys/leases/lookup/database/creds/inference-app
# Revoke the specific lease
vault lease revoke database/creds/inference-app/AbCdEf...
```

If the password was a static secret (not dynamic): rotate it immediately via the database, update in Vault, and begin the remediation to convert to dynamic credentials.
If dynamic credentials are not yet feasible, treat `~90 days` as the outer rotation limit for static secrets and keep the long-term plan focused on eliminating them rather than polishing the manual rotation process.

## Observability

- **Vault request latency P99**: alert if > 50ms. High latency means every secret fetch is slow, which blocks service startup.
- **Vault token renewal failures per role**: indicates services are not renewing before expiry.
- **Audit log delivery**: alert if audit log stream is silent for > 5 minutes.
- **Secret engine error rate**: sudden errors on the database engine indicate the database connection used by Vault is broken.
- **Lease count by engine**: growing lease count that never decreases indicates leases are not being revoked on service shutdown.

## References
- HashiCorp Vault documentation (developer.hashicorp.com/vault/docs).
- External Secrets Operator documentation (external-secrets.io/docs).
- NIST SP 800-57: Recommendation for Key Management.
- Hashicorp. "Vault Reference Architecture" (learn.hashicorp.com/tutorials/vault/reference-architecture).

## Labs
- [vault-kubernetes-auth-lab.md](labs/vault-kubernetes-auth-lab.md)
- [token-scope-drill.md](labs/token-scope-drill.md)
