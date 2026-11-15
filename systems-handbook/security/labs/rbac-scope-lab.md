---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - security/identity-and-access.md
---

# Lab: RBAC Scope Review

**Type**: Hands-on Lab
**Section**: security/identity-and-access.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Text editor and optional Kubernetes cluster

## Objective

Review a small RBAC policy and tighten it from cluster-wide privilege to namespace-scoped read access.

## Setup

```bash
mkdir -p ~/labs/security/rbac-scope
cd ~/labs/security/rbac-scope
cat > role.yaml <<'EOF'
apiVersion: rbac.authorization.k8s.io/v1
kind: ClusterRoleBinding
metadata:
  name: notebook-admin
subjects:
  - kind: ServiceAccount
    name: notebook
    namespace: notebooks
roleRef:
  kind: ClusterRole
  name: cluster-admin
  apiGroup: rbac.authorization.k8s.io
EOF
```

## Exercises

### Exercise 1: Identify the blast radius
Write down what this binding grants that a notebook helper should not have.

### Exercise 2: Sketch the safer replacement
Describe the narrower role or namespace binding you would create instead.

## Validation
- the result should reduce scope materially
- the reasoning should focus on least privilege and blast radius

## Teardown

```bash
rm -rf ~/labs/security/rbac-scope
```

## Discussion
This lab is small on purpose. Most identity incidents are not exotic; they start with obviously oversized scope that nobody challenged.
