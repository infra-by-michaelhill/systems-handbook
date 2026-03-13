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

# Artifact Management

## Key Questions
Questions this page equips you to answer:

1. A deployment is pinned to a tag that gets overwritten with a new image. Pods restart and the new version has a bug. What was the failure and what is the prevention?
2. Image garbage collection deletes a base layer referenced by a production image. What happens at the next pod restart and how do you prevent this?
3. Walk through SLSA Level 2 provenance for a container image. What must be true about the CI system, the build, and the attestation?
4. A GPU cluster pulls a 50 GB model container on every pod start. Startup time is 15 minutes. What are the architectural approaches to reduce this?

## Mental Model

An artifact is the immutable output of a build — a container image, a binary, or a model checkpoint identified by a content-addressable digest. The artifact registry is the distribution layer between CI (which produces artifacts) and deployment systems (which consume them). Registry reliability, GC policy, and provenance attestation are production reliability concerns, not just CI concerns.

Key principle: **tags are mutable; digests are immutable**. A tag (`v2.1`, `latest`) is a pointer that can be updated to point to a new digest at any time. A digest (`sha256:abc123...`) identifies exactly one immutable layer of bytes. Production deployments must reference digests.

## Control Flow / Architecture

### OCI image structure

An OCI image consists of three components:
1. **Manifest** (`application/vnd.oci.image.manifest.v1+json`): JSON document listing the config blob and layer blobs by digest.
2. **Config** (`application/vnd.oci.image.config.v1+json`): JSON document with environment, entrypoint, exposed ports, and layer diff IDs.
3. **Layers** (`application/vnd.oci.image.layer.v1.tar+gzip`): compressed tar archives of filesystem changes. Each layer is content-addressed by its SHA256 digest.

**Content addressability**: every blob (config, layer) is stored by its SHA256 digest. The manifest's digest is derived from the JSON content. Pulling an image by digest guarantees you get exactly the bytes that produced that digest.

**Tag → manifest → layers** lookup:
```
registry/myimage:v2  →  manifest sha256:aaa...  →  config sha256:bbb...
                                                  →  layer  sha256:ccc...
                                                  →  layer  sha256:ddd...
```

When a tag is overwritten (`docker push registry/myimage:v2` again), the tag now points to a new manifest digest. Any workload that pulled the old manifest and cached the layers locally will not notice — until a pod restart triggers a new pull.

## Internal Mechanics

### 1. Tag mutability hazard

**The failure mode**: `deployment.yaml` has `image: registry/myimage:v2`. At deploy time, `v2` points to digest `sha256:abc`. Six months later, a new build overwrites `v2` with digest `sha256:xyz` (a breaking change). A pod OOMKilled and restarts. Kubernetes pulls `registry/myimage:v2` and gets `sha256:xyz`. The pod now runs a different version than the rest of the fleet — mixed-version fleet, potentially inconsistent behavior.

**Prevention**: pin by digest in all deployment manifests:
```yaml
image: registry/myimage@sha256:abc123def456...
```

Or use image digest pinning tools (`kyverno` admission policy, `digester` webhook) that automatically rewrite tag references to digests at admission time.

**Image pull policy**: `imagePullPolicy: IfNotPresent` means Kubernetes will not re-pull an image if a local copy exists. This prevents the tag-overwrite hazard in steady state but means rollout to new nodes still pulls the (potentially different) tag. Use digest pinning as the primary defense.

### 2. Artifact promotion

Build once, promote many: the same image digest moves through environments.

```
CI builds → dev-registry/myimage@sha256:abc
            ↓  staging gate (tests pass)
            staging-registry/myimage@sha256:abc   (same digest, different registry path)
            ↓  production gate (soak period, sign-off)
            prod-registry/myimage@sha256:abc
```

Promotion is implemented as a registry-to-registry copy (no re-build). Tools: `crane copy`, `skopeo copy`, `oras copy`. The digest remains identical; only the registry location changes.

**Why separate registries**: access control (production registry accepts pushes only from the promotion pipeline, not from developer machines), network topology (production registry co-located with production cluster for pull performance), audit trail (production registry logs show exactly what was deployed when).

### 3. Garbage collection and retention

Registry GC removes unreferenced blobs to reclaim storage. **GC can delete artifacts that are still in use** if retention policies are misconfigured.

**What GC deletes**:
- Blobs (layers, configs) not referenced by any manifest.
- Manifests not referenced by any tag — unless the manifest is referenced by a running workload.

**The hazard**: GC removes a base layer (`FROM python:3.11-slim` layer) that is referenced by a production image's manifest. The manifest itself is retained (it's tagged), but the layer is gone. The next `docker pull` or pod restart fails with `layer not found` or `blob unknown`.

**Correct retention policy**:
- Retain at minimum the last N deployed versions per image (N ≥ 5).
- Retain any manifest referenced by a running workload — requires querying cluster state or using a registry-side "in-use" signal.
- Retain all manifests newer than the last N days (safety buffer for rollback).
- Hard-delete only after confirming no running workload references the manifest.

Tools that implement this safely: Harbor (with tag retention policies), AWS ECR (lifecycle policies with `countType: imageCountMoreThan`), Google Artifact Registry (cleanup policies with keep-most-recent rules).

### 4. SLSA provenance

SLSA (Supply chain Levels for Software Artifacts) defines a graduated framework for supply chain integrity.

**SLSA Level 1** — provenance exists:
- The build produces a provenance document stating: what was built, from what source, using what build system.
- Provenance is not verified; it could be fabricated.

**SLSA Level 2** — provenance is signed:
- The provenance document is signed by the build system.
- A consumer can verify the provenance was produced by a trusted builder.
- Requirements: hosted build system (not developer laptop), version-controlled build config, signed provenance attestation.

**SLSA Level 3** — build system is hardened:
- The build runs in an isolated, ephemeral environment.
- The build system itself is trusted and auditable.
- No human can modify the build environment during execution.
- Requirements: ephemeral build environments, two-party review for build config changes.

**SLSA Level 2 walk-through for a container image**:

1. Developer merges PR to `main`.
2. GitHub Actions workflow triggers (hosted runner — not developer machine).
3. Build step: `docker build -t myimage:$SHA .` → produces image digest `sha256:abc`.
4. Provenance generation: `slsa-github-generator` creates a signed SLSA provenance attestation:
   ```json
   {
     "subject": [{"name": "myimage", "digest": {"sha256": "abc..."}}],
     "buildType": "https://github.com/slsa-framework/slsa-github-generator/...",
     "builder": {"id": "https://github.com/slsa-framework/slsa-github-generator/..."},
     "invocation": {
       "configSource": {"uri": "git+https://github.com/myorg/myrepo", "digest": {"sha1": "def..."}}
     }
   }
   ```
5. Attestation is signed using the OIDC identity of the GitHub Actions run and stored in Sigstore Rekor transparency log.
6. Consumer verifies: `cosign verify-attestation --type slsaprovenance myimage@sha256:abc` — confirms the attestation is signed by a GitHub Actions runner from the expected repository.

### 5. Multi-architecture images

An OCI image index (fat manifest) contains multiple per-architecture manifests under one tag/digest:

```json
{
  "mediaType": "application/vnd.oci.image.index.v1+json",
  "manifests": [
    {"platform": {"os": "linux", "architecture": "amd64"}, "digest": "sha256:aaa"},
    {"platform": {"os": "linux", "architecture": "arm64"}, "digest": "sha256:bbb"}
  ]
}
```

Pulling by tag or index digest resolves to the correct per-architecture manifest automatically.

**Building multi-arch images**: `docker buildx build --platform linux/amd64,linux/arm64 --push -t myimage:v2 .`

**QEMU emulation**: building `arm64` on an `amd64` runner uses QEMU CPU emulation — functionally correct but 5–20× slower than native. For large images, use native ARM runners (`self-hosted` runners on Graviton/M-series) for the ARM build layer.

### 6. Large artifact pull optimization

**Problem**: a 50 GB model container takes 15 minutes to pull on pod start. This affects:
- Cold start latency for autoscaling
- Node drain and reschedule time
- Rolling deployment speed

**Solutions in order of implementation effort**:

1. **Lazy pull / image streaming** (lowest effort): OCI image streaming loads only the layers needed to start the process, fetching the rest on demand. Supported by: containerd with `overlayfs` and Seekable OCI (SOCI); Kubernetes `imagePullPolicy: Always` with streaming registry. Reduces startup to < 1 minute for most container sizes.

2. **Pre-pull via DaemonSet**: run a DaemonSet that pre-pulls large images to all nodes. Pods start immediately once scheduled to a pre-cached node.

3. **Separate model weights from the image**: store model weights in object storage (S3, GCS). The container image contains only the inference server binary (~1 GB). Weights are mounted at runtime via a volume or downloaded on first inference request. This is the standard pattern for large model serving.

4. **Node-local cache**: use a P2P layer distribution system (Dragonfly, Kraken) that allows nodes to serve image layers to each other rather than all pulling from the central registry. Reduces registry egress and speeds up cluster-wide pulls.

5. **Snapshot-based node images**: bake the model container into a custom AMI or GCE image. Nodes boot with the model already cached. Fastest startup; slowest to update when model weights change.

## Operational Relevance

- **All production deployments reference image digests**, not tags. Enforce with an admission webhook (Kyverno policy: `deny` any pod spec with `image` containing a tag but not a digest for `prod` namespace).
- **GC runs must be preceded by a cluster query**: before running registry GC, query all clusters for currently-referenced image digests. Pass the in-use digest list as a GC exclusion list.
- **Sign every artifact before promoting to staging**: signing is cheap; retrofitting signing after a supply chain incident is expensive and high-urgency.
- **Artifact size budgets**: set size limits in CI. An image that grows from 2 GB to 8 GB unnoticed will cause cluster-wide pull latency regressions on the next deployment.

## Debugging / Failure Scenarios

### Scenario: Pod restart fails with "manifest unknown" or "layer not found"

1. Check if the image digest referenced by the pod spec still exists: `crane manifest <image>@<digest>`.
2. If the manifest exists but a layer is missing: GC deleted a layer without checking for manifest references. Restore from backup registry or rebuild the image.
3. Check GC audit log for the retention policy that triggered the deletion.
4. Immediate mitigation: rebuild and push the image with a new digest; update the deployment.

### Scenario: Mixed-version fleet after tag overwrite

1. Identify which pods are running which digest: `kubectl get pods -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.status.containerStatuses[0].imageID}{"\n"}{end}'`.
2. Pods running different digests are using different code versions. Check if this explains observed inconsistent behavior.
3. Force a rollout to ensure all pods converge: `kubectl rollout restart deployment/my-app`.
4. Fix the root cause: pin the deployment to a digest.

## Observability

- **Artifact size trend per image**: alert if image size grows > 20% between releases.
- **Pull duration per image per node**: p99 pull time; alert if > 5 minutes (potential pull bottleneck).
- **GC deletion audit log**: every artifact deleted by GC should be logged; cross-reference with running workloads.
- **Registry availability**: alert on registry HTTP 5xx rate > 1% (impacts all deployments cluster-wide).
- **Unsigned artifact promotions**: alert if any artifact is promoted without a valid cosign signature.

## References
- OCI image specification (opencontainers.org/specs).
- SLSA framework (slsa.dev).
- Sigstore/cosign documentation (docs.sigstore.dev).
- Crane tool documentation (github.com/google/go-containerregistry).
- SOCI (Seekable OCI) specification (github.com/awslabs/soci-snapshotter).

## Labs
- [sbom-cosign-lab.md](labs/sbom-cosign-lab.md)
- [argo-canary-lab.md](labs/argo-canary-lab.md)
