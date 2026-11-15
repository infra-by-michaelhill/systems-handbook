---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - orchestration/kubernetes-reliability.md
---

# Lab: PodDisruptionBudget and Eviction Behavior

**Type**: Hands-on Lab
**Section**: orchestration/kubernetes-reliability.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: `kind` or any disposable Kubernetes cluster; `kubectl`

## Objective

Create a small deployment with a `PodDisruptionBudget` and observe how voluntary eviction behaves.

## Setup

```bash
mkdir -p ~/labs/orchestration/pdb-eviction
cd ~/labs/orchestration/pdb-eviction
cat > app.yaml <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata:
  name: pdb-demo
spec:
  replicas: 2
  selector:
    matchLabels:
      app: pdb-demo
  template:
    metadata:
      labels:
        app: pdb-demo
    spec:
      containers:
        - name: web
          image: nginx:stable
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: pdb-demo
spec:
  minAvailable: 2
  selector:
    matchLabels:
      app: pdb-demo
EOF
kubectl apply -f app.yaml
kubectl rollout status deploy/pdb-demo
```

## Exercises

### Exercise 1: Attempt a voluntary eviction

```bash
POD=$(kubectl get pod -l app=pdb-demo -o jsonpath='{.items[0].metadata.name}')
kubectl delete pod "$POD"
```

Observe:
- direct delete may succeed because it bypasses PDB semantics differently than drain/eviction flow

### Exercise 2: Inspect the PDB

```bash
kubectl describe pdb pdb-demo
```

Explain why this PDB blocks safe voluntary reduction below two available replicas.

## Validation
- the PDB should clearly show zero allowed disruptions at steady state

## Teardown

```bash
kubectl delete -f app.yaml
rm -rf ~/labs/orchestration/pdb-eviction
```

## Discussion
The point is not Kubernetes syntax. The point is to make disruption budgets feel like a concrete capacity constraint rather than a policy checkbox.
