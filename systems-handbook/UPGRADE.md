---
type: reference
tier: appendix
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 20m
prereqs:
  - README.md
  - PATHS.md
---

# Systems Handbook Upgrade Plan

## Purpose
Capture the next high-signal repo additions without letting the handbook sprawl into a textbook.

## When To Use This
Use this file when planning the next content pass, especially for gaps in data systems, AI/ML infrastructure, tool and protocol depth, and Slurm coverage.

## Reference

## Design Guardrails

- Keep the repo operational and mechanistic.
- Prefer page sets that improve debugging, design judgment, and production fluency.
- Do not expand into generic data engineering, generic ML theory, or vendor-product catalog material.
- Add the smallest number of pages that closes meaningful gaps.

## Current Gap Assessment

### Data Systems
Current `data-systems/` is strong on storage engines and streaming primitives:

- PostgreSQL
- Redis
- Kafka
- object storage
- coordination and metadata
- operational patterns

What is still missing is the systems view of data movement and table layout:

- ETL and backfill mechanics
- Spark-style execution and shuffle failure modes
- data lakes, lakehouse table formats, and metadata scaling
- workflow orchestration as a control-plane problem

This is not already covered elsewhere in a general form. [ml-systems/data-pipelines.md](ml-systems/data-pipelines.md) is ML-pipeline oriented, not a substitute for batch/stream processing and lakehouse internals.

### AI / ML Infrastructure
Current `ml-systems/` already covers:

- training at scale
- inference serving
- inference control plane
- checkpointing
- model parallelism
- data pipelines
- training failure modes
- fleet management and capacity

The biggest remaining gaps are around performance-critical serving behavior and operational scaling mechanics:

- inference latency decomposition and tail behavior
- continuous batching, prefill/decode separation, and KV-cache pressure
- multi-tenant serving, admission control, and noisy-neighbor behavior
- model loading, warmup, and rollout mechanics
- autoscaling and capacity control loops for inference fleets
- training performance engineering beyond "distributed training exists"
- data loading and input-pipeline bottlenecks as first-class training failure modes

### Tool / Protocol Depth
Several important surfaces are present but would benefit from tighter protocol-specific treatment:

- NUMA is already covered
- RDMA / HPC fabric is already covered at a systems level
- collective communication is covered
- GPU clusters and GPU node bring-up are covered

The main remaining gaps are the sharp interfaces that repeatedly matter in GPU and HPC operations:

- CUDA runtime and execution model
- CUDA memory movement, streams, and synchronization
- NCCL topology, transport selection, and failure signatures
- InfiniBand and RoCE operational depth beyond the current survey level
- UCX / GPUDirect / userspace comms glue where that materially affects debugging

These should be treated as mechanism and failure-surface pages, not as developer tutorials.

### Slurm
Current [compute-platforms/slurm.md](compute-platforms/slurm.md) is strong for a single page:

- controller and daemon roles
- scheduling loop
- fairshare and multifactor priority
- backfill
- partitions, QOS, reservations
- step launch and failure scenarios

What is still missing if Slurm is meant to be one of the more holistic sections:

- deeper control-plane and HA internals
- accounting, associations, fairshare, and governance as a first-class subsystem
- job launch/runtime internals across `sbatch`, `srun`, PMI/PMIx, prolog/epilog, and cgroups
- federation / multi-cluster considerations if relevant
- more explicit policy design and cluster-governance guidance

That depth should probably not live in one page alone.

## Recommended Additions

### 1. Expand Data Systems Carefully

Add a small high-signal layer to `data-systems/`:

- `data-systems/batch-and-stream-processing.md`
- `data-systems/workflow-orchestration-and-backfills.md`
- `data-systems/data-lakes-and-table-formats.md`
- `data-systems/spark-and-cluster-execution.md`

Focus each page on systems behavior:

- partitioning, skew, shuffle, and spill
- exactly-once claims versus operational reality
- replay, backfill, idempotence, and checkpoint boundaries
- Parquet, Iceberg, Delta Lake, and metadata scaling
- small-file problems, compaction, and layout evolution
- scheduler and storage interactions under large data movement

Do not expand into:

- BI or analytics tooling
- warehouse product comparisons
- dbt-style transformation workflow
- broad SQL modeling

### 2. Add the Missing AI / ML Infra Pages

Add the minimum set of pages that closes the current performance and fleet-operations gap:

- `ml-systems/inference-latency-and-tail-control.md`
- `ml-systems/continuous-batching-and-kv-cache.md`
- `ml-systems/model-loading-warmup-and-rollouts.md`
- `ml-systems/inference-autoscaling-and-admission-control.md`
- `ml-systems/training-performance-engineering.md`
- `ml-systems/data-loading-and-input-pipeline-bottlenecks.md`

What those pages should cover:

- prefill versus decode
- queueing, batching, and tail-latency tradeoffs
- KV-cache residency, fragmentation, eviction, and utilization
- cold start behavior, model load time, and memory admission
- warm pools, lazy loading, and rollout safety
- autoscaling signals that actually correlate with user-visible performance
- training throughput, MFU, pipeline bubbles, and data-loader stalls
- host-to-device feed limits and storage-to-GPU path bottlenecks

### 3. Add Targeted Tool / Protocol Pages

Add a focused protocol/tool layer across the existing sections:

- `hardware/cuda-execution-and-memory-model.md`
- `compute-platforms/nccl-topology-and-failure-modes.md`
- `networking/infiniband-and-roce-operations.md`
- `compute-platforms/ucx-gpudirect-and-userspace-comms.md`

Optional if the repo should go one level deeper:

- `hardware/cuda-streams-events-and-overlap.md`
- `networking/rdma-congestion-and-qos.md`

Scope guidance:

- explain the operational surface, not application programming technique
- emphasize transport selection, topology sensitivity, and debugging signatures
- include the environment variables, counters, and failure modes that matter in practice

### 4. Deepen Slurm Into a Holistic Subsection

Keep [compute-platforms/slurm.md](compute-platforms/slurm.md) as the overview page, but add dedicated follow-on pages:

- `compute-platforms/slurm-control-plane-and-ha.md`
- `compute-platforms/slurm-accounting-fairshare-and-governance.md`
- `compute-platforms/slurm-job-launch-and-runtime.md`

Optional fourth page if you want very strong coverage:

- `compute-platforms/slurm-partitions-qos-and-preemption.md`

Topics that should be covered explicitly across those pages:

- `slurmctld`, backup controller, `slurmdbd`, state stores, failover, and recovery
- accounts, associations, fairshare trees, limits, QOS, reservations, and governance boundaries
- `sbatch`, `salloc`, `srun`, PMI/PMIx, step daemons, cgroups, prolog/epilog, and launch failures
- preemption design, requeue, checkpoint/restart, and scheduling policy tradeoffs
- what cluster operators actually tune versus what users can influence

## Implementation Prompts

## Prompt 1: Expand data systems without becoming a data-engineering textbook

```text
Expand `data-systems/` to cover the missing operational layer around ETL, Spark-style execution, and lakehouse storage without turning the repo into a general data-engineering curriculum.

Add:
- `data-systems/batch-and-stream-processing.md`
- `data-systems/workflow-orchestration-and-backfills.md`
- `data-systems/data-lakes-and-table-formats.md`
- `data-systems/spark-and-cluster-execution.md`

Keep the writing mechanism-first and operational. Focus on:
- replay, checkpoints, idempotence, and backfills
- partitioning, skew, shuffle, spill, and task retries
- Parquet layout, Iceberg / Delta Lake style metadata and table evolution
- small-file pathologies, compaction, and metadata bottlenecks
- workflow schedulers as control planes, not DAG syntax tutorials

Do not expand into BI, analytics engineering, or vendor-comparison material.

Add at least:
- one hands-on lab around layout or partitioning behavior
- one incident drill around shuffle failure, skew, or a broken backfill
```

## Prompt 2: Add the highest-signal missing AI / ML infrastructure topics

```text
Expand `ml-systems/` with the highest-signal missing operational topics around inference and training performance, but keep the section concise and handbook-oriented.

Add:
- `ml-systems/inference-latency-and-tail-control.md`
- `ml-systems/continuous-batching-and-kv-cache.md`
- `ml-systems/model-loading-warmup-and-rollouts.md`
- `ml-systems/inference-autoscaling-and-admission-control.md`
- `ml-systems/training-performance-engineering.md`
- `ml-systems/data-loading-and-input-pipeline-bottlenecks.md`

Keep the focus on:
- prefill vs decode and latency decomposition
- queueing, batching, and tail control
- KV-cache pressure, fragmentation, and residency
- model load times, warm pools, rollout safety, and memory admission
- autoscaling signals that correlate with user-visible performance
- MFU, bubbles, utilization ceilings, and data-loader stalls
- storage / host / PCIe / GPU feed bottlenecks

Do not turn this into model architecture theory or general ML coursework.

Add at least:
- one hands-on lab around batching, latency, or admission control
- one incident drill around data-loader starvation, cold-start blowups, or inference queue collapse
```

## Prompt 3: Add protocol and tooling depth where it matters operationally

```text
Add a small set of tool- and protocol-specific handbook pages for the parts of GPU and HPC infrastructure that repeatedly matter in debugging and performance work.

Add:
- `hardware/cuda-execution-and-memory-model.md`
- `compute-platforms/nccl-topology-and-failure-modes.md`
- `networking/infiniband-and-roce-operations.md`
- `compute-platforms/ucx-gpudirect-and-userspace-comms.md`

Optional if the material remains concise:
- `hardware/cuda-streams-events-and-overlap.md`
- `networking/rdma-congestion-and-qos.md`

Cover:
- operationally relevant CUDA runtime behavior
- host/device memory movement and synchronization boundaries
- NCCL topology sensitivity, transport choice, env vars, hangs, and perf drops
- InfiniBand / RoCE counters, congestion, loss, queue pairs, and debugging workflow
- UCX / GPUDirect glue points that explain real-world performance and failure signatures

Treat these as systems handbook pages, not programming tutorials.
```

## Prompt 4: Turn Slurm into a holistic cluster-operations subsection

```text
Deepen `compute-platforms/` so Slurm becomes one of the most complete subsections in the repo without bloating it.

Keep `compute-platforms/slurm.md` as the overview page, then add:
- `compute-platforms/slurm-control-plane-and-ha.md`
- `compute-platforms/slurm-accounting-fairshare-and-governance.md`
- `compute-platforms/slurm-job-launch-and-runtime.md`

Optional fourth page:
- `compute-platforms/slurm-partitions-qos-and-preemption.md`

The goal is to cover:
- controller and accounting internals
- HA and failover behavior
- associations, fairshare, QOS, reservations, and governance controls
- job launch path across `sbatch`, `salloc`, `srun`, PMI/PMIx, `slurmd`, and `slurmstepd`
- cgroups, prolog/epilog, health checks, and common launch failures
- policy tuning, preemption, requeue, checkpoint/restart, and user-facing scheduling behavior

Frame this as cluster-operator knowledge for real HPC and AI infrastructure environments, not as a user quickstart.

Add at least:
- one hands-on lab using `squeue`, `sprio`, `sshare`, and `scontrol` to explain a pending job
- one incident drill around controller failover, priority inversion, or broken launch hooks
```

## Where To Go Next

Use this file for the next infrastructure-heavy expansion pass, then update [PATHS.md](PATHS.md) and [README.md](README.md) if any new sections or tracks need to surface in reader navigation.
