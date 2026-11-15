---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - security/secrets-management.md
---

# Lab: Vault Kubernetes Auth — Secret Injection into Pods

**Type**: Hands-on Lab
**Section**: security/secrets-management.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Docker, kind, kubectl, helm, vault CLI

## Objective

Configure HashiCorp Vault's Kubernetes auth method and inject a secret into a Kubernetes pod using the Vault Agent Injector. By the end of this lab you will have: Vault running in Kubernetes, a ServiceAccount bound to a Vault role, a test secret in Vault's KV engine, and a pod that reads the secret as a file via the Agent Injector. You will also verify that a pod with an incorrect ServiceAccount cannot access the secret.

## Prerequisites

### Software
```bash
# Verify all tools are installed
kind --version       # kind v0.22.0 or later
kubectl version --client
helm version         # v3.12+
vault version        # 1.15+
```

### Installation
```bash
# kind
curl -Lo ./kind https://kind.sigs.k8s.io/dl/v0.22.0/kind-linux-amd64
chmod +x ./kind && sudo mv ./kind /usr/local/bin/kind

# vault CLI (macOS)
brew install vault

# vault CLI (Linux)
wget -O- https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor -o /usr/share/keyrings/hashicorp-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/hashicorp.list
sudo apt update && sudo apt install vault
```

### Prior Reading
- [Secrets Management](../secrets-management.md) — Vault architecture, Kubernetes auth method, Vault Agent Injector

## Setup

### Step 1: Create a kind cluster

```bash
kind create cluster --name vault-lab --config - <<'EOF'
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
- role: control-plane
  extraPortMappings:
  - containerPort: 30000
    hostPort: 8200
    protocol: TCP
EOF

# Verify
kubectl cluster-info --context kind-vault-lab
```

### Step 2: Install Vault with the Helm chart

```bash
helm repo add hashicorp https://helm.releases.hashicorp.com
helm repo update

helm install vault hashicorp/vault \
  --namespace vault \
  --create-namespace \
  --set "server.dev.enabled=true" \
  --set "server.dev.devRootToken=root" \
  --set "injector.enabled=true" \
  --set "server.service.type=NodePort" \
  --set "server.service.nodePort=30000"

# Wait for Vault to be ready
kubectl wait --for=condition=Ready pod/vault-0 -n vault --timeout=120s

# Verify the injector webhook is running
kubectl get pods -n vault
# NAME                                    READY   STATUS    RESTARTS   AGE
# vault-0                                 1/1     Running   0          60s
# vault-agent-injector-7d8f9b6c4d-xxxxx   1/1     Running   0          60s
```

### Step 3: Configure the vault CLI

```bash
# Export Vault address and token (dev mode uses root token for simplicity)
export VAULT_ADDR="http://127.0.0.1:8200"
export VAULT_TOKEN="root"

# Verify connectivity
vault status
# Key             Value
# Seal Type       shamir
# Initialized     true
# Sealed          false
# Total Shares    1
# ...
```

## Exercise 1: Write a Secret into Vault

```bash
# Enable KV v2 secret engine (already enabled in dev mode at secret/)
vault secrets list
# Path          Type         ...
# secret/       kv           ...

# Write a test secret
vault kv put secret/app/config \
  db_password="supersecret" \
  db_username="app_user" \
  api_key="my-api-key-12345"

# Verify the secret was written
vault kv get secret/app/config
# ====== Secret Path ======
# secret/data/app/config
#
# ======= Metadata =======
# Key              Value
# ---              -----
# created_time     2026-03-12T00:00:00Z
# version          1
#
# ===== Data =====
# Key            Value
# ---            -----
# api_key        my-api-key-12345
# db_password    supersecret
# db_username    app_user
```

## Exercise 2: Create a Vault Policy

A policy defines what paths a Vault token is allowed to access.

```bash
vault policy write app-policy - <<'EOF'
# Allow reading the app config secret (KV v2 path includes /data/)
path "secret/data/app/config" {
  capabilities = ["read"]
}

# Allow reading metadata (needed for kv get)
path "secret/metadata/app/config" {
  capabilities = ["read"]
}
EOF

# Verify
vault policy read app-policy
```

## Exercise 3: Enable and Configure Kubernetes Auth

```bash
# Enable the Kubernetes auth method
vault auth enable kubernetes

# Configure it with the current cluster's details
# The Vault pod is running inside the cluster, so it can reach the K8s API
vault write auth/kubernetes/config \
  kubernetes_host="https://kubernetes.default.svc.cluster.local:443"

# Verify the configuration
vault read auth/kubernetes/config
# Key                       Value
# ---                       -----
# kubernetes_host           https://kubernetes.default.svc.cluster.local:443
# kubernetes_ca_cert        -----BEGIN CERTIFICATE-----...
# ...
```

## Exercise 4: Create a ServiceAccount and Vault Role

```bash
# Create the Kubernetes ServiceAccount that the app will use
kubectl create namespace app
kubectl create serviceaccount app-sa -n app

# Create a Vault role that binds the ServiceAccount to the policy
vault write auth/kubernetes/role/app-role \
  bound_service_account_names=app-sa \
  bound_service_account_namespaces=app \
  policies=app-policy \
  ttl=1h

# Verify the role
vault read auth/kubernetes/role/app-role
# Key                                         Value
# ---                                         -----
# bound_service_account_names                 [app-sa]
# bound_service_account_namespaces            [app]
# policies                                    [app-policy]
# token_ttl                                   1h
```

## Exercise 5: Deploy a Pod with the Vault Agent Injector

The Vault Agent Injector is a mutating webhook. When a pod is created with specific annotations, the webhook injects a Vault Agent init container and sidecar that authenticate to Vault and write secrets to a shared volume.

```yaml
# Save as app-deployment.yaml
cat > app-deployment.yaml << 'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: app
  namespace: app
spec:
  replicas: 1
  selector:
    matchLabels:
      app: app
  template:
    metadata:
      labels:
        app: app
      annotations:
        # Enable the Vault Agent Injector
        vault.hashicorp.com/agent-inject: "true"
        # Specify the Vault role to use for authentication
        vault.hashicorp.com/role: "app-role"
        # Inject the secret at /vault/secrets/config
        vault.hashicorp.com/agent-inject-secret-config: "secret/data/app/config"
        # Template: format the secret as a shell-sourceable file
        vault.hashicorp.com/agent-inject-template-config: |
          {{- with secret "secret/data/app/config" -}}
          db_password={{ .Data.data.db_password }}
          db_username={{ .Data.data.db_username }}
          api_key={{ .Data.data.api_key }}
          {{- end }}
        # Log level for debugging
        vault.hashicorp.com/log-level: "info"
    spec:
      serviceAccountName: app-sa
      containers:
      - name: app
        image: busybox:1.36
        command: ["sh", "-c", "echo 'App started. Sleeping...'; sleep 3600"]
        resources:
          limits:
            memory: "64Mi"
            cpu: "100m"
EOF

kubectl apply -f app-deployment.yaml
```

Wait for the pod to be ready:
```bash
kubectl wait --for=condition=Ready pod -l app=app -n app --timeout=120s

# Verify the injector added containers
kubectl get pod -l app=app -n app -o jsonpath='{.items[0].spec.initContainers[*].name}'
# vault-agent-init

kubectl get pod -l app=app -n app -o jsonpath='{.items[0].spec.containers[*].name}'
# app vault-agent
```

## Exercise 6: Verify the Secret is Injected

```bash
# Get the pod name
POD=$(kubectl get pod -l app=app -n app -o jsonpath='{.items[0].metadata.name}')

# Read the injected secret file
kubectl exec -it "$POD" -n app -- cat /vault/secrets/config
```

**Expected output**:
```
db_password=supersecret
db_username=app_user
api_key=my-api-key-12345
```

```bash
# Verify the Vault Agent is handling token renewal
kubectl logs "$POD" -c vault-agent -n app | head -20
# ...
# [INFO]  auth.handler: authenticating
# [INFO]  auth.handler: authentication successful, setting token
# [INFO]  sink.file: secret renewed, writing to sink
# ...
```

## Exercise 7: Verify That an Unauthorized Pod Cannot Access the Secret

Create a pod with a different (or no) ServiceAccount and verify it cannot authenticate to Vault:

```bash
# Create an unauthorized ServiceAccount
kubectl create serviceaccount unauthorized-sa -n app

cat > unauthorized-pod.yaml << 'EOF'
apiVersion: v1
kind: Pod
metadata:
  name: unauthorized-pod
  namespace: app
  annotations:
    vault.hashicorp.com/agent-inject: "true"
    vault.hashicorp.com/role: "app-role"
    vault.hashicorp.com/agent-inject-secret-config: "secret/data/app/config"
    vault.hashicorp.com/agent-inject-template-config: |
      {{- with secret "secret/data/app/config" -}}
      db_password={{ .Data.data.db_password }}
      {{- end }}
spec:
  serviceAccountName: unauthorized-sa  # Different SA — not bound to app-role
  containers:
  - name: app
    image: busybox:1.36
    command: ["sh", "-c", "sleep 3600"]
EOF

kubectl apply -f unauthorized-pod.yaml

# Wait briefly and check the init container status
sleep 30
kubectl get pod unauthorized-pod -n app
# NAME                STATUS              RESTARTS
# unauthorized-pod    Init:Error          0  (or Init:CrashLoopBackOff)

# Check the vault-agent-init container logs for the error
kubectl logs unauthorized-pod -c vault-agent-init -n app
# ...
# [ERROR] auth.handler: error authenticating: ...
# Error making API request.
# URL: PUT http://vault.vault.svc.cluster.local:8200/v1/auth/kubernetes/login
# Code: 403. Errors:
# * service account name not authorized
```

**Expected behavior**: the init container fails with a 403 from Vault, the pod never reaches Running state, and the application container never starts. This is the correct security behavior — a pod that cannot authenticate to Vault should not run.

```bash
# Clean up the unauthorized pod
kubectl delete pod unauthorized-pod -n app
```

## Exercise 8: Direct API Authentication (Alternative Pattern)

For workloads that cannot use the Vault Agent Injector (e.g., legacy applications, jobs), authenticate directly via the Vault API:

```bash
# Exec into the authorized pod and demonstrate manual auth
kubectl exec -it "$POD" -n app -- sh

# Inside the pod:
# The ServiceAccount JWT is mounted at the standard Kubernetes path
JWT=$(cat /var/run/secrets/kubernetes.io/serviceaccount/token)

# Authenticate to Vault and receive a token
VAULT_TOKEN=$(wget -qO- \
  --post-data="{\"jwt\": \"$JWT\", \"role\": \"app-role\"}" \
  --header="Content-Type: application/json" \
  http://vault.vault.svc.cluster.local:8200/v1/auth/kubernetes/login | \
  sed 's/.*"client_token":"\([^"]*\)".*/\1/')

echo "Vault token: $VAULT_TOKEN"

# Use the Vault token to read the secret
wget -qO- \
  --header="X-Vault-Token: $VAULT_TOKEN" \
  http://vault.vault.svc.cluster.local:8200/v1/secret/data/app/config | \
  sed 's/.*"data":\({[^}]*}\).*/\1/'
# {"api_key":"my-api-key-12345","db_password":"supersecret","db_username":"app_user"}

exit
```

## Validation

```python
python3 - << 'PYEOF'
checks = [
    ("Vault is running and unsealed", "vault status shows Sealed: false"),
    ("KV secret exists at secret/app/config", "vault kv get secret/app/config shows 3 keys"),
    ("Kubernetes auth method is enabled", "vault auth list shows kubernetes/"),
    ("Vault role app-role is configured", "vault read auth/kubernetes/role/app-role shows app-sa"),
    ("Authorized pod is Running (not Init:Error)", "kubectl get pod shows 2/2 Running"),
    ("Secret is at /vault/secrets/config in the pod", "cat /vault/secrets/config shows db_password"),
    ("Unauthorized pod fails to start", "kubectl get pod unauthorized-pod shows Init:Error"),
    ("Vault agent logs show successful authentication", "vault-agent logs show 'authentication successful'"),
]

print("Lab Validation Checklist:")
print()
for check, verification in checks:
    print(f"  [ ] {check}")
    print(f"      Verify: {verification}")
    print()

print("Pass criteria: all 8 checks pass.")
print("A pod that can start without a valid Vault token indicates")
print("a misconfigured injector or that the init container is not required.")
PYEOF
```

**Quick validation commands**:
```bash
# 1. Vault status
vault status | grep Sealed

# 2. Secret exists
vault kv get -format=json secret/app/config | jq '.data.data | keys'

# 3. Auth method
vault auth list | grep kubernetes

# 4. Pod running
kubectl get pod -l app=app -n app

# 5. Secret file readable
POD=$(kubectl get pod -l app=app -n app -o jsonpath='{.items[0].metadata.name}')
kubectl exec "$POD" -n app -- cat /vault/secrets/config
```

## Teardown

```bash
# Delete the app namespace (removes deployment, serviceaccount, pods)
kubectl delete namespace app

# Delete Vault
helm uninstall vault -n vault
kubectl delete namespace vault

# Delete the kind cluster
kind delete cluster --name vault-lab

# Clean up local files
rm -f app-deployment.yaml unauthorized-pod.yaml
```

## Discussion

**What this lab demonstrates**:

1. **No long-lived credentials in the pod**. The pod's ServiceAccount JWT (issued by Kubernetes, valid 1 hour via projected volume) is exchanged for a Vault token. Neither credential is a long-lived static secret. If the pod is compromised, the attacker has a credential that expires within 1 hour.

2. **Failure is the default**. An unauthorized pod fails at the init container stage — it never starts. This is the correct security posture: deny by default, require explicit authorization. Compare this to environment variable secrets, which are readable by any process in the container regardless of authorization.

3. **The injector is transparent to the application**. The `busybox` container in this lab reads a file — it has no knowledge of Vault. Legacy applications that read config from files can adopt Vault without code changes.

4. **The policy is narrow**. The `app-policy` grants read access to exactly one path (`secret/data/app/config`). If the pod is compromised, the attacker can read this secret but nothing else in Vault. This is the least-privilege principle applied to secrets access.

5. **Audit logging is automatic**. Every read of `secret/data/app/config` is recorded in Vault's audit log with: timestamp, client token (hashed), source IP, and path accessed. The audit trail exists without any application-level instrumentation.

**Production considerations not covered in this lab**:
- Vault HA (3-node Raft cluster) — dev mode is single-node, not for production.
- Auto-unseal via cloud KMS — this lab uses Shamir with a single unseal key.
- Vault Agent template for dynamic database credentials — the pattern extends naturally.
- Vault namespace isolation (Vault Enterprise) — for multi-team environments.
- Certificate management via Vault PKI engine — the next step for mTLS certificate automation.
