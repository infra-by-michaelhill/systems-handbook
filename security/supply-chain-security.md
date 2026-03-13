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

# Supply Chain Security

## Key Questions
Questions this page equips you to answer:

1. A critical CVE is published for a library. How do you determine within 1 hour which of your 50 services are affected?
2. A container image is tagged `latest`. What is the security risk and what is the fix?
3. How do you verify that a container running in production was built from the exact commit in your git repository?
4. The `xz` backdoor (CVE-2024-3094) was introduced in a dependency not directly imported by the affected systems. What does this imply about your vulnerability scanning strategy?

## Mental Model

A software supply chain is every step from source code to a running workload: the code you write, the dependencies you import, the build system that compiles it, the CI pipeline that runs tests, the registry that stores the artifact, and the deployment system that runs it. Each step is a potential injection point for malicious or vulnerable code.

The SolarWinds attack injected malicious code into a build system. The XZ utils attack modified a library's build scripts to backdoor the compiled binary. Both bypassed conventional defenses (code review, vulnerability scanning) because the attack happened at a layer below what was reviewed.

**The supply chain security posture**: know what is in your software (SBOM), verify where it came from (provenance), and enforce that production only runs verified artifacts (admission control).

## Control Flow / Architecture

### SLSA trust hierarchy

```
Level 1: Provenance exists (build metadata is generated)
    ↓
Level 2: Provenance is signed (tamper-evident)
    ↓
Level 3: Build platform is hardened (isolated builds, auditable)
    ↓
Level 4: Hermetic + two-party review (reproducible builds, two humans review every change)
```

Most infrastructure should target SLSA Level 2–3. Level 4 is appropriate for the most sensitive components (inference kernel, model weight integrity tooling).

### Artifact verification pipeline

```
git commit → CI build → sign image (cosign) → push to registry
                                                    │
                               OCI registry stores: │
                               ├── image manifest   │
                               ├── .sig (signature) │
                               └── .att (attestation SBOM + provenance)
                                                    │
                               Kubernetes admission: │
                               └── Kyverno/OPA verify signature before scheduling
```

## Internal Mechanics

### 1. SolarWinds and XZ attack archetypes

**SolarWinds (2020)**: attackers compromised the Orion build system. A malicious DLL was injected into the legitimate build pipeline and signed with SolarWinds' own code-signing certificate. 18,000 organizations installed the backdoored update. The attack was undetectable by signature verification because the signature was genuine.

**Defense implication**: signature verification is not sufficient. You must also verify that the signing key was used by the expected build system and that the build was triggered by the expected source commit (provenance).

**XZ utils (CVE-2024-3094, 2024)**: a maintainer who had built trust over two years introduced malicious code into the `xz` compression library's build scripts (`m4/build-to-host.m4`). The backdoor targeted `sshd` on specific Linux distributions. The malicious code was in build-time scripts, not in the C source — it would not appear in a source code audit of the `.c` files.

**Defense implication**: scanning only direct dependencies is insufficient. Transitive dependencies (and their build scripts) are also attack surface. An SBOM must include transitive dependencies. Vulnerability scanning must cover the full dependency tree.

### 2. SBOM generation with Syft

A Software Bill of Materials (SBOM) is a machine-readable inventory of all software components: libraries, their versions, their licenses, and their relationships.

```bash
# Install Syft
curl -sSfL https://raw.githubusercontent.com/anchore/syft/main/install.sh | sh -s -- -b /usr/local/bin

# Generate SBOM in SPDX JSON format
syft inference-service:v1.2.3 -o spdx-json > inference-service-v1.2.3.spdx.json

# Generate SBOM in CycloneDX format
syft inference-service:v1.2.3 -o cyclonedx-json > inference-service-v1.2.3.cdx.json

# Inspect what's in the SBOM
cat inference-service-v1.2.3.spdx.json | jq '.packages[] | {name: .name, version: .versionInfo, purl: .externalRefs[]?.referenceLocator}' | head -30
```

**Answering "which services are affected by CVE-X"**:
```bash
# Using Grype to scan against vulnerability databases
grype sbom:inference-service-v1.2.3.spdx.json

# For 50 services: scan all SBOMs and filter for the specific CVE
for sbom in sboms/*.spdx.json; do
  service=$(basename "$sbom" .spdx.json)
  result=$(grype sbom:"$sbom" --only-fixed 2>/dev/null | grep "CVE-2024-XXXXX")
  if [ -n "$result" ]; then
    echo "AFFECTED: $service"
    echo "$result"
  fi
done
```

**SBOM for transitive dependencies**: by default, Syft includes all layers of a container image, which includes transitive dependencies installed by `pip`, `npm`, `apt`, etc. This is why SBOM scanning catches XZ-style transitive attacks that source code review misses.

### 3. Container image hygiene

**Minimal base images**:
```dockerfile
# Bad: full Debian image (700+ packages, large attack surface)
FROM python:3.12

# Better: slim variant
FROM python:3.12-slim

# Best for compiled binaries: distroless (no shell, no package manager)
FROM gcr.io/distroless/python3-debian12
```

**Pin by digest, not tag**:
```dockerfile
# Bad: tag can be overwritten silently
FROM python:3.12-slim

# Correct: digest is immutable
FROM python:3.12-slim@sha256:abc123...

# Pin base images in CI with digest pinning tools
# Example: crane digest python:3.12-slim
```

**Never run as root**:
```dockerfile
FROM python:3.12-slim@sha256:abc123...
# Create and use non-root user
RUN groupadd -r appuser && useradd -r -g appuser appuser
USER appuser
WORKDIR /app
COPY --chown=appuser:appuser requirements.txt .
RUN pip install --user -r requirements.txt
COPY --chown=appuser:appuser . .
CMD ["python", "serve.py"]
```

**Multi-stage builds** separate the build environment (with compilers and build tools) from the runtime image:
```dockerfile
# Build stage: has all build tools
FROM python:3.12 AS builder
WORKDIR /app
COPY requirements.txt .
RUN pip install --prefix=/install -r requirements.txt

# Runtime stage: minimal
FROM gcr.io/distroless/python3-debian12
COPY --from=builder /install /usr/local
COPY . /app
CMD ["/app/serve.py"]
```

### 4. Signing container images with cosign

Cosign (part of Sigstore) signs container images. The signature is stored in the OCI registry alongside the image.

```bash
# Generate a signing key pair (or use keyless with OIDC)
cosign generate-key-pair

# Sign an image after pushing
cosign sign --key cosign.key inference-service:v1.2.3

# Verify a signature before pulling
cosign verify --key cosign.pub inference-service:v1.2.3

# Keyless signing (in CI, uses OIDC identity — no key management)
# GitHub Actions example:
cosign sign \
  --identity-token="$(cat $ACTIONS_ID_TOKEN_REQUEST_TOKEN)" \
  inference-service:v1.2.3

# Attach SBOM as attestation
cosign attest --predicate inference-service-v1.2.3.spdx.json \
  --type spdxjson \
  --key cosign.key \
  inference-service:v1.2.3
```

**OCI storage layout**: cosign stores signatures and attestations in the same OCI registry:
```
registry.example.com/inference-service:v1.2.3          ← image
registry.example.com/inference-service:sha256-abc123.sig  ← signature
registry.example.com/inference-service:sha256-abc123.att  ← attestation (SBOM)
```

**Verify provenance (commit → image)**:
```bash
# Inspect attestation to see which commit built this image
cosign verify-attestation --key cosign.pub \
  --type slsaprovenance inference-service:v1.2.3 | \
  jq '.payload | @base64d | fromjson | .predicate.materials'
# Shows: {uri: "git+https://github.com/org/repo", digest: {sha1: "abc123..."}}
```

### 5. Admission control enforcement with Kyverno

Kyverno enforces image policies at admission time — pods with unsigned or unverified images are rejected before they schedule.

```yaml
apiVersion: kyverno.io/v1
kind: ClusterPolicy
metadata:
  name: require-signed-images
spec:
  validationFailureAction: Enforce
  background: false
  rules:
  - name: verify-image-signature
    match:
      any:
      - resources:
          kinds: ["Pod"]
          namespaces: ["inference", "training"]
    verifyImages:
    - imageReferences:
      - "registry.example.com/inference-service:*"
      - "registry.example.com/training-job:*"
      attestors:
      - count: 1
        entries:
        - keys:
            publicKeys: |-
              -----BEGIN PUBLIC KEY-----
              MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...
              -----END PUBLIC KEY-----
```

**Test the policy**:
```bash
# Should be allowed (signed image)
kubectl run signed-test --image=registry.example.com/inference-service:v1.2.3 \
  --dry-run=server

# Should be rejected (unsigned image)
kubectl run unsigned-test --image=ubuntu:22.04 --dry-run=server
# Error: admission webhook denied: image signature verification failed
```

### 6. Dependency pinning and automated updates

**Pin dependencies exactly** in lock files:
```
# Python: requirements.txt with hashes
torch==2.2.0 \
  --hash=sha256:abc123... \
  --hash=sha256:def456...  # multiple hashes for different platform wheels

# Node: package-lock.json with integrity field (auto-generated by npm)
# Go: go.sum file with module hashes (auto-generated by go mod)
```

**Automated updates with review** (Dependabot / Renovate):
```yaml
# .github/dependabot.yml
version: 2
updates:
- package-ecosystem: "pip"
  directory: "/"
  schedule:
    interval: "weekly"
  groups:
    security-updates:
      applies-to: security-updates
      update-types: ["patch"]
  # Auto-merge patch security updates after CI passes
  # Major/minor updates require human review
```

**The tradeoff**: pinned dependencies prevent surprise breakage but create stale dependencies that accumulate CVEs. Automated update bots with CI enforcement are the right balance.

### 7. Build provenance with SLSA

SLSA (Supply-chain Levels for Software Artifacts) provenance is a signed statement: "this artifact was built from commit X, by pipeline Y, on date Z."

```bash
# GitHub Actions: use SLSA GitHub Generator for SLSA Level 3 provenance
# .github/workflows/release.yml
jobs:
  build:
    steps:
    - uses: slsa-framework/slsa-github-generator/.github/workflows/container_workflow.yml@v1
      with:
        image: registry.example.com/inference-service

# This generates a signed provenance attestation and uploads it to the registry
# Verify provenance:
slsa-verifier verify-image registry.example.com/inference-service:v1.2.3 \
  --source-uri github.com/org/inference-service \
  --builder-id https://github.com/slsa-framework/slsa-github-generator/.github/workflows/container_workflow.yml@refs/tags/v1
```

## Operational Relevance

- **CVE response time is measured in hours, not weeks.** Services with outdated, unscanned images have unknown CVE exposure. An SBOM-based scanning workflow gives a 1-hour answer to "what is affected."
- **Supply chain controls belong in CI, not just staging.** An admission controller that enforces image signing is only valuable if the CI pipeline that produces signed images is reliable. If CI is bypassed (a manual `docker push`), the signing chain is broken.
- **The `latest` tag is an operational hazard.** Not only does it drift (different versions in different environments), but it makes rollback impossible (you cannot identify what version is running). Tag every image with the git commit SHA and a semantic version.

## Debugging / Failure Scenarios

### Scenario: Kyverno blocks a deployment after signing CI step fails

1. Check the pod admission error: `kubectl describe pod <name>` → Event shows `admission webhook denied`.
2. Check if the image is signed: `cosign verify --key cosign.pub <image>`. If this fails, CI did not run the signing step.
3. Identify why signing failed in CI: check the signing step in the CI pipeline logs for the git ref that produced the image.
4. Short-term: if the pod must deploy urgently and the image is known-safe, add a Kyverno exception (PolicyException) for the specific workload with a time-bound audit trail.
5. Root cause: CI pipeline skipped the signing step — usually because the step runs only on protected branches and someone deployed from a feature branch.

## Observability

- **CVE severity distribution by service**: track Critical/High CVEs per service over time. An increasing trend indicates the dependency update process is not working.
- **Image age in production**: how old (in days) is the oldest image version running in each namespace. Old images accumulate CVEs.
- **Admission denial rate**: Kyverno/OPA denials per namespace per day. A non-zero rate indicates unsigned or unverified images are being attempted.
- **SBOM coverage**: fraction of running images that have an attached SBOM attestation. Target: 100% for production namespaces.

## References
- Sigstore documentation (docs.sigstore.dev).
- SLSA framework specification (slsa.dev/spec).
- Syft and Grype documentation (github.com/anchore/syft, github.com/anchore/grype).
- NIST SP 800-218: Secure Software Development Framework.
- Kyverno documentation (kyverno.io/docs).
- CVE-2024-3094 analysis: openwall.com/lists/oss-security/2024/03/29/4.

## Labs
- [stride-threat-model-lab.md](labs/stride-threat-model-lab.md)
- [rbac-scope-lab.md](labs/rbac-scope-lab.md)
