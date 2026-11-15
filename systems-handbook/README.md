---
type: reference
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

# Systems Handbook

## Purpose
A living field manual for systems engineering across three disciplines:

- Site Reliability Engineering
- AI Infrastructure Engineering
- HPC Systems Engineering

The goal is not textbook completeness. The goal is fast, durable operational understanding:

- `foundations.md` establishes the mental model and boundary conditions
- deeper `topic.md` pages explain the mechanism and the operational tradeoffs
- labs and drills force working fluency
- the sibling `systems-gym/` app now consumes these pages directly through checked-in handbook artifacts, an in-app markdown viewer, and optional page-grounded tutor context

## When To Use This
Use this page to understand the repo layout, the document model, and the authoring contract before adding or revising content.

## Reference

### Signal Standard
- Write like a handbook, not a textbook.
- Prefer first-principles explanation over feature lists.
- Connect internals directly to production consequences.
- Keep pages concise enough to reread during active work.
- Use labs to convert understanding into operational muscle memory.

### Reader Navigation
- Use [PATHS.md](PATHS.md) when you want an opinionated reading order instead of browsing section-by-section.
- The repo now has one shared `Core Systems Path` plus three specialization tracks:
  - Site Reliability Engineering
  - AI Infrastructure Engineering
  - HPC Systems Engineering
- The shared core is the baseline for all systems readers. The specialization tracks are intentionally additive and should not repeat the shared core.

### System Stack Model

```text
hardware (CPU, GPU, PCIe, fabric, topology)
  ↓
linux kernel and runtime behavior
  ↓
networking and transport behavior
  ↓
distributed systems primitives
  ↓
service architecture and request control loops
  ↓
compute platforms and schedulers
  ↓
orchestration and control planes
  ↓
ml systems and AI platform behavior
```

Cross-cutting sections such as `cloud-infrastructure`, `data-systems`, `observability`, `release-engineering`, `security`, `sre`, `software-engineering`, `systems-programming`, `debugging`, and `foundational-texts` cut across every layer.

### Repository Structure

#### `hardware/`
CPU, GPU, memory, PCIe, NUMA, power, thermal, firmware, and hardware observability.

#### `linux/`
Kernel and userspace mechanics: processes, memory, filesystems, syscalls, networking, isolation, debugging, and performance tools.

#### `networking/`
Transport, routing, TLS, reliability, observability, and RDMA / HPC fabric behavior.

#### `distributed-systems/`
Consistency, replication, consensus, failures, and distributed transaction semantics.

#### `service-architecture/`
Request-path design primitives: RPC and API contracts, timeout budgets, retries and idempotency, caching, queues, backpressure, overload handling, sharding, discovery, and config rollout mechanics.

#### `compute-platforms/`
Slurm control plane and governance, Slurm command model and launch internals, GPU clusters, workload isolation, cluster observability, collective communication, UCX / NCCL depth, and HPC storage.

#### `orchestration/`
Kubernetes control plane, networking, scheduling, storage, security, reliability, and GPU operator mechanics.

#### `ml-systems/`
Training, inference, model parallelism, checkpointing, batching and KV-cache behavior, inference latency and autoscaling, fleet management, and data pipeline behavior for AI infrastructure.

#### `cloud-infrastructure/`
AWS core concepts, Terraform, Kubernetes fleet operation, hybrid and bare-metal operation, and cost engineering.

#### `data-systems/`
PostgreSQL, Redis, Kafka, object storage, operational storage patterns, batch and stream processing, workflow backfills, lakehouse table formats, and Spark execution behavior.

#### `observability/`
Metrics, logging, tracing, alerting, SLOs, and continuous profiling.

#### `release-engineering/`
CI pipelines, artifact management, deployment strategies, progressive delivery, and GitOps.

#### `security/`
Identity, secrets, network security, supply chain security, and ML-specific security concerns.

#### `sre/`
Incident management, postmortems, on-call design, production readiness, capacity planning, and change management.

#### `software-engineering/`
Python-only software engineering fundamentals for systems work: foundations, core DSA, runtime analysis, dynamic programming, concurrency choices, queue and batching patterns, subprocess supervision, CLI tooling, testing, and failure-aware implementation habits.

#### `systems-programming/`
Performance-oriented systems code patterns, concurrency, memory behavior, tooling, and threading models.

#### `debugging/`
Compact incident playbooks for common failure classes and systematic triage.

#### `foundational-texts/`
Reading guides and curated references for the source material behind the handbook.

### Document Classes
The repo uses three content-page classes:

#### Handbook page
Use for `foundations.md` and all main deep-topic pages.

Required sections:

1. `## Key Questions`
2. `## Mental Model`
3. `## Control Flow / Architecture`
4. `## Internal Mechanics`
5. `## Operational Relevance`
6. `## Debugging / Failure Scenarios`
7. `## Observability`
8. `## References`
9. `## Labs`

#### Playbook page
Use for `debugging/`.

Required sections:

1. `## Scenario`
2. `## Fast Triage`
3. `## Decision Tree`
4. `## High-Signal Commands`
5. `## Likely Root Causes`
6. `## Recovery`
7. `## Escalation`
8. `## Debrief`
9. `## References`

#### Reference page
Use for indexes, compact references, and curated reading guides.

Required sections:

1. `## Purpose`
2. `## When To Use This`
3. `## Reference`
4. `## Where To Go Next`

Labs live under `*/labs/` as companion assets and use `type: lab`. They are not forced into one of the three content-page templates.

### Frontmatter Standard
Every Markdown page in the repo carries YAML frontmatter with this minimum shape:

```yaml
---
type: handbook | playbook | reference | lab
tier: core | advanced | appendix
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m | 30m | 45m
prereqs:
  - path/to/page.md
---
```

Field intent:

- `type`: content class or lab asset type
- `tier`: importance and expected reading order
- `disciplines`: which high-level disciplines the page most directly serves
- `time-to-read`: rough reading budget for triage and planning
- `prereqs`: the minimum pages a reader should know first

### Authoring Rules
- Use relative links such as `networking/rdma-and-hpc-fabric.md`, not absolute filesystem paths.
- Keep relative markdown links valid. SysGym rewrites internal `.md` links into in-app handbook routes, so broken relative links now break both repo navigation and in-app reading.
- Handbook pages are the canonical technical source for lessons, audio, practice grounding, and tutor grounding. If a lesson needs a new hard fact, threshold, command pattern, or failure signature, add it to the handbook first.
- Keep prose mechanism-first and decision-oriented.
- Prefer concrete commands, metrics, and failure signatures over vague advice.
- Do not add scaffold files like section-level `REFACTOR.md` or `LABS.md`.
- Every handbook page must include a `## Labs` section.
- Playbook and reference pages should stay compact; do not pad them into handbook shape.
- If a page does not materially improve diagnosis, design, or operational judgment, it is probably too low-signal.

## Where To Go Next
- Use [PATHS.md](PATHS.md) for the current opinionated reading order.
- Start with the shared core if you want broad systems coverage.
- Move into the SRE, AI infrastructure, or HPC specialization once the core feels routine.
