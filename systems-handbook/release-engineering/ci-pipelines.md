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

# CI Pipelines

## Key Questions
Questions this page equips you to answer:

1. A Docker build is slow even with layer caching. How do you diagnose which layers are cache misses and why?
2. A CI job fails intermittently with no code change. Walk through the diagnosis for a flaky test vs a flaky runner vs a flaky external dependency.
3. Why is `GITHUB_TOKEN` not suitable for cross-repository operations? What is the correct pattern?
4. A pipeline uses static AWS credentials in environment variables. What is the risk and what is the OIDC-based alternative?

## Mental Model

A CI pipeline is a reproducibility machine: given the same source code, it must produce the same build artifact and the same test results. When it doesn't — when tests pass on one run and fail on another without code changes — the pipeline has become unreliable, and the signal it provides becomes noise.

Key principle: **hermetic builds eliminate environment-dependent failures**. A hermetic build produces bit-identical output from identical inputs regardless of where or when it runs. Docker layer caching is a pragmatic approximation; Bazel's hermetic model is the stricter version. Every non-hermetic build is a potential source of "works on my machine" or "passed yesterday but fails today" incidents.

## Control Flow / Architecture

### Pipeline DAG

Modern CI systems (GitHub Actions, Buildkite, CircleCI) model pipelines as directed acyclic graphs (DAGs) where stages can run in parallel:

```
commit
  ├── lint
  ├── unit-tests (sharded: 4 runners)
  └── build-image
        ├── integration-tests
        │     └── e2e-tests
        └── vulnerability-scan
              └── push-artifact
```

Critical path = the longest path through the DAG. Parallelizing independent stages reduces wall-clock time; the critical path sets the floor.

### GitHub Actions architecture

- **Runners**: GitHub-hosted (Ubuntu/Windows/macOS VMs, ephemeral) or self-hosted (persistent or ephemeral, your infrastructure).
- **Workflow triggers**: `push`, `pull_request`, `schedule`, `workflow_dispatch`, `workflow_call`.
- **Job isolation**: each job runs on a fresh runner VM (GitHub-hosted); no state persists between jobs unless explicitly passed via artifacts or cache.
- **`GITHUB_TOKEN`**: automatically provisioned per-workflow run; scoped to the repository it runs in; expires when the workflow ends.

## Internal Mechanics

### 1. Hermetic builds

A build is hermetic if:
1. All inputs are explicitly declared (source, dependencies, build tools)
2. No inputs come from the environment (no undeclared env vars, no network access during build)
3. The same inputs always produce the same output

**Docker layer caching is not hermetic** but is pragmatically useful. Layers are cached by the hash of the instructions that produced them. Network access during build (e.g., `pip install`) makes builds non-hermetic — `pip install requests` may install different versions on different days.

**Mitigations**:
- Pin all dependencies to exact versions (`requirements.txt` with hashes; `package-lock.json`).
- Use `--no-cache` periodically to detect version drift.
- Use multi-stage builds to separate dependency installation (slow, cached) from source copy (fast, invalidates on every change).

**Bazel hermetic model**: Bazel hashes all inputs, including toolchain, and uses a content-addressable cache. If the input hash matches a cached output, the output is reused without re-executing. True hermeticity; higher setup cost than Docker.

### 2. Docker layer caching — why instruction order matters

Docker caches each layer. A cache miss on layer N invalidates all subsequent layers. The rule: **put instructions that change infrequently at the top; put instructions that change frequently at the bottom**.

```dockerfile
# BAD: copying source code before installing dependencies
FROM python:3.11-slim
COPY . /app          ← changes on every commit → invalidates pip install cache
RUN pip install -r /app/requirements.txt

# GOOD: install dependencies first, then copy source
FROM python:3.11-slim
COPY requirements.txt /app/
RUN pip install -r /app/requirements.txt   ← only re-runs when requirements.txt changes
COPY . /app                                ← changes on every commit; only affects this layer
```

**Diagnosing slow builds**: add `DOCKER_BUILDKIT=1` and `--progress=plain` to see which layers are cache hits vs misses:

```bash
DOCKER_BUILDKIT=1 docker build --progress=plain -t myimage . 2>&1 | grep -E "CACHED|RUN|COPY"
```

Lines starting with `CACHED` are cache hits; the rest are re-executing. The first non-`CACHED` line identifies the invalidation point.

### 3. Test parallelism and isolation

**Test sharding**: split the test suite across N runners, each executing 1/N of the tests. GitHub Actions matrix strategy:

```yaml
jobs:
  test:
    strategy:
      matrix:
        shard: [1, 2, 3, 4]
    steps:
      - run: pytest --shard-id=${{ matrix.shard }} --num-shards=4
```

**Test isolation requirements**: each test must be fully independent. Tests that share state (database rows, global variables, file system paths) produce ordering-dependent failures — tests pass in isolation but fail when run in a different order. Signs of isolation failure:
- Tests pass locally but fail in CI (different ordering in CI)
- Tests pass when run alone but fail in the full suite
- Flaky tests that pass on retry

**Test order randomization**: `pytest-randomly` randomizes test order on each run. Tests that depend on ordering will surface as intermittent failures immediately rather than after months of drift.

### 4. Flaky tests

A flaky test produces inconsistent results on the same code without any code changes. Flakiness sources:

| Source | Example | Fix |
|---|---|---|
| Timing dependency | `time.sleep(1)` before assertion | Use explicit wait with timeout |
| Shared state | Tests share a database table | Isolate: use transactions, roll back after each test |
| Race condition | Two threads write same file | Add locking or use unique tmp paths per test |
| External dependency | Test calls real API | Mock the external call; use `responses` or `httpretty` |
| Flaky runner | OOM on shared runner | Move to dedicated runner; reduce parallelism |
| Non-deterministic ordering | Test relies on dict iteration order | Explicit sort or use sets for unordered comparisons |

**Quarantine process**:
1. Detect: track failure rate per test across runs. A test failing > 2% of runs on unchanged code is flaky.
2. Quarantine: move to a separate `flaky` test suite that runs but does not block CI. This prevents false negatives (blocking good code) while preserving visibility.
3. Investigate and fix within one sprint. Flaky tests that are quarantined indefinitely mask real bugs.

**Retry on failure hides flakiness**: `retry: 2` in CI makes the pipeline green at the cost of obscuring the flakiness rate and inflating CI time. Use it only as a temporary mitigation while fixing the root cause.

### 5. Secret handling

**Static credentials in environment variables** are dangerous:
- They appear in CI logs if accidentally printed.
- They are visible to any code running in the workflow (including dependency code).
- Rotation requires updating every CI configuration that references them.
- Breach of one service exposes all services that share the credential.

**OIDC-based credential issuance** (preferred pattern): the CI runner authenticates to a cloud provider using a short-lived OIDC token issued by the CI system; the cloud provider issues a short-lived access credential:

```yaml
# GitHub Actions: assume AWS role via OIDC — no static credentials
jobs:
  deploy:
    permissions:
      id-token: write   # required for OIDC token issuance
      contents: read
    steps:
      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789:role/github-ci-role
          aws-region: us-east-1
      # AWS credentials are now available as short-lived env vars
      # They expire when the job ends; no static secret stored anywhere
```

The AWS role's trust policy restricts which GitHub repository and branch can assume it:
```json
{
  "Condition": {
    "StringEquals": {
      "token.actions.githubusercontent.com:sub": "repo:myorg/myrepo:ref:refs/heads/main"
    }
  }
}
```

**`GITHUB_TOKEN` scope limitations**:
- Scoped to the current repository only.
- Cannot push to another repository, trigger workflows in another repository, or pull private packages from another repository.
- For cross-repository operations: use a GitHub App token (fine-grained, auditable, rotatable) or a PAT stored as a repository secret (less preferred — tied to a user account).

### 6. Pipeline observability

Healthy target bands:

- PR validation should usually finish in under `~10 minutes`; once routine checks drift much beyond that, engineers stop waiting for clean feedback.
- Full build + test pipelines should usually stay under `~30 minutes`; beyond that, failures are discovered too late to preserve small, low-risk batches.
- Cache hit rates above `~80%` often reduce build time by `3-5x` compared with cold builds.
- Parallel test jobs are limited by the slowest shard, so one pathological shard can dominate wall-clock time even when total parallelism looks high.

Track these metrics to detect CI health degradation:

| Metric | Alert threshold | What it indicates |
|---|---|---|
| P95 pipeline duration | > 2× 30-day baseline | Cache miss storm, slow runner, dependency change |
| Flaky test rate per suite | > 5% | Test isolation issue or environmental flakiness |
| Cache hit rate (Docker, npm, pip) | < 60% | Cache key misconfiguration or cache eviction |
| Job queue time | > 5 min | Runner capacity undersized for demand |
| Artifact upload/download time | > 2× baseline | Registry or storage performance degradation |

## Operational Relevance

- **Self-hosted runners for GPU CI**: GitHub-hosted runners have no GPU. Testing CUDA code or ML model training in CI requires self-hosted runners with GPU access. Use spot instances for cost; use autoscaling runner groups (GitHub Actions Runner Controller) to handle demand spikes.
- **Fail fast, fail loudly**: structure the DAG so cheap checks (lint, unit tests) run before expensive checks (integration tests, E2E). A lint failure should abort the pipeline without waiting 20 minutes for integration tests.
- **Artifact size discipline**: large artifacts (model weights, large datasets) do not belong in CI artifact storage. Store them in object storage (S3) and reference them by digest in CI.
- **Keep CI config in the repository**: `Makefile` targets or `scripts/` that mirror what CI runs allow local reproducibility. If a step can only be run in CI, debugging it requires committing and waiting — a major productivity loss.

## Debugging / Failure Scenarios

### Scenario: Docker build slow, layer caching enabled

1. Run with `--progress=plain` and find the first non-`CACHED` layer.
2. If it's a `COPY . /app` layer: any file change invalidates it. Check what changed: `git diff --name-only HEAD~1`.
3. If it's a `RUN pip install` layer: `requirements.txt` changed, or the base image tag was updated and the digest changed. Pin the base image by digest.
4. If remote cache is configured but not hitting: check cache registry authentication and that the cache key strategy matches (branch name in cache key means PRs never hit the main branch cache).

### Scenario: CI job fails intermittently

1. Check failure frequency: is it > 5% on unchanged code? If yes, flaky; if no, investigate recent code changes.
2. Check the failure message: timeout → external dependency or resource contention. Assertion error → test ordering or shared state. OOM → runner too small for test parallelism level.
3. Reproduce locally: run the test suite 10 times with `pytest --count=10 -x` (requires `pytest-repeat`). If it reproduces, it's a real flakiness issue, not runner-specific.
4. Check if other jobs on the same runner are running simultaneously: shared runner resource contention causes sporadic timeouts and OOM kills.

## Observability

- **Per-test failure rate**: track using CI analytics (GitHub Actions: `actions/upload-artifact` with JUnit XML; parse in aggregation pipeline).
- **Pipeline duration trend**: alert on > 2× weekly moving average.
- **Secret scanner**: run `trufflesecurity/trufflehog` or `gitleaks` as a CI step to catch accidental credential commits.
- **Dependency version drift**: weekly automated PR to update pinned dependencies (Dependabot, Renovate); failure to merge these builds up a backlog of vulnerable dependencies.

## References
- GitHub Actions documentation (docs.github.com/en/actions).
- Google Bazel documentation (bazel.build).
- Humble, Farley. "Continuous Delivery". Chapter 3: Build and Deployment Scripting.
- Earthly documentation (earthly.dev) — hermetic builds on top of Docker.

## Labs
- [sbom-cosign-lab.md](labs/sbom-cosign-lab.md)
- [argo-canary-lab.md](labs/argo-canary-lab.md)
