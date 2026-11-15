---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
---

# GPU Clusters

## Key Questions
1. A 512-GPU training run has good per-GPU utilization but low MFU. How do you determine whether the bottleneck is collectives, memory bandwidth, or input pipeline?
2. When should NCCL use ring vs tree collectives, and what symptom shows the wrong choice?
3. How do you prove a job is limited by inter-node fabric rather than intra-node NVLink?
4. What checkpoint interval minimizes expected lost work for a 48-hour training job on a failure-prone cluster?
5. Which misconfiguration most often breaks GPUDirect RDMA in production, and how do you verify it?
6. How do you isolate straggler nodes in synchronous training without stopping the entire job?
7. When does ZeRO reduce cost, and when does it just move pressure from memory to network?
8. What does a persistent rise in XID errors imply for node lifecycle policy?
9. How do you map parallelism strategy (data/tensor/pipeline) to physical topology and failure domains?
10. Which metrics must be collected per node to explain step-time variance at p99?

## Mental Model
Distributed training throughput is the minimum of three pipelines:

1. Compute pipeline: tensor core work on each GPU.
2. Communication pipeline: collective and point-to-point data exchange.
3. Data/checkpoint I/O pipeline: sample ingest and state persistence.

The slowest pipeline sets iteration time. At cluster scale, small inefficiencies in communication or I/O dominate wall-clock training cost.

For synchronous training, one slow rank delays all ranks. Operations must optimize tail latency, not only averages.

## Control Flow / Architecture
### Hardware topology
A typical training node includes:

- 8 GPUs (SXM form factors in HGX/DGX-style designs).
- Intra-node GPU interconnect (NVLink/NVSwitch class fabrics).
- Host CPUs attached over PCIe root complexes.
- One or more high-speed NICs (InfiniBand HDR/NDR or high-speed Ethernet).

Cluster fabric is usually leaf-spine or fat-tree-like, with bisection bandwidth determining cross-rack collective behavior.

Useful cluster anchors:

- A modern training pod often starts around `32-256` nodes, which is where rack placement and oversubscription stop being background details.
- `1:1` or near-full-bisection designs are the safe default for collective-heavy training.
- `2:1` oversubscription can be acceptable for lighter inference or less communication-intensive work, but it is often where "the fabric looks fine" and "the job is 20% slower" start to coexist.

### Runtime control flow
1. Scheduler allocates nodes/GPUs and launches distributed runtime.
2. Process groups initialize and establish NCCL communicators.
3. Training iteration loop executes:
   - Forward pass
   - Backward pass
   - Gradient synchronization (AllReduce or ReduceScatter+AllGather)
   - Optimizer step
4. Periodic checkpoint writes model/optimizer/training state.
5. On failure, job restarts from last valid checkpoint (or elastic runtime reconfigures if supported).

### In-network acceleration
SHARP-capable fabrics can offload parts of reductions into switches, reducing endpoint traffic and latency for supported operations and stack versions.

### First fabric checks that pay off
Before blaming the model stack, confirm:

```bash
ibstat
perfquery -x <lid> <port>
nvidia-smi topo -m
```

These three checks usually tell you whether the cluster is running with the intended link state, error profile, and locality.

## Internal Mechanics
### NCCL collectives and topology
NCCL selects algorithms and channels from discovered topology (NVML, PCIe, verbs).

- Ring AllReduce:
  - High bandwidth efficiency for large payloads.
  - Step count grows with participant count.
- Tree/Hierarchical variants:
  - Lower latency for smaller payloads.
  - Can be less bandwidth-efficient for large tensors.

Critical configuration points:

- `NCCL_IB_HCA`: select intended NIC(s).
- `NCCL_SOCKET_IFNAME`: control TCP fallback interface.
- `NCCL_DEBUG=INFO` (or `TRACE` briefly): inspect path selection and errors.

Common failure/perf trap: GPU and NIC on different PCIe root complexes, reducing effective GPUDirect path quality.

### Parallelism models
- Data parallelism (DDP/FSDP-style variants):
  - Replicated model copies, gradient synchronization each step.
  - Usually easiest scaling path up to medium cluster sizes.
- Tensor parallelism:
  - Splits layers/tensors across ranks.
  - Heavy fine-grained communication with strict topology needs.
- Pipeline parallelism:
  - Splits model stages across groups.
  - Trades bubble management and scheduling complexity for memory/comms balance.
- 3D parallelism:
  - Combines data + tensor + pipeline dimensions.
  - Mapping rank groups to physical locality is mandatory for efficiency.
- ZeRO family:
  - Reduces per-rank memory footprint by sharding optimizer state/gradients/parameters.
  - Increases communication volume and sensitivity to network quality.

### Fault tolerance mechanics
Long jobs require planned failure handling.

- Full checkpoints:
  - Safe and straightforward.
  - Large write bursts can stall training if storage is undersized.
- Incremental/sharded checkpoints:
  - Lower write amplification with higher complexity.
- Elastic recovery:
  - Runtime adjusts workers and resumes from checkpoint.
  - Practical only if framework and training graph support it.

Checkpoint interval should be tuned using:

- Mean time between interruption at job scale.
- Checkpoint write duration.
- Tolerable recompute budget.

### GPUDirect pathways
- GPUDirect RDMA:
  - NIC DMA into GPU memory for communication path efficiency.
- GPUDirect Storage (GDS):
  - Storage DMA path targeting GPU memory buffers.
  - Reduces host CPU/DRAM copies for suitable I/O patterns.

These features are not purely software toggles; they depend on hardware topology, driver/CUDA stack, and filesystem/storage support.

### Node health and error taxonomy
- XID signals:
  - Repeated severe codes (for example bus/offline class failures) indicate replacement candidates.
- ECC patterns:
  - Rising correctable error trends can predict future hard failures.
- NVLink path degradation:
  - Reduced lane health can silently degrade collective performance.

## Operational Relevance
- Training efficiency is cost efficiency:
  - A 10% step-time improvement on large clusters translates to major GPU-hour savings.
- Failure policy is product velocity:
  - Poor restart/checkpoint design causes lost days of compute.
- Topology-aware scheduling is not optional:
  - Wrong placement can waste premium network and accelerator investment.
- Health gating preserves cluster-wide productivity:
  - Draining marginal nodes early avoids repeated large-job failures.

Practical baseline command set:

```bash
# NCCL bandwidth/latency sanity
all_reduce_perf -b 8M -e 2G -f 2 -g 1

# GPU health and topology
nvidia-smi topo -m
nvidia-smi nvlink --status
nvidia-smi -q -d ECC,PERFORMANCE,TEMPERATURE

# DCGM diagnostics
dcgmi discovery -l
dcgmi diag -r 1
```

## Debugging / Failure Scenarios
### Scenario: low MFU with high GPU util and healthy raw network benchmark
Likely bottleneck candidates:

- Kernel-level memory bandwidth limitations.
- Inefficient operator fusion/launch overhead.
- Data loader stalls masked by asynchronous queues.

Approach:

1. Compare per-step breakdown (compute vs comm vs input wait).
2. Profile kernels for occupancy and memory boundness.
3. Correlate host-side input pipeline latency with step jitter.

### Scenario: intermittent collective hangs
Potential causes:

- One unhealthy rank/node/NIC.
- Fabric transient causing stalled progress.
- Mismatched NCCL env/interface selection.

Approach:

1. Enable targeted NCCL debug for failing runs.
2. Identify rank where progress stops.
3. Validate NIC and GPU health on that node.
4. Re-run reduced-size communicator tests isolating suspect paths.

### Scenario: checkpoints pause training too long
Potential causes:

- Shared filesystem write bandwidth ceiling.
- Metadata bottlenecks from file layout.
- Synchronous checkpoint cadence across many jobs.

Approach:

1. Measure checkpoint throughput vs expected payload.
2. Move to sharded/distributed checkpoint format.
3. Stagger checkpoint windows across jobs.
4. Stage to local NVMe then asynchronously offload if needed.

### Scenario: recurrent node-caused aborts at scale
Approach:

1. Rank nodes by incident frequency (XID, ECC DBE, link resets).
2. Auto-drain high-risk nodes.
3. Require deep diag before return to service.
4. Track failure-adjusted delivered GPU-hours by node cohort.

### Scenario: 64-node jobs are slower than 32-node jobs by more than scaling alone explains
Likely causes:

- oversubscription or poor rack-to-rack placement
- one rack or uplink cohort underperforming
- new nodes with weaker NIC, PCIe, or thermal behavior joining the communicator

First checks:

1. compare `ibstat` and `perfquery` output across the slow cohort
2. compare step-time spread by rack
3. verify the scheduler is keeping locality-sensitive jobs inside the intended placement domain when possible

## Observability
Collect metrics at three scopes.

### Per GPU
- SM utilization, memory utilization.
- HBM usage and bandwidth indicators.
- Power, thermal headroom, throttle reasons.
- ECC counters and XID-derived fault events.

### Per node
- Step-time contribution and straggler score.
- NIC throughput, retransmits/errors, queue drops.
- NVLink status and link error counters.
- Data loader/input wait time.

### Per job/cluster
- MFU trend and distribution.
- Collective time fraction per iteration.
- Checkpoint duration percentiles and failure rate.
- Restart count, lost-work estimate, time-to-recovery.

Useful derived indicators:

- Communication efficiency: achieved collective bandwidth / expected path bandwidth.
- Straggler amplification: p99 step time / median step time.
- Failure-adjusted productivity: delivered vs allocated GPU-hours.

## References
- NVIDIA NCCL Documentation: https://docs.nvidia.com/deeplearning/nccl/
- NVIDIA DGX and HGX architecture guides.
- Narayanan et al. "Efficient Large-Scale Language Model Training on GPU Clusters Using Megatron-LM".
- Rajbhandari et al. "ZeRO: Memory Optimizations Toward Training Trillion Parameter Models".
- DeepSpeed documentation: https://www.deepspeed.ai/
- GPUDirect RDMA documentation: https://docs.nvidia.com/cuda/gpudirect-rdma/
- GPUDirect Storage documentation: https://docs.nvidia.com/gpudirect-storage/
- DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/
- `nccl-tests` repository: https://github.com/NVIDIA/nccl-tests
- PyTorch Distributed documentation: https://pytorch.org/docs/stable/distributed.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from NCCL bandwidth/latency sanity on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where NCCL bandwidth/latency sanity is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where NCCL bandwidth/latency sanity is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
