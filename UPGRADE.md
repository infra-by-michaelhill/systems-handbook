# Systems Gym Upgrade Plan

**Goal:** Bring all lessons, questions, and scenarios to sr-staff engineer bar for SRE, AI Infra, and HPC Infra roles at Google, NVIDIA, and OpenAI — while keeping everything minimal.

**Date:** 2026-03-14

---

## Current Rating Against Staff Bar

| Dimension | SRE | AI Infra | HPC Infra | Notes |
|-----------|-----|----------|-----------|-------|
| Lessons | 7/10 | 8/10 | 7/10 | Strong mental models, weak on tuning/remediation |
| Questions | 6/10 | 7/10 | 6/10 | Good recall/analysis, missing synthesis (L7+) |
| Scenarios | 6/10 | 8/10 | 6/10 | ML excellent; hardware has 3; SRE too basic |
| Coverage | 7/10 | 7/10 | 6/10 | 18 pages with zero gym content; HPC pages thin |
| **Overall** | **6.5/10** | **7.5/10** | **6/10** | Solid senior-level; needs targeted work for staff |

### What's strong (keep as-is)
- ML training lessons (FP8, gradient clipping, straggler detection, loss curve diagnostics)
- Linux memory management lesson
- Distributed systems consensus questions and retry-storm scenarios
- ML inference scenarios (KV pressure, admission control)
- Overall lesson structure: mental models over facts, "why" over "what"

### What's missing
- Zero "trace the full path" mental-model reconstruction questions
- Too few synthesis-level (difficulty 3) questions requiring cross-domain reasoning
- Hardware has only 3 scenarios (should have 15)
- SRE scenarios are too basic (alert tuning, rollout judgment — not system design)
- 18 handbook pages have zero gym content
- ~20 pages have thin coverage (1 question or 1 scenario)
- Difficulty labels are inconsistent — many "advanced" questions are pure recall
- No design/tradeoff scenarios ("what would you build?" vs "what went wrong?")
- No cost optimization, capacity planning, or cross-regional reasoning scenarios

---

## Execution Summary

| Step | Work | Items |
|------|------|-------|
| 1 | Full-path reconstruction questions | 10 questions |
| 2-7 | Zero-coverage P0 pages (questions + scenarios) | ~20Q + ~12S |
| 8-11 | Zero-coverage P1 pages (questions + scenarios) | ~16Q + ~8S |
| 12-14 | Hardware scenarios (3 → 15) | 12 scenarios |
| 15-17 | Thin pages: add missing questions | ~10Q |
| 18-20 | Thin pages: add missing scenarios | ~12S |
| 21-29 | Synthesis questions (difficulty 3) | ~20Q |
| 30-37 | Design/tradeoff scenarios | ~10S |
| 38 | Upgrade SRE scenarios | 4 rewrites |
| 39 | Difficulty audit | 367Q reviewed |
| 40-42 | Missing lessons: ML systems P0 | 6 lessons |
| 43-44 | Missing lessons: Compute platforms P0 | 3 lessons |
| 45 | Missing lessons: Hardware + Networking P0 | 2 lessons |
| 46-47 | Missing lessons: Data systems P1 | 4 lessons |
| 48 | Missing lessons: Compute platforms P1 | 4 lessons |

**Run after each step:**
```bash
cd systems-gym && npm run manifest:refresh && npm run content:validate
```

---

## Validation Checklist (Post-Upgrade)

- [ ] Every non-lab handbook page has ≥2 questions and ≥1 scenario
- [ ] Every topic has ≥2 difficulty-3 questions
- [ ] Hardware has ≥12 scenarios (up from 3)
- [ ] Cross-cutting questions file exists with ≥8 full-path reconstruction questions
- [ ] All question difficulty labels pass manual spot-check
- [ ] `npm run content:validate` passes with zero errors
- [ ] `npm run manifest:refresh` runs without warnings
- [ ] No question answer is pure single-fact recall at difficulty ≥2

---

## Prompts

### Prompt 1 — Full-Path Mental Model Reconstruction Questions

```
Work inside `systems-gym/`.

Create a new file `data/questions/cross-cutting.json` containing full-path mental model reconstruction questions. These force the learner to trace a user-visible action through every layer of the stack.

Each question should have:
- `tier`: "advanced"
- `difficulty`: 3
- `disciplines`: ["site-reliability-engineering", "ai-infrastructure-engineering", "hpc-systems-engineering"]
- `practiceMode`: "recall"
- `tags`: ["mental-model", "full-path", "cross-cutting"]
- `topic`: "cross-cutting"

Follow the exact JSON schema used in the other question files (e.g., data/questions/linux.json). Match all field names and types exactly.

Write these 10 questions with full answers that trace every layer:

1. "What happens when you type `ls` and press Enter?"
   Answer trace: keypress → terminal emulator → PTY → shell parser → fork/exec → kernel ELF loader → dynamic linker → libc → getdents64 syscall → VFS → filesystem → block layer → disk driver → interrupt → data back up through VFS → libc → write syscall → PTY → terminal emulator → display.
   relatedPages: ["linux/syscalls.md", "linux/processes-and-threads.md", "linux/filesystem-internals.md", "linux/io-subsystem.md", "hardware/storage-hardware.md"]

2. "What happens when you click Login on a website?"
   Answer trace: mouse click → HID driver → interrupt → kernel input subsystem → X11/Wayland → browser event loop → JS onclick → fetch/XHR → browser networking stack → DNS resolution (cache → stub resolver → recursive → authoritative) → TCP handshake (SYN → SYN-ACK → ACK through kernel network stack, NIC driver, wire) → TLS handshake (ClientHello, certificate validation, key exchange) → HTTP/2 request framing → load balancer (L4/L7) → server socket accept → application framework → auth middleware → database query (connection pool → wire protocol → PostgreSQL parser → planner → executor → buffer pool → fsync) → response back up the entire chain → browser DOM update → render → display.
   relatedPages: ["networking/tcp-internals.md", "networking/dns.md", "networking/tls-and-certificates.md", "networking/load-balancing.md", "linux/network-stack-internals.md", "data-systems/postgresql.md", "service-architecture/rpc-and-api-design.md"]

3. "What happens when a GPU training step executes?"
   Answer trace: Python loss.backward() → PyTorch autograd → CUDA kernel launch → CUDA driver → PCIe/NVLink command submission → GPU command processor → SM warp scheduling → tensor core execution → shared memory / L2 / HBM access → gradient computation → AllReduce collective (NCCL ring/tree → NVLink intra-node → InfiniBand/RoCE inter-node → reduction → broadcast) → optimizer step → parameter update → next forward pass data fetch (DataLoader → CPU worker → disk I/O or network → host memory → PCIe DMA → GPU memory).
   relatedPages: ["hardware/gpu-architecture.md", "hardware/pcie-and-interconnects.md", "hardware/cuda-execution-and-memory-model.md", "ml-systems/training-at-scale.md", "compute-platforms/collective-communication.md", "compute-platforms/gpu-clusters.md"]

4. "What happens when a packet arrives at a NIC?"
   Answer trace: photon/electron on wire → PHY → MAC → NIC DMA to ring buffer → MSI-X interrupt → NAPI poll → driver → netfilter/iptables → routing decision → socket buffer → TCP state machine (sequence check, ACK generation, window update, congestion control update) → socket receive queue → epoll wakeup → userspace read syscall return.
   relatedPages: ["networking/foundations.md", "linux/network-stack-internals.md", "linux/interrupts-and-nic-tuning.md", "hardware/network-hardware.md"]

5. "What happens when a process allocates memory with malloc?"
   Answer trace: malloc → glibc arena → tcache/bin lookup → mmap or sbrk if needed → kernel vm_area_struct creation → no physical page yet (lazy allocation) → first write → page fault → trap to kernel → page fault handler → find free page (buddy allocator) → possibly reclaim (LRU scan, writeback, swap) → update page table entry → TLB fill → return to userspace. Include NUMA: which node's free list? First-touch policy. Include THP: transparent huge page promotion, compaction costs.
   relatedPages: ["linux/memory-management.md", "linux/syscalls.md", "hardware/memory-architecture.md", "hardware/numa-and-topology.md"]

6. "What happens when kubectl apply submits a Deployment?"
   Answer trace: kubectl → HTTP/2 to API server → authentication (mTLS, token) → authorization (RBAC) → admission controllers (mutating, then validating webhooks) → etcd write (Raft consensus: leader append → majority ack → commit) → watch notification → Deployment controller → creates ReplicaSet → ReplicaSet controller → creates Pod objects → scheduler (filtering, scoring, binding) → kubelet watch → CRI call → container runtime (OCI spec → namespace/cgroup creation → mount rootfs → exec entrypoint) → readiness probe → Endpoints update → kube-proxy/iptables/eBPF update → traffic flows.
   relatedPages: ["orchestration/kubernetes-control-plane.md", "orchestration/kubernetes-scheduling.md", "orchestration/container-runtimes.md", "orchestration/kubernetes-networking.md", "distributed-systems/consensus.md"]

7. "What happens when an inference request hits a vLLM endpoint?"
   Answer trace: HTTP request → load balancer → vLLM server → tokenizer → admission control (is there KV-cache space?) → continuous batching scheduler (join running batch or queue) → prefill phase (all prompt tokens in parallel, attention computation, KV-cache allocation per layer) → decode loop (one token per step, KV-cache lookup, PagedAttention, sampling) → token streaming back via SSE → detokenization → KV-cache block release → response complete.
   relatedPages: ["ml-systems/inference-serving.md", "ml-systems/continuous-batching-and-kv-cache.md", "ml-systems/inference-latency-and-tail-control.md", "hardware/gpu-architecture.md"]

8. "What happens when a Slurm job is submitted with sbatch?"
   Answer trace: sbatch CLI → job script parsing → slurmctld RPC → authentication (Munge) → job validation (account, partition, QOS, limits) → priority calculation (fairshare + age + job-size + QOS) → scheduler loop (backfill or FIFO) → resource selection (node filtering, topology-aware placement, GRES matching for GPUs) → job allocation → slurmd prologue (cgroup creation, GPU binding, NUMA pinning, tmpdir setup) → srun launch (PMI bootstrap, MPI rank assignment) → task execution → epilogue → accounting update.
   relatedPages: ["compute-platforms/slurm.md", "compute-platforms/slurm-control-plane-and-ha.md", "compute-platforms/slurm-job-launch-and-runtime.md", "compute-platforms/resource-scheduling.md", "compute-platforms/gpu-clusters.md"]

9. "What happens when a disk write is issued with write() + fsync()?"
   Answer trace: write syscall → page cache (mark page dirty, return immediately) → fsync syscall → writeback all dirty pages for this inode → filesystem journal (ext4: JBD2 transaction, ordered mode) → block layer → I/O scheduler (mq-deadline, BFQ, none) → SCSI/NVMe driver → DMA to device → NVMe submission queue → SSD FTL (logical→physical mapping, garbage collection, wear leveling) → NAND write → completion interrupt → NVMe completion queue → fsync returns. Cover: what O_DIRECT changes, what barriers guarantee, why fsync on directory matters for rename durability.
   relatedPages: ["linux/io-subsystem.md", "linux/filesystem-internals.md", "hardware/storage-hardware.md"]

10. "What happens when Prometheus scrapes a target?"
    Answer trace: scrape interval timer → target discovery (service discovery, relabeling) → HTTP GET /metrics → target application (client library iterates registered collectors, formats exposition text) → Prometheus parses response → applies metric relabeling → appends to TSDB head block (in-memory, WAL write for crash recovery) → compaction (head → persistent block, merging blocks) → query path: PromQL → query engine → series selection from blocks (posting lists, chunk iteration) → aggregation → API response → Grafana renders.
    relatedPages: ["observability/metrics.md", "observability/foundations.md", "linux/io-subsystem.md"]

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 2 — Zero-Coverage P0: hardware + ml-systems

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- hardware/cuda-execution-and-memory-model (source: ../systems-handbook/hardware/cuda-execution-and-memory-model.md)
- ml-systems/model-parallelism (source: ../systems-handbook/ml-systems/model-parallelism.md)
- ml-systems/inference-control-plane (source: ../systems-handbook/ml-systems/inference-control-plane.md)
- ml-systems/data-pipelines (source: ../systems-handbook/ml-systems/data-pipelines.md)

Add questions to the appropriate `data/questions/SECTION.json` file.
Add scenarios to the appropriate `data/scenarios/SECTION.json` file.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents requiring cross-layer reasoning
- Follow existing JSON schema exactly (match structure of existing entries in those files)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions. Every question should require reasoning about tradeoffs, failure modes, or system interactions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 3 — Zero-Coverage P0: compute-platforms

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- compute-platforms/slurm-control-plane-and-ha (source: ../systems-handbook/compute-platforms/slurm-control-plane-and-ha.md)
- compute-platforms/slurm-command-model-and-daily-usage (source: ../systems-handbook/compute-platforms/slurm-command-model-and-daily-usage.md)

Add questions to `data/questions/compute-platforms.json`.
Add scenarios to `data/scenarios/compute-platforms.json`.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents requiring cross-layer reasoning
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 4 — Zero-Coverage P0: networking + linux (core systems)

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- networking/udp-and-quic (source: ../systems-handbook/networking/udp-and-quic.md)
- linux/filesystem-internals (source: ../systems-handbook/linux/filesystem-internals.md)
- linux/file-descriptors (source: ../systems-handbook/linux/file-descriptors.md)
- linux/synchronization (source: ../systems-handbook/linux/synchronization.md)

Add questions to the appropriate `data/questions/SECTION.json` file.
Add scenarios to the appropriate `data/scenarios/SECTION.json` file.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents requiring cross-layer reasoning
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 5 — Zero-Coverage P0: remaining linux pages

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- linux/signals-and-ipc (source: ../systems-handbook/linux/signals-and-ipc.md)
- linux/boot-process (source: ../systems-handbook/linux/boot-process.md)
- linux/disk-encryption (source: ../systems-handbook/linux/disk-encryption.md)
- linux/permissions (source: ../systems-handbook/linux/permissions.md)

Add questions to `data/questions/linux.json`.
Add scenarios to `data/scenarios/linux.json`.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents requiring cross-layer reasoning
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 6 — Zero-Coverage P1: hardware

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- hardware/firmware-and-platform (source: ../systems-handbook/hardware/firmware-and-platform.md)
- hardware/network-hardware (source: ../systems-handbook/hardware/network-hardware.md)

Add questions to `data/questions/hardware.json`.
Add scenarios to `data/scenarios/hardware.json`.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents requiring cross-layer reasoning
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 7 — Zero-Coverage P1: software-engineering

```
Work inside `systems-gym/`.

These handbook pages have ZERO questions and ZERO scenarios. Add 2-3 questions and 1-2 scenarios (with 1-2 follow-ups each) for each page.

Pages:
- software-engineering/linked-lists-and-pointer-patterns (source: ../systems-handbook/software-engineering/linked-lists-and-pointer-patterns.md)
- software-engineering/object-oriented-design (source: ../systems-handbook/software-engineering/object-oriented-design.md)

Add questions to `data/questions/software-engineering.json`.
Add scenarios to `data/scenarios/software-engineering.json`.

Requirements:
- 2-3 questions per page, difficulty 2-3, tier "advanced"
- 1-2 scenarios per page with 1-2 follow-ups each
- Questions should test understanding of WHY, not recall of WHAT
- Scenarios should be realistic production incidents or design problems
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 8 — Hardware Scenarios (3 → 15)

```
Work inside `systems-gym/`.

Hardware currently has only 3 scenarios. Add 9 NEW scenarios to `data/scenarios/hardware.json`, each with 2 follow-ups.

Read the source handbook pages under `../systems-handbook/hardware/` for each topic.

Scenarios to write:

1. Page: hardware/cpu-architecture — "Thermal Throttle Causing Tail Latency"
   A subset of nodes in a compute cluster show elevated p99 latency during peak hours, but p50 is normal. Investigation reveals CPU frequency scaling events correlating with ambient temperature in one rack row.

2. Page: hardware/gpu-reliability-and-failure-modes — "RMA Decision Under Fleet Pressure"
   A fleet of 2000 H100s shows 12 GPUs with rising correctable ECC errors but no uncorrectable errors yet. Training jobs on affected nodes show 2-5% lower MFU. Spare inventory is limited.

3. Page: hardware/memory-architecture — "DIMM Errors Causing Silent Data Corruption"
   A training run produces subtly wrong loss curves. No OOM, no crashes. Investigation reveals correctable memory errors on specific DIMMs concentrated in nodes running the parameter server shards.

4. Page: hardware/numa-and-topology — "NUMA Misalignment Tanks Training Throughput"
   A newly provisioned GPU node shows 25% lower training throughput than identical hardware in the next rack. nvidia-smi and GPU benchmarks look normal. The problem is process-to-NUMA-node affinity.

5. Page: hardware/pcie-and-interconnects — "PCIe Downtraining During GPU Job"
   A multi-GPU training job intermittently slows down. GPU utilization stays high but data transfer rates drop. lspci shows some GPU links negotiated at Gen4 x8 instead of Gen5 x16.

6. Page: hardware/power-and-thermal — "Power Capping Interaction With Job Scheduler"
   A data center hits its power budget during peak cooling season. Facility team enables power capping on one pod. GPU jobs on those nodes show 15% throughput drop but the scheduler doesn't know.

7. Page: hardware/storage-hardware — "NVMe Latency Spike From GC Storm"
   Checkpoint writes that normally take 30 seconds spike to 4 minutes on a subset of nodes. The NVMe drives are 18 months old with 60% write endurance remaining. No SMART errors reported.

8. Page: hardware/hardware-observability — "Correlating MCE Logs With Job Failures"
   Multiple training jobs fail with NCCL timeouts over a 48-hour window. No single node appears consistently. MCE logs show sporadic errors across multiple nodes in the same network leaf switch group.

9. Page: hardware/network-hardware — "Optics Degradation Causing Intermittent NCCL Timeouts"
   NCCL all-reduce operations intermittently take 3-5x longer than expected. Link error counters are mostly clean but one metric — optical receive power — is trending downward on several transceivers.

Requirements:
- difficulty: 2-3
- mode: "analysis"
- 2 follow-ups per scenario that require cross-domain reasoning
- Follow existing JSON schema exactly
- IDs must be globally unique and follow existing naming convention
- relatedPages should span hardware + at least one other section

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 9 — Thin Coverage: Add Questions for Compute-Platforms Pages

```
Work inside `systems-gym/`.

These compute-platforms pages have scenarios but ZERO questions. Add 2-3 questions per page to `data/questions/compute-platforms.json`.

Pages (read source from ../systems-handbook/compute-platforms/):
- cluster-observability
- collective-communication
- environment-modules-and-reproducibility
- nccl-topology-and-failure-modes
- resource-scheduling
- slurm-job-launch-and-runtime
- slurm-partitions-qos-and-preemption
- ucx-gpudirect-and-userspace-comms
- workload-isolation

Requirements:
- difficulty 2-3, tier "advanced"
- Questions should test understanding of WHY, not recall of WHAT
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 10 — Thin Coverage: Add Questions for Linux Pages

```
Work inside `systems-gym/`.

These linux pages have scenarios but ZERO questions. Add 2-3 questions per page to `data/questions/linux.json`.

Pages (read source from ../systems-handbook/linux/):
- ebpf-and-perf
- interrupts-and-nic-tuning
- io-subsystem
- monitoring

Requirements:
- difficulty 2-3, tier "advanced"
- Questions should test understanding of WHY, not recall of WHAT
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 11 — Thin Coverage: Add Questions for Remaining Pages

```
Work inside `systems-gym/`.

These pages have scenarios but ZERO questions. Add 2-3 questions per page to the appropriate question file.

Pages:
- ml-systems/training-failure-modes (add to data/questions/ml-systems.json, source: ../systems-handbook/ml-systems/training-failure-modes.md)
- networking/infiniband-and-roce-operations (add to data/questions/networking.json, source: ../systems-handbook/networking/infiniband-and-roce-operations.md)
- orchestration/kubernetes-networking (add to data/questions/orchestration.json, source: ../systems-handbook/orchestration/kubernetes-networking.md)

Requirements:
- difficulty 2-3, tier "advanced"
- Questions should test understanding of WHY, not recall of WHAT
- Follow existing JSON schema exactly (match structure of existing entries)
- IDs must be globally unique and follow existing naming convention
- Include relatedPages that cross domain boundaries
- Do NOT write trivial questions.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 12 — Thin Coverage: Add Scenarios for Hardware Pages (questions exist, 0 scenarios)

```
Work inside `systems-gym/`.

These hardware pages have questions but ZERO scenarios. Add 2 scenarios with 2 follow-ups each to `data/scenarios/hardware.json`.

Note: Some of these may have been covered by Prompt 8. Check what already exists in the file before adding duplicates. Only add scenarios for pages that still have none.

Pages (read source from ../systems-handbook/hardware/):
- cpu-architecture
- gpu-reliability-and-failure-modes
- memory-architecture
- numa-and-topology
- pcie-and-interconnects
- power-and-thermal
- storage-hardware
- hardware-observability

Requirements:
- difficulty 2-3, mode "analysis"
- Follow-ups should require cross-domain reasoning
- Follow existing JSON schema exactly
- IDs must be globally unique
- relatedPages should span hardware + at least one other section
- Do NOT duplicate scenarios already in the file from previous prompts.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 13 — Thin Coverage: Add Scenarios for Software-Engineering Pages

```
Work inside `systems-gym/`.

These software-engineering pages have questions but ZERO scenarios. Add 1-2 scenarios with 1-2 follow-ups each to `data/scenarios/software-engineering.json`.

Pages (read source from ../systems-handbook/software-engineering/):
- dynamic-programming
- heaps-stacks
- recursion-search
- sorting-intervals-and-greedy
- trees-graphs

Requirements:
- difficulty 2-3, mode "analysis"
- Frame scenarios as real engineering problems (not textbook exercises) — e.g., "your scheduler's priority queue is dropping events" not "implement a heap"
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 14 — Thin Coverage: Add Scenarios for Mixed Pages

```
Work inside `systems-gym/`.

These pages have questions but ZERO scenarios. Add 1-2 scenarios with 1-2 follow-ups each to the appropriate scenario file.

Pages:
- data-systems/object-storage → data/scenarios/data-systems.json (source: ../systems-handbook/data-systems/object-storage.md)
- linux/scheduler → data/scenarios/linux.json (source: ../systems-handbook/linux/scheduler.md)
- networking/kernel-bypass-and-userspace-networking → data/scenarios/networking.json (source: ../systems-handbook/networking/kernel-bypass-and-userspace-networking.md)
- networking/tls-and-certificates → data/scenarios/networking.json (source: ../systems-handbook/networking/tls-and-certificates.md)
- security/ml-security → data/scenarios/security.json (source: ../systems-handbook/security/ml-security.md)
- compute-platforms/foundations → data/scenarios/compute-platforms.json (source: ../systems-handbook/compute-platforms/foundations.md)

Requirements:
- difficulty 2-3, mode "analysis"
- Scenarios must be realistic production incidents
- Follow-ups should require architectural judgment
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 15 — Synthesis Questions: hardware + ml-systems

```
Work inside `systems-gym/`.

Add difficulty-3 synthesis questions that require cross-domain reasoning. These go into the relevant topic's question file.

Add to `data/questions/hardware.json`:
1. "A GPU node shows normal nvidia-smi output but training MFU dropped 30%. Walk through the full diagnostic path from application metrics to hardware counters."
2. "Why can a single bad optic in a fat-tree fabric cause widespread NCCL timeouts even though most links are healthy?"

Add to `data/questions/ml-systems.json`:
1. "Design the checkpoint strategy for a 200B-parameter training run on 512 GPUs where your storage bandwidth is the bottleneck, not GPU compute."
2. "Your inference cluster shows p50 latency is fine but p99 is 10x worse. Decompose every possible cause from request admission to token generation."
3. "When should you choose pipeline parallelism over tensor parallelism, and what fabric topology makes each one viable?"

Requirements:
- difficulty: 3, tier: "advanced"
- tags must include "synthesis"
- relatedPages must span at least 2 different sections
- answer must explain the interaction between layers, not just list facts
- answerChecklist should have 4-6 items covering the key reasoning steps
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 16 — Synthesis Questions: compute-platforms + linux

```
Work inside `systems-gym/`.

Add difficulty-3 synthesis questions that require cross-domain reasoning.

Add to `data/questions/compute-platforms.json`:
1. "A 256-GPU job shows 40% of step time in AllReduce. Is this a topology problem, a straggler problem, or expected? How do you tell?"
2. "Why does Slurm backfill scheduling become unreliable when users don't set --time limits, and what's the operational fix?"

Add to `data/questions/linux.json`:
1. "A containerized process is OOM-killed despite the host having 50% free memory. Trace every layer that could cause this."
2. "Why can high softirq time on a subset of cores tank network throughput even when total CPU utilization is low?"

Requirements:
- difficulty: 3, tier: "advanced"
- tags must include "synthesis"
- relatedPages must span at least 2 different sections
- answer must explain the interaction between layers, not just list facts
- answerChecklist should have 4-6 items covering the key reasoning steps
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 17 — Synthesis Questions: networking + distributed-systems

```
Work inside `systems-gym/`.

Add difficulty-3 synthesis questions that require cross-domain reasoning.

Add to `data/questions/networking.json`:
1. "Your RDMA fabric shows increasing retransmits but no link errors. What are the possible causes and how do you isolate them?"
2. "Why does enabling jumbo frames sometimes make performance worse, and what's the full diagnostic path?"

Add to `data/questions/distributed-systems.json`:
1. "Why can correct Raft consensus still produce split-brain behavior at the application level?"
2. "A distributed cache shows stale reads even though replication lag is under 10ms. What's happening?"

Requirements:
- difficulty: 3, tier: "advanced"
- tags must include "synthesis"
- relatedPages must span at least 2 different sections
- answer must explain the interaction between layers, not just list facts
- answerChecklist should have 4-6 items covering the key reasoning steps
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 18 — Synthesis Questions: sre + observability + service-architecture

```
Work inside `systems-gym/`.

Add difficulty-3 synthesis questions that require cross-domain reasoning.

Add to `data/questions/sre.json`:
1. "Your error budget is 50% consumed with 80% of the quarter remaining. Walk through the decision framework for whether to freeze changes."
2. "Why is 'this deployment caused the outage' often wrong, and how do you structure investigation to avoid confirmation bias?"

Add to `data/questions/observability.json`:
1. "Why does 'add more metrics' usually make debugging harder, not easier? What's the right instrumentation design?"
2. "Design an alerting policy that adapts to traffic volume without creating false positives during low-traffic windows."

Add to `data/questions/service-architecture.json`:
1. "A service with 3 downstream dependencies, each at 99.9% availability, is missing its 99.95% SLO. Explain why the math doesn't work and what architectural patterns fix it."

Requirements:
- difficulty: 3, tier: "advanced"
- tags must include "synthesis"
- relatedPages must span at least 2 different sections
- answer must explain the interaction between layers, not just list facts
- answerChecklist should have 4-6 items covering the key reasoning steps
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 19 — Design/Tradeoff Scenarios: ml-systems + sre

```
Work inside `systems-gym/`.

Add NEW design/tradeoff scenarios. These must require the learner to DESIGN a solution or CHOOSE between competing approaches — not just diagnose a failure.

Add to `data/scenarios/ml-systems.json`:
1. "You're designing the inference autoscaler for a multi-model serving platform. GPUs cost $3/hr, cold start is 45s, and your SLO is p99 < 500ms. Design the scaling policy."
   Follow-ups: What breaks at 10x traffic? What's the cost of over-provisioning vs SLO violation? What's the failure mode of your proposed design?

2. "Your training cluster fleet costs 3x industry average per useful FLOP. Diagnose whether it's architecture, operations, or utilization — and propose fixes for each."
   Follow-ups: How do you measure useful FLOP vs wasted FLOP? What's the minimum observability needed to even diagnose this?

Add to `data/scenarios/sre.json`:
1. "Design the production readiness review process for a new service that will handle 10% of company revenue. What are the non-negotiable gates?"
   Follow-ups: How do you avoid PRR becoming bureaucratic theater? What do you do when the launch date is immovable but PRR isn't passed?

2. "Design the on-call rotation for a team of 6 that owns 3 services with different criticality levels."
   Follow-ups: What breaks when the team grows to 12? What breaks when it shrinks to 4? What's the failure mode of your proposed design?

Requirements:
- mode: "analysis", difficulty: 3
- 2-3 follow-ups each that probe architectural judgment
- At least one follow-up should ask "what's the failure mode of YOUR proposed design?"
- relatedPages must span at least 2 sections
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 20 — Design/Tradeoff Scenarios: compute-platforms + observability

```
Work inside `systems-gym/`.

Add NEW design/tradeoff scenarios.

Add to `data/scenarios/compute-platforms.json`:
1. "Design the GPU health-check pipeline for a 10,000-GPU cluster. What do you test, how often, and what's the remediation path?"
   Follow-ups: What's the false-positive cost? How do you handle nodes that fail intermittently? What's the failure mode of your proposed design?

2. "You need to add topology-aware scheduling to your Slurm cluster. Design the constraint model."
   Follow-ups: What happens to utilization? How do you handle jobs that don't specify topology requirements?

Add to `data/scenarios/observability.json`:
1. "Design the observability stack for a 1000-node training cluster where you need to detect stragglers within 30 seconds."
   Follow-ups: What's the cardinality budget? How do you avoid the observability system itself becoming the bottleneck? What's the failure mode of your proposed design?

Requirements:
- mode: "analysis", difficulty: 3
- 2-3 follow-ups each
- relatedPages must span at least 2 sections
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 21 — Design/Tradeoff Scenarios: networking + distributed-systems

```
Work inside `systems-gym/`.

Add NEW design/tradeoff scenarios.

Add to `data/scenarios/networking.json`:
1. "Design the network fabric for a new 512-GPU training cluster. Compare rail-optimized vs full-bisection fat-tree."
   Follow-ups: What's the cost difference? Which failure modes does each topology make worse? What's the failure mode of your proposed design?

Add to `data/scenarios/distributed-systems.json`:
1. "Design a distributed cache that tolerates network partitions without serving stale data beyond a configurable bound."
   Follow-ups: What's the availability cost? How do you test the staleness bound in production? What's the failure mode of your proposed design?

Requirements:
- mode: "analysis", difficulty: 3
- 2-3 follow-ups each
- relatedPages must span at least 2 sections
- Follow existing JSON schema exactly
- IDs must be globally unique

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 22 — Upgrade SRE Scenarios

```
Work inside `systems-gym/`.

The following SRE scenarios in `data/scenarios/sre.json` are too basic for staff bar. Upgrade them by deepening the context and adding follow-ups. Read the current file first to understand what exists.

1. sre-scenario-01 "Growing Error Rate During Rollout" — currently just "is the blast radius acceptable?"
   Upgrade to: include canary analysis methodology, automated rollback decision criteria, interaction with dependent services, and how to distinguish deployment-caused errors from coincidental background noise. Add follow-ups about designing the canary system itself.

2. sre-scenario-02 "On-Call Rotation Buried by Repeating Noise" — currently just "alert tuning is toil"
   Upgrade to: include alert quality measurement, systematic noise reduction framework, on-call cognitive load modeling, and escalation policy design. Add follow-ups about designing alert quality metrics.

3. sre-scenario-05 (whichever is weakest) — add follow-ups requiring system design, not just judgment calls.

4. sre-scenario-06 (whichever is weakest) — add follow-ups requiring system design, not just judgment calls.

Keep IDs stable. Add follow-ups, deepen context, raise difficulty to 3. Do NOT change scenario IDs.

After writing: run `npm run content:validate` and fix any issues.
```

---

### Prompt 23 — Difficulty Audit

```
Work inside `systems-gym/`.

Audit all 18 question files in `data/questions/`. Read each file completely.

For each question, check if the difficulty label is accurate:
- difficulty 1 = recall (can answer from memory of one concept)
- difficulty 2 = analysis (requires reasoning about tradeoffs or failure modes within one domain)
- difficulty 3 = synthesis (requires holding multiple domains in mind, designing under constraints, or modeling interactions)

Fix any mislabeled questions:
1. If difficulty is 1 but the answer requires reasoning (not just recall), bump to 2
2. If difficulty is 2 but the answer requires cross-domain synthesis, bump to 3
3. If difficulty is 3 but the answer is a single-layer fact, drop to 2 or 1
4. If tier is "advanced" but the question is pure recall, change tier to "core"

After writing changes: run `npm run content:validate` and fix any issues.
```

---

### Prompt 24 — Missing Lessons: ML Systems P0

```
SECTION=ml-systems

Work inside `systems-gym/`.

Create lesson scripts for these handbook pages in `../systems-handbook/ml-systems/`:

- inference-latency-and-tail-control
- continuous-batching-and-kv-cache
- inference-autoscaling-and-admission-control

Source material:
- the corresponding handbook pages under `../systems-handbook/ml-systems/`
- `../systems-handbook/PATHS.md`

Write lesson files under `data/lessons/ml-systems/`.

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```

---

### Prompt 25 — Missing Lessons: ML Systems P0 (batch 2)

```
SECTION=ml-systems

Work inside `systems-gym/`.

Create lesson scripts for these handbook pages in `../systems-handbook/ml-systems/`:

- training-performance-engineering
- model-loading-warmup-and-rollouts
- data-loading-and-input-pipeline-bottlenecks

Source material:
- the corresponding handbook pages under `../systems-handbook/ml-systems/`
- `../systems-handbook/PATHS.md`

Write lesson files under `data/lessons/ml-systems/`.

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```

---

### Prompt 26 — Missing Lessons: Compute Platforms P0

```
SECTION=compute-platforms

Work inside `systems-gym/`.

Create lesson scripts for these handbook pages in `../systems-handbook/compute-platforms/`:

- slurm-control-plane-and-ha
- nccl-topology-and-failure-modes
- ucx-gpudirect-and-userspace-comms

Source material:
- the corresponding handbook pages under `../systems-handbook/compute-platforms/`
- `../systems-handbook/PATHS.md`

Write lesson files under `data/lessons/compute-platforms/`.

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```

---

### Prompt 27 — Missing Lessons: Hardware + Networking P0

```
Work inside `systems-gym/`.

Create lesson scripts for these handbook pages:

1. ../systems-handbook/hardware/cuda-execution-and-memory-model.md → data/lessons/hardware/cuda-execution-and-memory-model.json (topic: hardware)
2. ../systems-handbook/networking/infiniband-and-roce-operations.md → data/lessons/networking/infiniband-and-roce-operations.json (topic: networking)

Source material: the corresponding handbook pages and `../systems-handbook/PATHS.md`

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```

---

### Prompt 28 — Missing Lessons: Data Systems P1

```
SECTION=data-systems

Work inside `systems-gym/`.

Create lesson scripts for these handbook pages in `../systems-handbook/data-systems/`:

- batch-and-stream-processing
- spark-and-cluster-execution
- data-lakes-and-table-formats
- workflow-orchestration-and-backfills

Source material:
- the corresponding handbook pages under `../systems-handbook/data-systems/`
- `../systems-handbook/PATHS.md`

Write lesson files under `data/lessons/data-systems/`.

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```

---

### Prompt 29 — Missing Lessons: Compute Platforms P1

```
SECTION=compute-platforms

Work inside `systems-gym/`.

Create lesson scripts for these handbook pages in `../systems-handbook/compute-platforms/`:

- slurm-accounting-fairshare-and-governance
- slurm-job-launch-and-runtime
- slurm-command-model-and-daily-usage
- slurm-partitions-qos-and-preemption

Source material:
- the corresponding handbook pages under `../systems-handbook/compute-platforms/`
- `../systems-handbook/PATHS.md`

Write lesson files under `data/lessons/compute-platforms/`.

Requirements for each lesson:
- `id`, `topic`, `pageId`, `pagePath`, `title`, `estimatedDuration`, `script`, `sections`
- sections should have: `title`, `text`, `startPercent`
- make the script readable aloud
- keep it concise and operational
- do not depend on audio existing
- focus on teaching mental models not technical regurgitation
- teachings should be complex enough for a staff engineer but accessible to those with less experience
- teach the WHY behind design decisions, not just the WHAT

After writing the files:
- run `npm run manifest:refresh`
- run `npm run content:validate`
- fix any validation issues
```
