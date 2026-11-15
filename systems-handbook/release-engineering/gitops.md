---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - release-engineering/foundations.md
---

# GitOps

## Key Questions
Questions this page equips you to answer:

1. An engineer runs `kubectl apply -f` directly on a production cluster. Argo CD is running. What happens next? How does Argo CD detect and respond to drift?
2. You need to deploy to 20 clusters from one Git repository. What is the Argo CD pattern for this and what are the failure modes when one cluster goes unreachable?
3. A Flux controller is stuck in a `NotReady` state. Walk through the diagnosis sequence from `flux get all` to identifying the root cause.
4. A sync wave is designed so that a database migration Job runs before the application Deployment. The migration Job fails. What happens to the application Deployment and how do you recover?

## Mental Model

GitOps makes Git the single source of truth for cluster state. A controller continuously reconciles what is in Git against what is running in the cluster, and corrects any divergence. The result is that the only valid way to change cluster state is through Git — which means every change is reviewed, auditable, and revertable.

The operational shift: instead of asking "what commands were run to create this state?", you ask "what is in Git?". If Git and the cluster disagree, the cluster is wrong. This model dramatically simplifies incident recovery — restoring from Git is a `git push`, not a reconstruction exercise.

The failure mode: GitOps does not eliminate bugs; it eliminates untracked manual changes. A bad commit in Git will be faithfully deployed to the cluster. The safety mechanism is code review and pre-production promotion gates, not GitOps itself.

## Control Flow / Architecture

### Argo CD architecture

```
Git repository
     │
     │  (poll or webhook)
     ▼
Repo Server          ← renders manifests (Helm, Kustomize, plain YAML)
     │
     ▼
Application Controller  ← compares desired state (Git) vs actual state (cluster API)
     │                     detects OutOfSync; triggers sync
     ▼
Kubernetes API Server
     │
     ▼
Running cluster state
```

**Core objects**:
- `Application` CRD: defines source (Git repo + path + revision) and destination (cluster + namespace). One Application per deployed component per environment.
- `AppProject` CRD: defines allowed sources, destinations, and resource types for a set of Applications. The security boundary.
- `ApplicationSet` CRD: generates multiple Applications from a template (e.g., one per cluster, one per environment, one per team directory).

### Flux architecture

```
Source Controller      ← watches GitRepository, HelmRepository, OCIRepository
Kustomize Controller   ← applies Kustomization objects (subset of GitOps pipeline)
Helm Controller        ← applies HelmRelease objects
Notification Controller ← sends alerts to Slack/PagerDuty on sync events
Image Automation       ← optional: updates Git when a new image tag is pushed
```

Flux controllers are composable pipelines; each controller has a single responsibility. Argo CD is a more integrated operator with a UI; Flux is more composable but CLI-first.

## Internal Mechanics

### 1. Drift detection and auto-remediation

**How Argo CD detects drift**: every N seconds (default: 3 minutes), the Application Controller performs a three-way diff:
1. Desired state: Git manifest (rendered through Helm/Kustomize)
2. Live state: current Kubernetes object from the API server
3. Last applied state: `kubectl.kubernetes.io/last-applied-configuration` annotation

If live state ≠ desired state → `OutOfSync`. The diff is shown in the Argo CD UI.

**Manual `kubectl apply` scenario**: engineer applies a changed ConfigMap directly. Within the next reconciliation cycle (≤ 3 minutes), Argo CD detects `OutOfSync`. If `syncPolicy.automated.selfHeal: true`, Argo CD reverts the ConfigMap to the Git version automatically. If `selfHeal` is false, Argo CD reports `OutOfSync` and requires a manual sync.

```yaml
spec:
  syncPolicy:
    automated:
      prune: true      # delete resources removed from Git
      selfHeal: true   # revert manual changes to cluster
```

**What drift detection does NOT catch**:
- Resources not managed by Argo CD (no `Application` owns them). Argo CD only reconciles what it knows about.
- Admission webhook mutations: if a webhook modifies a pod spec at admission time, the live state will always differ from Git. Argo CD's `ignoreDifferences` field handles this:
```yaml
spec:
  ignoreDifferences:
    - group: apps
      kind: Deployment
      jsonPointers:
        - /spec/template/metadata/annotations/sidecar.istio.io~1status
```

### 2. Sync waves and hooks

Sync waves control ordering within a single sync operation. Lower wave numbers apply first; Argo CD waits for all resources in wave N to become healthy before starting wave N+1.

```yaml
metadata:
  annotations:
    argocd.argoproj.io/sync-wave: "0"   # runs first
```

```yaml
metadata:
  annotations:
    argocd.argoproj.io/sync-wave: "1"   # runs after wave 0 is healthy
```

**Database migration Job before application Deployment**:
```yaml
# migration-job.yaml
metadata:
  annotations:
    argocd.argoproj.io/sync-wave: "0"
    argocd.argoproj.io/hook: Sync
    argocd.argoproj.io/hook-delete-policy: BeforeHookCreation

# deployment.yaml
metadata:
  annotations:
    argocd.argoproj.io/sync-wave: "1"
```

**Failure scenario**: migration Job fails (non-zero exit code). Argo CD marks the sync as `Failed`. Wave 1 (the Deployment) does not start — the application is not updated. The cluster continues running the previous Deployment version. Recovery: fix the migration, push to Git, trigger a new sync.

**Hook types**:
- `PreSync`: runs before any resources are applied
- `Sync`: runs during the sync, wave-ordered
- `PostSync`: runs after all resources are healthy
- `SyncFail`: runs only if the sync fails (for cleanup or alerting)

### 3. ApplicationSet for multi-cluster deployments

ApplicationSet generates one Application per entry in a generator. The cluster generator creates one Application per registered cluster:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
spec:
  generators:
    - clusters:
        selector:
          matchLabels:
            env: production
  template:
    spec:
      project: production
      source:
        repoURL: https://github.com/myorg/gitops
        targetRevision: main
        path: apps/my-service/{{name}}
      destination:
        server: "{{server}}"
        namespace: my-service
      syncPolicy:
        automated:
          prune: true
          selfHeal: true
```

Each cluster has a directory in the Git repo; the `{{name}}` variable is the cluster name from the Argo CD cluster registration.

**Failure when one cluster is unreachable**: Argo CD marks that Application as `Unknown` (cannot connect to the API server). The ApplicationSet continues generating and syncing Applications for all other clusters. The unreachable cluster's Application will stay `Unknown` until connectivity is restored, at which point Argo CD resumes reconciliation. It does not block other clusters.

**20-cluster scale concerns**:
- Repo Server load: 20 clusters polling the same Git repo. Mitigate with webhook-driven sync (GitHub webhook → Argo CD `/api/webhook`) instead of polling.
- Application Controller memory: each Application requires watching all managed resources. At scale, shard the Application Controller by cluster: `argocd-application-controller` with `--shard` flag.
- Git repo structure: use an App-of-Apps pattern or ApplicationSet with a directory generator to avoid manually managing 20 × N Applications.

### 4. App-of-Apps pattern

An "app of apps" is an Argo CD Application that manages other Applications. The root Application syncs a directory of Application manifests, which in turn sync actual workloads.

```
root-app (Application)
  └── syncs: gitops/apps/
        ├── frontend-app.yaml  (Application for frontend)
        ├── backend-app.yaml   (Application for backend)
        └── infra-app.yaml     (Application for infrastructure)
```

**Bootstrap sequence** (which requires one imperative step):
```bash
# Install Argo CD (one-time)
kubectl apply -n argocd -f https://raw.githubusercontent.com/argoproj/argo-cd/stable/manifests/install.yaml

# Apply the root app (one-time)
kubectl apply -f root-app.yaml

# From here, all changes go through Git
```

After bootstrap, Argo CD manages itself and all applications declaratively.

### 5. Flux controller diagnosis

```bash
# Overview: all Flux objects and their status
flux get all -A

# Example: Kustomization stuck
flux get kustomization my-app -n flux-system
# NAME      READY   MESSAGE
# my-app    False   apply failed: failed to create resource: ...

# Detailed events for a specific object
kubectl describe kustomization my-app -n flux-system
# Look for: Events section showing reconciliation errors

# Source status (is the Git repo reachable?)
flux get source git flux-system -n flux-system
# If NotReady: SSH key auth failure, network policy blocking source controller → GitHub, wrong branch

# Force a reconciliation
flux reconcile kustomization my-app -n flux-system

# Suspend and resume (useful for debugging without disabling permanently)
flux suspend kustomization my-app
# ... manual investigation ...
flux resume kustomization my-app
```

**Common Flux `NotReady` causes**:
| Symptom | Likely cause | Fix |
|---|---|---|
| `unable to clone` | SSH key not in repo deploy keys | Add `flux-system` public key to GitHub repo |
| `context deadline exceeded` | Network policy blocking egress to GitHub | Add egress policy for source-controller |
| `validation failed` | Schema error in YAML | Fix the manifest; `flux diff kustomization` to preview |
| `health check failed` | A deployed resource is not healthy | Check the failing resource directly with `kubectl describe` |
| `reconciliation in progress` | Stuck reconciliation | `flux suspend` + `flux resume` to break the loop |

### 6. Secrets in GitOps

Secrets cannot be committed to Git in plaintext. Three patterns:

**External Secrets Operator** (preferred): secrets live in AWS Secrets Manager / Vault / GCP Secret Manager. ESO creates Kubernetes Secrets by pulling from the external store.
```yaml
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
spec:
  refreshInterval: 1h
  secretStoreRef:
    name: aws-secretsmanager
    kind: ClusterSecretStore
  target:
    name: my-app-secret
  data:
    - secretKey: DATABASE_URL
      remoteRef:
        key: prod/my-app/database-url
```

**Sealed Secrets**: a controller holds a cluster-specific key. Secrets are encrypted with the public key and committed to Git as `SealedSecret` objects. The controller decrypts them at apply time. Risk: if the cluster key is lost, the secrets must be re-sealed.

**SOPS with age or KMS**: Git-committed YAML files are encrypted with SOPS. Flux has native SOPS decryption support. The decryption key is stored in a Kubernetes Secret (bootstrapped imperatively once).

## Operational Relevance

- **selfHeal: true means manual changes are reverted**. Ensure all engineers know this. A hotfix that bypasses Git will be undone within 3 minutes. For genuine hotfixes under incident conditions, the correct path is an emergency commit to Git, not a direct `kubectl apply`.
- **Pruning deletes resources removed from Git**. `prune: true` is convenient but dangerous for resources that should persist (PersistentVolumeClaims, CRDs). Use `argocd.argoproj.io/sync-options: Prune=false` on resources that should never be pruned.
- **Argo CD does not manage cluster bootstrap**. The Argo CD installation itself, cluster registration, and the root Application require an initial imperative step. Document and automate this bootstrap procedure; it's needed for disaster recovery.
- **Git history is the deployment audit log**. The commit that triggered a deployment, the reviewer who approved it, and the time it happened are all in `git log`. For compliance requirements, this is often superior to kubectl audit logs.

## Debugging / Failure Scenarios

### Scenario: Application is OutOfSync but sync keeps failing

1. `argocd app get my-app` — check the sync status and last sync message.
2. `argocd app diff my-app` — see exactly what differs between Git and the cluster.
3. Common causes: resource validation webhook rejecting the sync, RBAC insufficient for the Application Controller service account, resource already owned by another Application.
4. Check Application Controller logs: `kubectl logs -n argocd deployment/argocd-application-controller`.
5. If a webhook is rejecting: `kubectl describe validatingwebhookconfigurations` and check if the webhook is blocking the specific resource kind.

### Scenario: Flux Kustomization applies successfully but pods crash

GitOps applied the manifests without error, but the pods are in `CrashLoopBackOff`. This is expected behavior — GitOps guarantees that manifests are applied; it does not guarantee that the resulting pods are healthy (unless you have health checks configured).

1. Check health assessment: `flux get kustomization my-app` — Flux marks kustomizations Healthy only after all managed resources pass their health checks.
2. `kubectl describe pod <crashing-pod>` for the actual error.
3. Flux will continuously retry health checks; the kustomization will eventually mark as `Failed` if pods don't become healthy within `spec.timeout`.
4. Fix: push a corrected manifest to Git; Flux will apply it on the next reconciliation.

## Observability

- **Sync success rate per Application**: track `argocd_app_sync_total{phase="Succeeded"}` vs `{phase="Failed"}`. Alert on failure rate > 5%.
- **OutOfSync Application count**: `argocd_app_info{sync_status="OutOfSync"}` — any nonzero value is worth alerting on if `selfHeal` is enabled (should auto-resolve).
- **Reconciliation lag**: time between Git commit and cluster apply. Alert if > 5 minutes (indicates webhook failure or polling delay).
- **Flux controller readiness**: `gotk_reconcile_condition{type="Ready",status="False"}` — alert on any controller NotReady.
- **Secret rotation lag**: if using External Secrets Operator, track `externalsecret_sync_calls_total{status="error"}` to detect failed secret rotations.

## References
- Argo CD documentation (argo-cd.readthedocs.io).
- Flux documentation (fluxcd.io/docs).
- Weaveworks "GitOps: What You Need to Know" (gitops.tech).
- Codefresh "Argo CD vs Flux" comparison (codefresh.io/blog).
- External Secrets Operator documentation (external-secrets.io).

## Labs
- [argo-canary-lab.md](labs/argo-canary-lab.md)
- [rollback-recommendation-memo-lab.md](labs/rollback-recommendation-memo-lab.md)
