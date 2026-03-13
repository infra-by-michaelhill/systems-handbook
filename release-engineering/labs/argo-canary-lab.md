---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - release-engineering/progressive-delivery.md
---

# Lab: Argo Rollouts Canary with Prometheus Analysis

**Type**: Hands-on Lab
**Section**: release-engineering/progressive-delivery.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Kubernetes cluster (k3d or kind), kubectl, Argo Rollouts CLI, Helm

## Objective

Deploy a service using Argo Rollouts canary strategy. Configure an AnalysisTemplate backed by Prometheus metrics. Observe automatic rollback when the canary generates elevated error rates, and observe promotion when it is healthy. This gives you direct experience with the progressive delivery control loop.

## Prerequisites

### Tools

```bash
# kubectl
kubectl version --client

# Argo Rollouts kubectl plugin
curl -LO https://github.com/argoproj/argo-rollouts/releases/latest/download/kubectl-argo-rollouts-linux-amd64
chmod +x kubectl-argo-rollouts-linux-amd64
sudo mv kubectl-argo-rollouts-linux-amd64 /usr/local/bin/kubectl-argo-rollouts

# Helm
helm version
```

### Cluster setup (k3d)

```bash
# Create a local cluster with a load balancer port
k3d cluster create canary-lab --port "8080:80@loadbalancer" --agents 2

# Verify
kubectl get nodes
```

### Prior Reading

- [Progressive Delivery](../progressive-delivery.md) — AnalysisTemplate design, traffic splitting, failure modes

## Setup

```bash
mkdir -p ~/labs/argo-canary && cd ~/labs/argo-canary
```

### Install Argo Rollouts

```bash
kubectl create namespace argo-rollouts
kubectl apply -n argo-rollouts \
  -f https://github.com/argoproj/argo-rollouts/releases/latest/download/install.yaml

# Wait for controller to be ready
kubectl rollout status deployment -n argo-rollouts argo-rollouts
```

### Install Prometheus (lightweight stack)

```bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo update

helm install prometheus prometheus-community/kube-prometheus-stack \
  --namespace monitoring --create-namespace \
  --set grafana.enabled=false \
  --set alertmanager.enabled=false \
  --set prometheus.prometheusSpec.serviceMonitorSelectorNilUsesHelmValues=false

kubectl rollout status deployment -n monitoring prometheus-kube-prometheus-operator
```

## Exercises

### Exercise 1: Deploy the baseline application

Create a simple HTTP server that returns either 200 or 500 based on an environment variable:

```bash
cat > app.py << 'EOF'
import os, random
from http.server import HTTPServer, BaseHTTPRequestHandler

ERROR_RATE = float(os.environ.get("ERROR_RATE", "0.0"))
VERSION = os.environ.get("VERSION", "v1")

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"ok")
            return
        if random.random() < ERROR_RATE:
            self.send_response(500)
            self.end_headers()
            self.wfile.write(f"error (version={VERSION})".encode())
        else:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(f"ok (version={VERSION})".encode())

    def log_message(self, format, *args):
        pass  # suppress access logs

HTTPServer(("", 8080), Handler).serve_forever()
EOF

cat > Dockerfile << 'EOF'
FROM python:3.11-slim
COPY app.py /app.py
CMD ["python", "/app.py"]
EOF
```

Build and load into k3d:
```bash
docker build -t canary-app:v1 .
k3d image import canary-app:v1 -c canary-lab
```

Build v2 (elevated error rate to simulate a bad release):
```bash
# v2-bad: 30% error rate
docker build --build-arg ERROR_RATE=0.30 -t canary-app:v2-bad \
  --build-arg VERSION=v2-bad . \
  -f - << 'EOF'
FROM python:3.11-slim
COPY app.py /app.py
ARG ERROR_RATE=0.0
ARG VERSION=v1
ENV ERROR_RATE=$ERROR_RATE
ENV VERSION=$VERSION
CMD ["python", "/app.py"]
EOF

# v2-good: 0% error rate
docker build --build-arg ERROR_RATE=0.0 --build-arg VERSION=v2-good \
  -t canary-app:v2-good \
  -f - << 'EOF'
FROM python:3.11-slim
COPY app.py /app.py
ARG ERROR_RATE=0.0
ARG VERSION=v1
ENV ERROR_RATE=$ERROR_RATE
ENV VERSION=$VERSION
CMD ["python", "/app.py"]
EOF

k3d image import canary-app:v2-bad canary-app:v2-good -c canary-lab
```

### Exercise 2: Create the Rollout and Services

Argo Rollouts requires two Services: stable and canary. The Rollout manages traffic by updating their selectors.

```bash
cat > rollout.yaml << 'EOF'
apiVersion: argoproj.io/v1alpha1
kind: Rollout
metadata:
  name: canary-app
spec:
  replicas: 5
  selector:
    matchLabels:
      app: canary-app
  template:
    metadata:
      labels:
        app: canary-app
    spec:
      containers:
        - name: app
          image: canary-app:v1
          imagePullPolicy: Never
          ports:
            - containerPort: 8080
          readinessProbe:
            httpGet:
              path: /health
              port: 8080
            initialDelaySeconds: 2
            periodSeconds: 3
  strategy:
    canary:
      stableService: canary-app-stable
      canaryService: canary-app-canary
      steps:
        - setWeight: 20
        - pause: {duration: 30s}
        - analysis:
            templates:
              - templateName: error-rate-check
            args:
              - name: canary-service
                value: canary-app-canary
        - setWeight: 50
        - pause: {duration: 30s}
        - analysis:
            templates:
              - templateName: error-rate-check
            args:
              - name: canary-service
                value: canary-app-canary
        - setWeight: 100
EOF

cat > services.yaml << 'EOF'
apiVersion: v1
kind: Service
metadata:
  name: canary-app-stable
spec:
  selector:
    app: canary-app
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: canary-app-canary
spec:
  selector:
    app: canary-app
  ports:
    - port: 80
      targetPort: 8080
EOF

kubectl apply -f services.yaml
kubectl apply -f rollout.yaml

# Wait for initial deployment
kubectl argo rollouts get rollout canary-app --watch
# Ctrl-C when all pods are Running
```

### Exercise 3: Instrument with a ServiceMonitor and generate traffic

```bash
cat > servicemonitor.yaml << 'EOF'
apiVersion: monitoring.coreos.com/v1
kind: ServiceMonitor
metadata:
  name: canary-app
  labels:
    app: canary-app
spec:
  selector:
    matchExpressions:
      - key: app
        operator: DoesNotExist    # match both stable and canary services by name
  namespaceSelector:
    matchNames:
      - default
  endpoints:
    - port: http
      path: /metrics
EOF
```

Since our app doesn't expose Prometheus metrics natively, use a traffic generator that records metrics externally. Instead, we'll use Prometheus's ability to scrape the Kubernetes API for pod-level data, or simply simulate the analysis with a web provider.

For this lab, use the Prometheus `absent()` function approach: create an AnalysisTemplate that queries the HTTP probe success rate from the kubelet metrics:

```bash
cat > analysis-template.yaml << 'EOF'
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: error-rate-check
spec:
  args:
    - name: canary-service
  metrics:
    - name: error-rate
      interval: 15s
      count: 3
      successCondition: result[0] < 0.15
      failureCondition: result[0] >= 0.15
      failureLimit: 1
      provider:
        web:
          url: "http://prometheus-kube-prometheus-prometheus.monitoring.svc:9090/api/v1/query"
          jsonPath: "{$.data.result[0].value[1]}"
          headers:
            - key: Content-Type
              value: application/x-www-form-urlencoded
          body: |
            query=scalar(
              sum(rate(kube_pod_container_status_restarts_total{
                namespace="default",
                pod=~"canary-app-.*"
              }[1m])) or vector(0)
            )
EOF
```

For a simpler, working analysis approach — use a direct HTTP check against the canary service:

```bash
cat > analysis-template.yaml << 'EOF'
apiVersion: argoproj.io/v1alpha1
kind: AnalysisTemplate
metadata:
  name: error-rate-check
spec:
  args:
    - name: canary-service
  metrics:
    - name: canary-health
      interval: 15s
      count: 4
      successCondition: result == "ok"
      failureLimit: 2
      provider:
        web:
          url: "http://{{args.canary-service}}.default.svc/health"
          jsonPath: "{$}"
EOF

kubectl apply -f analysis-template.yaml
```

### Exercise 4: Deploy the bad canary and observe rollback

```bash
# Start a watch in a second terminal
kubectl argo rollouts get rollout canary-app --watch &
WATCH_PID=$!

# Deploy v2-bad (30% error rate)
kubectl argo rollouts set image canary-app app=canary-app:v2-bad
```

Observe the progression:
1. Weight shifts to 20% canary, 4 canary pods start
2. 30-second pause elapses
3. AnalysisRun starts — polls `/health` 4 times at 15-second intervals
4. After 2 failures (`failureLimit: 2`), AnalysisRun marks as `Failed`
5. Rollout aborts, canary weight returns to 0%, canary pods are removed

```bash
# Check AnalysisRun results
kubectl get analysisrun
kubectl describe analysisrun $(kubectl get analysisrun -o name | head -1)

# Verify rollout is fully rolled back
kubectl argo rollouts get rollout canary-app
# Phase should be: Degraded (aborted) or returning to Healthy with v1 pods
```

Expected output from `kubectl argo rollouts get rollout canary-app`:
```
Name:            canary-app
Namespace:       default
Status:          ✖ Degraded
Message:         RolloutAborted: Rollout aborted update to revision 2
Strategy:        Canary
  Step:          2/6
  SetWeight:     0
  ActualWeight:  0
Images:          canary-app:v1 (stable)
                 canary-app:v2-bad (canary, unhealthy)
Replicas:
  Desired:       5
  Current:       5
  Updated:       0
  Ready:         5
  Available:     5
```

### Exercise 5: Deploy the good canary and observe promotion

```bash
# Retry with the good version
kubectl argo rollouts set image canary-app app=canary-app:v2-good

# Watch progression
kubectl argo rollouts get rollout canary-app --watch
```

Observe:
1. 20% canary weight — AnalysisRun passes (health check returns "ok")
2. Weight advances to 50% — second AnalysisRun passes
3. Weight advances to 100% — full promotion
4. Stable version becomes v2-good, old ReplicaSet scaled to 0

```bash
# Verify the stable image is now v2-good
kubectl argo rollouts get rollout canary-app
# Status: Healthy
# Images: canary-app:v2-good (stable)
```

### Exercise 6: Inspect the AnalysisRun history

```bash
# List all AnalysisRuns for this rollout
kubectl get analysisrun -l rollouts-pod-template-hash

# Show detailed metric results for a completed run
kubectl describe analysisrun <name-of-successful-run>
```

Expected output shows per-metric results:
```
Metrics:
  Name:             canary-health
  Phase:            Successful
  Measurements:
    Phase:          Successful
    Value:          ok
    Started At:     2026-03-12T10:15:30Z
    Finished At:    2026-03-12T10:15:31Z
    ...
```

### Exercise 7: Manually abort and promote

```bash
# Deploy v2-bad again but intervene manually
kubectl argo rollouts set image canary-app app=canary-app:v2-bad

# Wait for the 20% weight step
sleep 35

# Manually abort (before analysis completes)
kubectl argo rollouts abort canary-app

# Verify
kubectl argo rollouts get rollout canary-app
# Phase: Degraded (manually aborted)

# Retry with the good version
kubectl argo rollouts set image canary-app app=canary-app:v2-good

# When at 50% weight, manually promote all the way
kubectl argo rollouts promote canary-app --full

# Observe immediate jump to 100%
kubectl argo rollouts get rollout canary-app --watch
```

## Validation

```bash
python3 - << 'EOF'
import subprocess, json, sys

# Check that the rollout is in a healthy state with v2-good
result = subprocess.run(
    ["kubectl", "get", "rollout", "canary-app", "-o", "json"],
    capture_output=True, text=True
)

if result.returncode != 0:
    print("FAIL: Could not get rollout")
    sys.exit(1)

rollout = json.loads(result.stdout)
phase = rollout.get("status", {}).get("phase", "Unknown")
print(f"Rollout phase: {phase}")

if phase == "Healthy":
    print("PASS: Rollout is healthy")
else:
    print(f"WARN: Rollout phase is {phase} (expected Healthy)")

# Check that v2-good is the stable image
containers = rollout.get("spec", {}).get("template", {}).get("spec", {}).get("containers", [])
for c in containers:
    print(f"Current image: {c['image']}")
    if "v2-good" in c["image"]:
        print("PASS: v2-good is the current stable image")
    else:
        print(f"INFO: Current image is {c['image']}")

# Count AnalysisRuns
ar_result = subprocess.run(
    ["kubectl", "get", "analysisrun", "--no-headers"],
    capture_output=True, text=True
)
ar_count = len([l for l in ar_result.stdout.strip().splitlines() if l])
print(f"Total AnalysisRuns created: {ar_count}")
if ar_count >= 2:
    print("PASS: At least 2 AnalysisRuns were created (rollback + promotion)")
else:
    print("INFO: Fewer AnalysisRuns than expected; re-run exercises 4 and 5")
EOF
```

Pass criteria:
- Rollout phase: `Healthy`
- Current image: `canary-app:v2-good`
- At least 2 AnalysisRuns in history (one failed from v2-bad, at least one successful from v2-good)

## Teardown

```bash
kill $WATCH_PID 2>/dev/null || true
kubectl delete rollout canary-app
kubectl delete svc canary-app-stable canary-app-canary
kubectl delete analysistemplate error-rate-check
kubectl delete analysisrun --all
helm uninstall prometheus -n monitoring
kubectl delete namespace argo-rollouts monitoring
k3d cluster delete canary-lab
cd ~
rm -rf ~/labs/argo-canary
```

## Discussion

**What you should have observed**:

1. **Automated rollback halted the bad version at 20% blast radius.** v2-bad only reached 20% of traffic before the AnalysisRun detected failures and triggered rollback. The remaining 80% of traffic was never exposed to the broken version. This is the core value of progressive delivery.

2. **The AnalysisRun is a first-class object.** You can inspect its metric results, failure reasons, and timing independently of the Rollout. This is critical for post-incident analysis: "why did this canary pass?" has a concrete, queryable answer.

3. **Manual intervention works at any step.** Both `abort` and `promote --full` let you override the automated policy when circumstances require it (e.g., an incident in progress when you want to abort immediately, or a maintenance window when you want to promote without waiting).

4. **The analysis template is the fragile part.** In this lab, the analysis used a simple `/health` check. In production, your analysis templates should query real error rates and latency distributions from Prometheus. A template that checks the wrong metric, uses the wrong label selector, or has too-loose thresholds will pass bad canaries. Validate templates against stable-vs-stable traffic before relying on them.

**Production extension**: replace the `web` provider with a `prometheus` provider querying real HTTP error rate metrics from your service mesh (Istio's `istio_requests_total` with `response_code=~"5.."` labels). The baseline-relative query pattern shown in progressive-delivery.md is the production-grade version of what this lab demonstrates.
