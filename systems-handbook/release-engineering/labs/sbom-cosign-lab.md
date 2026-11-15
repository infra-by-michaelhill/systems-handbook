---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - release-engineering/artifact-management.md
---

# Lab: SBOM Generation and Container Image Signing with Cosign

**Type**: Hands-on Lab
**Section**: release-engineering/artifact-management.md
**Difficulty**: Intermediate
**Time**: 45–60 min
**Requirements**: Docker, cosign CLI, syft CLI, grype CLI, OCI registry (local with Docker or remote)

## Objective

Generate a Software Bill of Materials (SBOM) for a container image, sign the image with cosign using keyless signing (Sigstore), attach the SBOM as an attestation, and verify the signature and provenance. This gives you the operational mechanics behind SLSA Level 2 supply chain integrity and prepares you to implement it in a real CI pipeline.

## Prerequisites

### Tools

```bash
# Install cosign
curl -LO https://github.com/sigstore/cosign/releases/latest/download/cosign-linux-amd64
chmod +x cosign-linux-amd64
sudo mv cosign-linux-amd64 /usr/local/bin/cosign
cosign version

# Install syft (SBOM generator)
curl -sSfL https://raw.githubusercontent.com/anchore/syft/main/install.sh | sh -s -- -b /usr/local/bin
syft version

# Install grype (vulnerability scanner that consumes SBOMs)
curl -sSfL https://raw.githubusercontent.com/anchore/grype/main/install.sh | sh -s -- -b /usr/local/bin
grype version

# Install crane (OCI image tool)
CRANE_VERSION=$(curl -s https://api.github.com/repos/google/go-containerregistry/releases/latest | grep tag_name | cut -d '"' -f4)
curl -LO https://github.com/google/go-containerregistry/releases/download/${CRANE_VERSION}/go-containerregistry_Linux_x86_64.tar.gz
tar xvzf go-containerregistry_Linux_x86_64.tar.gz crane
sudo mv crane /usr/local/bin/
crane version
```

### Local registry

```bash
# Start a local OCI registry
docker run -d -p 5000:5000 --name registry registry:2
export REGISTRY=localhost:5000
```

### Prior Reading

- [Artifact Management](../artifact-management.md) — OCI image structure, SLSA provenance, tag vs digest

## Setup

```bash
mkdir -p ~/labs/sbom-cosign && cd ~/labs/sbom-cosign
```

## Exercises

### Exercise 1: Build and push a target image

```bash
cat > Dockerfile << 'EOF'
FROM python:3.11-slim

WORKDIR /app

RUN pip install --no-cache-dir \
    flask==3.0.3 \
    requests==2.31.0 \
    cryptography==42.0.5

COPY . .

CMD ["python", "-m", "flask", "run", "--host=0.0.0.0"]
EOF

# Create a minimal app file
cat > app.py << 'EOF'
from flask import Flask
app = Flask(__name__)

@app.route("/")
def hello():
    return "hello"
EOF

# Build and push
docker build -t $REGISTRY/myapp:v1.0.0 .
docker push $REGISTRY/myapp:v1.0.0

# Get the digest — this is what we'll use for signing and verification
IMAGE_DIGEST=$(crane digest $REGISTRY/myapp:v1.0.0)
echo "Image digest: $IMAGE_DIGEST"
export IMAGE_REF="$REGISTRY/myapp@$IMAGE_DIGEST"
echo "Full reference: $IMAGE_REF"
```

Expected output:
```
Image digest: sha256:a1b2c3d4e5f6...
Full reference: localhost:5000/myapp@sha256:a1b2c3d4e5f6...
```

Note: the digest identifies the exact bytes of this image. The tag `v1.0.0` is a mutable pointer; the digest is the immutable identity.

### Exercise 2: Generate an SBOM

An SBOM is a complete inventory of components in the image — OS packages, language packages, and their versions.

```bash
# Generate SBOM in SPDX format (standard, interoperable)
syft $REGISTRY/myapp:v1.0.0 -o spdx-json > sbom-spdx.json

# Inspect the SBOM
python3 - << 'PYEOF'
import json

with open("sbom-spdx.json") as f:
    sbom = json.load(f)

packages = sbom.get("packages", [])
print(f"Total packages: {len(packages)}")
print()
print("Python packages:")
for pkg in packages:
    if pkg.get("sourceInfo", "").startswith("python"):
        print(f"  {pkg['name']} {pkg['versionInfo']}")
print()
print("OS packages (first 10):")
os_pkgs = [p for p in packages if "dpkg" in p.get("sourceInfo", "")]
for pkg in os_pkgs[:10]:
    print(f"  {pkg['name']} {pkg['versionInfo']}")
PYEOF
```

Expected output:
```
Total packages: 87

Python packages:
  flask 3.0.3
  requests 2.31.0
  cryptography 42.0.5
  ... (dependencies)

OS packages (first 10):
  libc6 2.36-9+deb12u4
  libssl3 3.0.11-1~deb12u2
  ...
```

```bash
# Also generate in CycloneDX format (commonly required by enterprise tooling)
syft $REGISTRY/myapp:v1.0.0 -o cyclonedx-json > sbom-cyclonedx.json
echo "SBOM size (SPDX): $(wc -c < sbom-spdx.json) bytes"
echo "SBOM size (CycloneDX): $(wc -c < sbom-cyclonedx.json) bytes"
```

### Exercise 3: Scan the SBOM for vulnerabilities

```bash
# Scan using the SBOM as input (faster than re-analyzing the image)
grype sbom:./sbom-spdx.json --output table 2>/dev/null | head -40
```

Expected output (will vary based on current CVE database):
```
NAME            INSTALLED   FIXED-IN   TYPE    VULNERABILITY    SEVERITY
cryptography    42.0.5                 python  CVE-2024-XXXX   Medium
...
```

```bash
# Count by severity
grype sbom:./sbom-spdx.json --output json 2>/dev/null | python3 - << 'PYEOF'
import json, sys

data = json.load(sys.stdin)
matches = data.get("matches", [])
by_severity = {}
for m in matches:
    sev = m["vulnerability"]["severity"]
    by_severity[sev] = by_severity.get(sev, 0) + 1

print("Vulnerability summary:")
for sev in ["Critical", "High", "Medium", "Low", "Negligible"]:
    count = by_severity.get(sev, 0)
    bar = "█" * min(count, 20)
    print(f"  {sev:12s}: {count:3d}  {bar}")
PYEOF
```

This is the vulnerability scan gate in a CI/CD pipeline: if Critical CVE count > 0 and the CVE has a fix available, block the artifact promotion.

### Exercise 4: Sign the image with cosign

For this lab, use cosign in "key-pair" mode (simpler setup than keyless, which requires a live OIDC identity from GitHub Actions or similar):

```bash
# Generate a signing key pair
cosign generate-key-pair
# Creates cosign.key (private) and cosign.pub (public)
# Enter and confirm a passphrase when prompted (or leave empty for this lab)

# Sign the image by digest
COSIGN_PASSWORD="" cosign sign --key cosign.key \
  --allow-insecure-registry \
  $IMAGE_REF

# What cosign just did:
# 1. Created a signature for the image digest using the private key
# 2. Stored the signature as an OCI artifact in the same registry
#    at <image>:sha256-<digest>.sig
```

Verify the signature:
```bash
cosign verify --key cosign.pub \
  --allow-insecure-registry \
  $IMAGE_REF

# Expected output:
# Verification for localhost:5000/myapp@sha256:... --
# The following checks were performed on each of these signatures:
#   - The cosign claims were validated
#   - The signatures were verified against the specified public key
#
# [{"critical":{"identity":{"docker-reference":"localhost:5000/myapp"},...}]
```

See the signature stored as an OCI artifact:
```bash
# The signature is stored at a tag derived from the image digest
SIG_TAG=$(echo $IMAGE_DIGEST | sed 's/sha256:/sha256-/').sig
crane ls $REGISTRY/myapp 2>/dev/null | grep sha256 | head -5
echo "Signature tag: $SIG_TAG"
crane manifest $REGISTRY/myapp:$SIG_TAG 2>/dev/null | python3 -m json.tool | head -20
```

### Exercise 5: Attach the SBOM as an attestation

An attestation is a signed statement about the image — in this case, "this SBOM describes the contents of this image, and the signature proves it came from our build system."

```bash
# Attach the SBOM as a cosign attestation
COSIGN_PASSWORD="" cosign attest --key cosign.key \
  --allow-insecure-registry \
  --predicate sbom-spdx.json \
  --type spdx \
  $IMAGE_REF

# Verify and retrieve the attestation
cosign verify-attestation --key cosign.pub \
  --allow-insecure-registry \
  --type spdx \
  $IMAGE_REF | python3 - << 'PYEOF'
import sys, json, base64

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        envelope = json.loads(line)
        payload = json.loads(base64.b64decode(envelope["payload"]))
        predicate = payload.get("predicate", {})
        packages = predicate.get("packages", [])
        print(f"Attestation type: {payload.get('predicateType')}")
        print(f"Subject: {payload.get('subject', [{}])[0].get('name')}")
        print(f"SBOM package count: {len(packages)}")
    except Exception as e:
        print(f"Parse error: {e}", file=sys.stderr)
PYEOF
```

### Exercise 6: Simulate a policy check at admission time

In production, a Kubernetes admission webhook (using Kyverno or OPA Gatekeeper) verifies the cosign signature before allowing a pod to start. Simulate this check:

```bash
cat > verify-policy.sh << 'SHELLEOF'
#!/bin/bash
# Simulates what a Kyverno ClusterPolicy would do at pod admission
IMAGE=$1

if [ -z "$IMAGE" ]; then
    echo "Usage: $0 <image-reference>"
    exit 1
fi

echo "=== Admission policy check for: $IMAGE ==="
echo ""

echo "[1/3] Verifying image signature..."
if COSIGN_PASSWORD="" cosign verify --key cosign.pub \
    --allow-insecure-registry "$IMAGE" &>/dev/null; then
    echo "  PASS: Valid signature from trusted key"
else
    echo "  FAIL: No valid signature — pod admission DENIED"
    exit 1
fi

echo ""
echo "[2/3] Verifying SBOM attestation..."
if COSIGN_PASSWORD="" cosign verify-attestation --key cosign.pub \
    --allow-insecure-registry --type spdx "$IMAGE" &>/dev/null; then
    echo "  PASS: SBOM attestation present and signed"
else
    echo "  WARN: No SBOM attestation found"
fi

echo ""
echo "[3/3] Checking image reference is a digest (not a tag)..."
if echo "$IMAGE" | grep -q "@sha256:"; then
    echo "  PASS: Image reference uses digest"
else
    echo "  FAIL: Image reference uses a tag — production policy requires digest"
    exit 1
fi

echo ""
echo "=== ADMISSION GRANTED ==="
SHELLEOF

chmod +x verify-policy.sh

# Test with the signed image (by digest) — should pass
./verify-policy.sh $IMAGE_REF

echo ""
echo "=== Testing with an unsigned image ==="

# Build a new image that was NOT signed
docker build -t $REGISTRY/unsigned-app:v1.0.0 .
docker push $REGISTRY/unsigned-app:v1.0.0

# Get its digest
UNSIGNED_DIGEST=$(crane digest $REGISTRY/unsigned-app:v1.0.0)
./verify-policy.sh "$REGISTRY/unsigned-app@$UNSIGNED_DIGEST" 2>&1 || true
```

Expected output:
```
=== Admission policy check for: localhost:5000/myapp@sha256:... ===

[1/3] Verifying image signature...
  PASS: Valid signature from trusted key

[2/3] Verifying SBOM attestation...
  PASS: SBOM attestation present and signed

[3/3] Checking image reference is a digest (not a tag)...
  PASS: Image reference uses digest

=== ADMISSION GRANTED ===

=== Testing with an unsigned image ===
=== Admission policy check for: localhost:5000/unsigned-app@sha256:... ===

[1/3] Verifying image signature...
  FAIL: No valid signature — pod admission DENIED
```

### Exercise 7: Understand the OCI layout of signatures and attestations

```bash
# List all tags in the registry for myapp — signatures and attestations
# are stored as OCI artifacts alongside the image
crane ls $REGISTRY/myapp 2>/dev/null

echo ""
echo "Format: sha256-<digest_hex>.sig  = signature"
echo "Format: sha256-<digest_hex>.att  = attestation"
echo ""

# Show the manifest for the signature artifact
SIG_TAG=$(echo $IMAGE_DIGEST | sed 's/sha256:/sha256-/').sig
echo "=== Signature manifest ==="
crane manifest $REGISTRY/myapp:$SIG_TAG 2>/dev/null | python3 -m json.tool
```

Expected structure:
```json
{
  "schemaVersion": 2,
  "mediaType": "application/vnd.oci.image.manifest.v1+json",
  "config": {
    "mediaType": "application/vnd.oci.image.config.v1+json",
    "digest": "sha256:..."
  },
  "layers": [
    {
      "mediaType": "application/vnd.dev.cosign.simplesigning.v1+json",
      "digest": "sha256:...",
      "annotations": {
        "dev.cosignproject.cosign/signature": "<base64-encoded-signature>"
      }
    }
  ]
}
```

The signature is stored co-located with the image in the same registry. There is no separate signature server — the registry is the single source of truth for both the image and its provenance.

## Validation

```bash
python3 - << 'EOF'
import subprocess, sys, os

IMAGE_REF = os.environ.get("IMAGE_REF", "")
if not IMAGE_REF:
    print("FAIL: IMAGE_REF not set — run the setup steps first")
    sys.exit(1)

print(f"Validating: {IMAGE_REF}")
print()

# Check 1: signature verification
result = subprocess.run(
    ["cosign", "verify", "--key", "cosign.pub",
     "--allow-insecure-registry", IMAGE_REF],
    capture_output=True, text=True
)
if result.returncode == 0:
    print("PASS: Image signature valid")
else:
    print(f"FAIL: Signature verification failed: {result.stderr[:200]}")

# Check 2: SBOM attestation verification
result = subprocess.run(
    ["cosign", "verify-attestation", "--key", "cosign.pub",
     "--allow-insecure-registry", "--type", "spdx", IMAGE_REF],
    capture_output=True, text=True
)
if result.returncode == 0:
    print("PASS: SBOM attestation present and valid")
else:
    print(f"FAIL: SBOM attestation verification failed: {result.stderr[:200]}")

# Check 3: SBOM file exists and has packages
import json
try:
    with open("sbom-spdx.json") as f:
        sbom = json.load(f)
    pkg_count = len(sbom.get("packages", []))
    if pkg_count > 10:
        print(f"PASS: SBOM contains {pkg_count} packages")
    else:
        print(f"WARN: SBOM only has {pkg_count} packages (expected more)")
except Exception as e:
    print(f"FAIL: Could not read sbom-spdx.json: {e}")

# Check 4: image reference uses digest
if "@sha256:" in IMAGE_REF:
    print("PASS: Image reference uses digest (not tag)")
else:
    print("FAIL: IMAGE_REF does not contain a digest")
EOF
```

Pass criteria:
- Image signature valid (cosign verify returns 0)
- SBOM attestation present and valid
- SBOM contains > 10 packages
- IMAGE_REF uses `@sha256:` digest format

## Teardown

```bash
COSIGN_PASSWORD="" cosign clean \
  --allow-insecure-registry \
  $REGISTRY/myapp:v1.0.0 2>/dev/null || true

docker stop registry && docker rm registry
cd ~
rm -rf ~/labs/sbom-cosign
```

## Discussion

**What you should have observed**:

1. **The SBOM is a complete dependency inventory.** syft enumerated every OS package and Python dependency in the image. In production, this inventory is the input to vulnerability scanning, license compliance checking, and incident response (when CVE-XXXX drops, you can query "which of our images contain this package?" against the SBOM store rather than re-scanning every image).

2. **Signatures are stored as OCI artifacts co-located with the image.** There is no separate signature server. The registry stores signatures under a deterministic tag (`sha256-<digest>.sig`). This means signature verification only requires registry access — and deleting the image can be designed to cascade to deleting its signatures.

3. **The attestation links the SBOM to the image digest.** The attestation is signed, so a consumer can verify: (a) this SBOM describes this specific image digest, and (b) the signing key that produced the attestation is trusted. Without the attestation, an SBOM is just a document — there's no proof it corresponds to the image you're running.

4. **Keyless signing (not demonstrated here) is the production pattern.** In a real CI pipeline (GitHub Actions), cosign uses the workflow's OIDC identity to sign via Sigstore's Fulcio CA, and the signature is recorded in the Rekor transparency log. This eliminates the need to manage signing keys — the signing identity is the CI system itself. The verification command becomes: `cosign verify --certificate-identity-regexp=".*" --certificate-oidc-issuer=https://token.actions.githubusercontent.com <image>`.

**Production checklist**:
- [ ] CI builds: `syft image -o spdx-json > sbom.json`
- [ ] CI builds: `grype sbom:sbom.json --fail-on critical` (blocks on critical CVEs with fixes)
- [ ] CI builds: `cosign attest --type spdx --predicate sbom.json <image-digest>` (sign the SBOM)
- [ ] CI builds: `cosign sign <image-digest>` (sign the image)
- [ ] Admission webhook: Kyverno `ClusterPolicy` that `cosign verify`s every pod image on admission
- [ ] Registry: `prune: true` policy retains signatures and attestations when images are pruned
