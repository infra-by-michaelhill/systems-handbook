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

# Release Engineering Foundations

## Key Questions
Questions this page equips you to answer:

1. A deployment completes successfully but users report errors. Is this a deployment failure or a release failure? What does the distinction imply for your response?
2. Your staging environment validates every deployment but production still has incidents. What is the structural gap and how do you narrow it?
3. A CI pipeline has 40% flaky test rate. How does this affect release cadence and what is the correct remediation path?
4. A rollback takes 45 minutes. What design changes reduce this to under 5 minutes?

## Mental Model

Release engineering is the system that takes a committed change and makes it available to users safely. It is distinct from software development (writing code) and from operations (running systems). Its core concerns are: **how fast can a change move from commit to production?**, **how confidently?**, and **how quickly can a bad change be reversed?**

Key distinction: **deployment ≠ release**. Deployment means software is running in an environment. Release means that software is serving user traffic. Feature flags decouple these — code can be deployed to all instances while the new behavior is gated for 0% of users. This decoupling is the primary blast radius control mechanism in modern release engineering.

## Control Flow / Architecture

### CI/CD pipeline model

```
commit → build → test → artifact → promote → deploy → release
```

Each stage is a gate:
- **Build**: hermetic compilation; fails on compile error or missing dependency
- **Test**: unit → integration → E2E; fails on test failure or coverage threshold
- **Artifact**: image build, signing, SBOM generation; fails on vulnerability policy violation
- **Promote**: move artifact from dev registry to staging/prod registry; fails on policy check
- **Deploy**: update running environment to new artifact version; fails on health check timeout
- **Release**: expose traffic to new version; fails on canary metric threshold

Pipeline reliability is a production reliability concern. A CI system at 99% per-stage reliability with 6 stages has `0.99^6 ≈ 94%` pass rate — 6% of commits never reach users not because of bugs but because of pipeline flakiness.

## Internal Mechanics

### 1. Deployment vs release

| Concept | Definition | Failure mode |
|---|---|---|
| Deployment | New binary/container running in an environment | Crash loop, OOM, failed health check |
| Release | New behavior visible to users | Regression, degraded UX, data corruption |

**Why the distinction matters**: when a deployment succeeds but users report errors, the bug is in the code — not the deploy process. The response is a code fix or a feature flag toggle to disable the new behavior, not a deployment rollback. When a deployment fails (crash loop), the response is always a rollback.

**Feature flags decouple these explicitly**: deploy `v2` to all pods; gate new behavior behind `flag_new_checkout = false`; 0% of users see any change. Enable the flag for 1% → 10% → 100% independently of the deployment. A flag incident is resolved in seconds (toggle the flag); a deployment incident takes minutes (rollout the previous image).

### 2. Artifact lifecycle and promotion

```
source code
    ↓  build (hermetic, reproducible)
image/binary (SHA256 digest)
    ↓  push
dev registry  →  staging registry  →  prod registry
                  (promotion gate)     (promotion gate)
```

**Build once, promote many**: the same artifact (identified by digest, not tag) is promoted across environments. Rebuilding from source for each environment introduces reproducibility risk — compiler version differences, dependency resolution non-determinism, or build environment drift can produce different binaries from identical source.

**Promotion gates**: automated checks before an artifact is allowed to move to the next environment. Typical gates:
- All tests passing on the current artifact
- Vulnerability scan passes policy (no CRITICAL CVEs, HIGH CVEs have fixes)
- SBOM attestation present and signed
- Staging deployment soak period elapsed (e.g., 30 minutes in staging with zero errors)

**Tag mutability is dangerous**: deploying image tag `latest` or `v2` allows the registry to serve a different image on every pull. Pin deployments to digest (`image@sha256:abc123...`). A tag is a mutable pointer; a digest is an immutable identifier.

### 3. GitOps vs imperative delivery

| Model | Description | Rollback | Audit trail |
|---|---|---|---|
| Imperative | Pipeline directly calls `kubectl apply` or deployment API | Re-run previous pipeline | Pipeline logs only |
| GitOps | Git is source of truth; controller reconciles cluster state to Git | `git revert` + push | Full git history |

**GitOps advantages**:
- Drift detection: if someone `kubectl apply`s something manually, the GitOps controller sees drift and can alert or auto-revert.
- Rollback = `git revert`: auditable, reviewable, same process as any other change.
- Disaster recovery: re-sync from Git rebuilds the environment from a known state.

**GitOps limitations**:
- Secrets cannot live in Git (use External Secrets Operator or sealed secrets).
- Initial bootstrap requires imperative step to install the GitOps controller.
- Reconciliation lag: changes take seconds to minutes to propagate from Git commit to cluster state.

### 4. Release risk model

Three independent factors determine the survivability of a bad release:

```
Risk = blast_radius × (detection_time + rollback_time)
```

- **Blast radius**: how many users are affected? Rolling deployments limit blast radius by updating a fraction of replicas at a time. Canary releases limit it to a percentage of traffic. Feature flags limit it to the enabled user segment.
- **Detection time**: how quickly do you know something is wrong? Requires alerting on SLI metrics (error rate, latency) with short windows and low thresholds. A 5-minute alert window with p99 latency SLO means you detect in ≤5 minutes.
- **Rollback time**: how quickly can you revert? Rollback time is determined by: artifact availability (is the old image still in registry?), rollout speed (rolling update time for the fleet), and automation (is rollback triggered automatically or requires human action?).

**45-minute rollback**: typical cause is either (a) the previous artifact was garbage-collected from the registry, or (b) the rollout itself is slow (large fleet, conservative `maxSurge/maxUnavailable`, slow health checks). Fix: retain N previous artifact versions in registry; increase `maxSurge`; tighten health check timeouts.

### 5. Environment promotion pattern

**What staging validates**:
- The artifact runs without crashing
- Integration tests with realistic (but not real) data pass
- Latency and throughput under synthetic load meet SLOs

**The staging-production gap**:
- **Traffic volume**: staging rarely gets production traffic volume; some bugs only appear at scale
- **Data**: staging data is synthetic; production data has edge cases staging never sees
- **Dependencies**: staging may use stubbed or versioned dependencies; production has live external services
- **Hardware**: staging may use smaller instances or different GPU types

**Narrowing the gap**:
- **Shadow traffic**: replay production traffic against staging in parallel; compare responses
- **Production canary**: expose 1% of real users to the new version; this is the only way to test with real production traffic
- **Chaos injection in staging**: deliberately inject failures to test resilience in a lower-stakes environment

### 6. DORA metrics and what they measure

| Metric | Definition | What it reveals |
|---|---|---|
| Deployment frequency | How often code deploys to production | Release system throughput |
| Lead time for changes | Commit → production time | Pipeline efficiency |
| Change failure rate | % of deployments causing incidents | Release quality / testing coverage |
| Mean time to recovery (MTTR) | Time to restore service after incident | Rollback + detection speed |
| **Reducing deploy frequency** is usually wrong | — | Slow deploys mean larger batches → higher blast radius |

Elite teams (per DORA research): deploy multiple times per day, lead time < 1 hour, change failure rate < 5%, MTTR < 1 hour.

**Change failure rate vs flaky test rate**: flaky tests inflate the CI failure rate without reflecting real code bugs. Flaky tests must be quarantined and fixed, not ignored — they mask real failures and desensitize engineers to CI failure signals.

## Operational Relevance

- **Rollback must be tested before it is needed.** Run a rollback drill quarterly. A rollback path that has never been exercised will fail under incident pressure.
- **Feature flags require their own lifecycle management.** Dead flags accumulate; they obscure control flow and create operational debt. Each flag should have a removal deadline set at creation time.
- **Pipeline reliability is a release velocity multiplier.** 10% flakiness means engineers re-run CI 10% of the time, wasting cycles and losing trust in the signal. Fix flaky tests before adding new ones.
- **Artifact retention policy is safety-critical.** Deleting artifacts that are still referenced by running workloads (or that are the previous stable version) breaks the rollback path. Retain at minimum the last 5 deployed versions.

## Debugging / Failure Scenarios

### Scenario: Deployment succeeds, users report errors

1. Confirm the new version is deployed: `kubectl rollout status deployment/my-app`.
2. Check if the new version is actually serving traffic (not yet promoted behind feature flag).
3. Check error rate on the new version pods specifically (pod-level metrics, not aggregate).
4. If errors are in new code paths: toggle feature flag to 0% immediately; this is faster than a rollout rollback.
5. If errors are in unchanged code paths: the deployment may have exposed an existing bug. Check recent dependency changes.

### Scenario: Rollback triggered but fails

1. Check if the previous image digest is still in registry: `crane digest <image>@<previous_sha>`.
2. If garbage-collected: pull from backup registry or rebuild from the previous release tag in git.
3. If rollback is slow (>10 min): check `maxSurge` and `maxUnavailable` settings; check if health check timeouts are too generous.
4. If rollback itself is deploying a broken image (regression): pin to a specific known-good digest, not a tag.

## Observability

- **Pipeline stage duration trends**: alert if any stage takes > 2× its p90 baseline (indicates resource contention, flaky dependency, or cache miss).
- **Flaky test rate per suite**: track weekly; alert if any suite exceeds 5% flakiness.
- **Artifact promotion gate failure rate**: what fraction of artifacts fail staging gates? High rates indicate test coverage gaps or staging environment instability.
- **Rollback frequency**: track per service; frequent rollbacks indicate insufficient pre-production testing or overly aggressive release cadence.
- **Change failure rate** (DORA): incidents per deployment; alert if 7-day rolling rate exceeds 10%.

## References
- Forsgren, Humble, Kim. "Accelerate: The Science of Lean Software and DevOps". DORA metrics.
- Humble, Farley. "Continuous Delivery". Addison-Wesley 2010.
- SLSA framework specification (slsa.dev).
- Google SRE Book chapter 8: Release Engineering.

## Labs
- [argo-canary-lab.md](labs/argo-canary-lab.md)
- [expand-contract-lab.md](labs/expand-contract-lab.md)
- [sbom-cosign-lab.md](labs/sbom-cosign-lab.md)
- [schema-migration-drill.md](labs/schema-migration-drill.md)
- [rollback-recommendation-memo-lab.md](labs/rollback-recommendation-memo-lab.md)
