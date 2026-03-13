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

# Incident Drill: Overscoped Service Token

**Type**: Incident Drill
**Section**: security/identity-and-access.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A compromised service account token from a low-risk internal tool is found to have read access to production secrets and cluster-wide metadata. You need to determine whether the blast radius came from token theft or authorization scope.

## Setup

```bash
mkdir -p ~/labs/security/token-scope
cd ~/labs/security/token-scope
cat > evidence.txt <<'EOF'
token source: internal notebook helper pod
role binding: cluster-admin
pod security context otherwise restricted
audit log shows successful get/list on secrets in unrelated namespaces
no evidence of kernel breakout
EOF
```

## Exercises

### Exercise 1: Identify the dominant security failure
State why the decisive problem is authorization scope, not container escape.

### Exercise 2: Choose the first containment step
Pick one:
- rotate the token and narrow RBAC
- only patch the kernel
- restart the notebook pod
- disable audit logging

### Exercise 3: Define one preventive control
Choose a control that would have reduced blast radius even if token theft still happened.

## Validation
You should conclude the token was dangerous because its scope was wildly oversized, independent of how it was obtained.

## Discussion
This drill keeps the focus on the control that actually failed: least privilege.
