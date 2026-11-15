---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - compute-platforms/foundations.md
---

# Collective Communication

## Key Questions
Questions this page equips you to answer:

1. A 256-GPU AllReduce is 10× slower than expected bandwidth would predict. Profiling shows IB is near-idle. What are the possible causes?
2. What is the bus bandwidth reported by NCCLtest and how does it differ from actual per-device bandwidth? Which number reflects the practical training bottleneck?
3. A distributed training job hangs with no error after 2 hours. NCCL logs are silent. What is the most likely cause and how do you confirm it?
4. Why does ring AllReduce scale well with number of nodes (bandwidth), but tree AllReduce have lower latency for small messages?
5. A 2-node, 16-GPU job uses NVLink intra-node and InfiniBand inter-node. Profiling shows AllReduce is inter-node bandwidth-limited. What NCCL parameters and topology changes can improve throughput?
6. One GPU in a 64-GPU job is 20% slower due to thermal throttle. How does this affect AllReduce throughput for all other GPUs?

## Mental Model

Collective communication operations are the synchronization points of distributed training. Every AllReduce is a global barrier: all ranks must participate, and the operation completes at the speed of the slowest participant. This means collective communication is not just a throughput problem — it is a reliability and latency uniformity problem.

Key principle: **collective throughput is bounded by the slowest link in the topology traversed**. NVLink (900 GB/s on H100 NVSwitch) and InfiniBand (200–400 Gbps per port) have orders-of-magnitude different bandwidths. Topology-unaware routing that crosses IB where NVLink is available destroys efficiency.

## Control Flow / Architecture

### Which collective is used where

| Parallelism strategy | Operation | When |
|---|---|---|
| Data Parallel (DDP) | AllReduce | After backward pass — synchronize gradients across replicas |
| FSDP (ZeRO-3) | AllGather | Before each compute unit's forward pass — reconstruct parameters |
| FSDP (ZeRO-3) | ReduceScatter | After backward pass — distribute gradient shards to owning ranks |
| Tensor Parallelism | AllReduce or AllGather+ReduceScatter | Mid-forward and mid-backward — aggregate partial results |
| Pipeline Parallelism | Send/Recv (point-to-point) | Between pipeline stages — pass activations and gradients |
| MoE Expert Parallelism | AllToAll | Route tokens to expert GPUs and return results |

### Operation semantics

- **AllReduce**: each rank contributes a tensor; all ranks receive the reduced (summed) result. Equivalent to Reduce-to-root + Broadcast, but more efficient.
- **AllGather**: each rank contributes a shard; all ranks receive the concatenation of all shards. Communication volume: `N × shard_size` per rank.
- **ReduceScatter**: each rank contributes a full tensor; each rank receives one reduced shard. Inverse of AllGather. AllReduce = ReduceScatter + AllGather.
- **Broadcast**: one root rank sends its tensor to all others.
- **Reduce**: all ranks contribute; only the root rank receives the result.
- **Barrier**: no data movement; all ranks block until all have arrived.
- **AllToAll**: each rank sends a different shard to each other rank. Used in MoE routing.

## Internal Mechanics

### 1. Ring AllReduce algorithm

Ring AllReduce decomposes AllReduce into two phases:

**Phase 1 — ReduceScatter (N-1 steps)**:
- Divide the tensor into N equal chunks (one per rank).
- In each step, rank i sends its chunk to rank (i+1) % N and receives a chunk from rank (i-1) % N.
- After N-1 steps, each rank holds one fully-reduced chunk.
- Each rank sends and receives `data_size / N` bytes per step, for N-1 steps.

**Phase 2 — AllGather (N-1 steps)**:
- Each rank sends its reduced chunk to the next rank.
- After N-1 steps, every rank holds all reduced chunks (= full AllReduce result).
- Same data volume per rank per step as Phase 1.

**Total communication per rank**:
```
2 × (N-1)/N × data_size  →  approaches 2 × data_size as N → ∞
```

**Bandwidth scaling**: ring AllReduce saturates the available bandwidth regardless of N (at large N). Adding more nodes does not reduce per-rank bandwidth — it only increases latency (more steps). This is why ring AllReduce scales well to hundreds of nodes for large gradient tensors.

**Latency scaling**: `O(N)` steps → latency grows linearly with world size. For a 256-rank ring, there are 510 steps. Each step has a latency floor (RDMA RTT ≈ 2–5 µs for IB). For small messages (< 1 MB), this latency accumulates and ring becomes slow.

### 2. Tree-based collectives

**Binomial tree Reduce/Broadcast**: in `log2(N)` steps, the tree doubles the number of ranks that have the result. Each step involves half the remaining ranks. Latency: `O(log N)` vs ring's `O(N)`.

**Recursive halving/doubling AllReduce**: at step k, rank i exchanges data with rank `i XOR 2^k`. After `log2(N)` steps, each rank has the full reduction. Latency: `O(log N)`.

**Bandwidth efficiency tradeoff**:
- Tree AllReduce: `O(log N)` latency, but the root handles all traffic → bandwidth bottleneck at the root.
- Ring AllReduce: `O(N)` latency, but bandwidth is spread evenly → scales to large message sizes.

**When to use which**:
- Small tensors (< 256 KB): tree or recursive halving → lower latency.
- Large tensors (> 1 MB): ring → better bandwidth utilization.
- NCCL selects automatically based on message size and topology.

Operational shortcut:

- if a collective that should stay inside one NVLink domain suddenly behaves like an inter-node operation, expect roughly an order-of-magnitude slowdown before you ever get to model-level optimization.

### 3. NCCL architecture

NCCL (NVIDIA Collective Communications Library) implements GPU-optimized collectives with topology awareness:

**Layers**:
1. **User API**: `ncclAllReduce`, `ncclAllGather`, `ncclReduceScatter` etc. Called from PyTorch `torch.distributed`.
2. **Algorithm selection**: NCCL chooses ring, tree, or CollNet based on message size, topology, and environment variables.
3. **Channel decomposition**: NCCL splits a large tensor across multiple parallel rings (channels) to saturate available bandwidth. Default: 2–4 channels; more for high-bandwidth fabrics.
4. **Transport layer**: selects fastest available transport per communicator pair:
   - **SHM** (shared memory): intra-process or same-host with shared CUDA memory.
   - **P2P** (NVLink / PCIe peer-to-peer): intra-node GPU-to-GPU.
   - **NET** (RDMA via InfiniBand/RoCE): inter-node.
5. **Protocol selection**: `LL` (low latency, 8-byte increments), `LL128` (128-byte), `Simple` (large messages, pipelined).

**Communicator**: a `ncclComm_t` object binds a set of ranks, their topology, and their transport configuration. PyTorch creates one per process group. A misconfigured communicator (wrong rank list, wrong device affinity) produces incorrect topology routing.

**Topology detection**: NCCL reads `/sys/bus/pci/devices/*/resource` and queries `nvidia-smi topo` to map GPU-to-NIC affinity and NVLink connections. Topology is detected at communicator creation time.

### 4. Topology-aware routing

**H100 DGX server (8 GPUs, NVSwitch)**:
- All 8 GPUs are connected via NVSwitch at 900 GB/s bidirectional.
- NVSwitch enables any GPU to communicate with any other GPU at full NVLink speed — not just adjacent pairs.
- Intra-node AllReduce saturates at ~450 GB/s effective bandwidth (bidirectional).

**Multi-node cluster**:
- Inter-node communication goes over InfiniBand (typical: HDR = 200 Gbps, NDR = 400 Gbps per port).
- 1 GPU port × 200 Gbps = 25 GB/s per GPU. Far less than NVLink's 900 GB/s.
- NCCL uses a hybrid approach: intra-node AllReduce over NVLink, then inter-node AllReduce (or ReduceScatter+AllGather) over IB.

**Topology mismatch example**: if TP group spans 2 nodes instead of being contained within one node, TP AllReduces (latency-sensitive, mid-forward) must traverse InfiniBand. This is the primary cause of TP-related MFU degradation at scale.

Useful first diagnostics:

```bash
all_reduce_perf -b 8M -e 1G -f 2 -g 8
NCCL_DEBUG=INFO all_reduce_perf -b 8M -e 1G -f 2 -g 8
```

If the benchmark only reaches roughly half of the expected path bandwidth, validate transport selection and topology before changing training code.

**`nvidia-smi topo -m`**: shows the topology matrix. Values:
- `NV#`: connected via NVLink (# = number of links)
- `PIX`: same PCIe root complex
- `PXB`: different PCIe root complexes, same CPU
- `SYS`: cross-NUMA or cross-CPU
- `PHB`: via CPU/PCIe bridge

### 5. NCCL tuning knobs

| Variable | Effect | When to use |
|---|---|---|
| `NCCL_ALGO=Ring` | Force ring algorithm | Override auto-selection for debugging |
| `NCCL_ALGO=Tree` | Force tree algorithm | Force for small-message latency testing |
| `NCCL_PROTO=Simple` | Force simple protocol (large-message pipelining) | Large tensor AllReduce |
| `NCCL_PROTO=LL` | Force low-latency protocol | Microbenchmark latency |
| `NCCL_NCHANNELS_PER_NET_PEER=4` | Use 4 parallel IB channels per peer | More IB bandwidth saturation |
| `NCCL_IB_HCA=mlx5_0,mlx5_1` | Bind NCCL to specific IB HCAs | Multi-HCA nodes; avoid using wrong NIC |
| `NCCL_IB_GID_INDEX=3` | Set IB GID index for RoCEv2 | Required for RoCEv2 fabrics |
| `NCCL_SOCKET_IFNAME=eth0` | Force specific network interface | Avoid using management NICs |
| `NCCL_DEBUG=INFO` | Enable verbose topology and algorithm logs | Debugging topology issues |
| `NCCL_DEBUG=TRACE` | Maximum verbosity (per-operation) | Diagnosing hangs; produces large logs |
| `NCCL_TIMEOUT=1800` | Kill collectives that run >30 minutes | Prevent indefinite hangs on rank failure |

**NCCLtest bus bandwidth vs actual bandwidth**:
- NCCLtest reports **bus bandwidth** = `data_size × algoBw_factor / time`. The algoBw_factor accounts for the ring algorithm's `2(N-1)/N` factor.
- **Actual per-device bandwidth** = `data_size / time`. This is what training observes.
- For a 256-rank ring: bus bandwidth ≈ actual bandwidth × 255/256 ≈ actual bandwidth.
- Bus bandwidth is the relevant metric for comparing against hardware peak; actual bandwidth is the relevant metric for estimating gradient sync time.

### 6. Collective failure modes

**Rank failure (process crash)**:
- All remaining ranks block at the next collective indefinitely.
- NCCL default: no timeout, no error — the job appears hung.
- Fix: set `NCCL_TIMEOUT=1800`; use a watchdog process that kills the job if the barrier is not crossed within N seconds.

**NCCL hang diagnosis checklist**:
1. `NCCL_DEBUG=INFO` — check if all ranks reached the collective (log shows "ncclAllReduce" on all ranks before the hang).
2. `ps aux | grep python` on each node — confirm all ranks are alive.
3. `nvidia-smi` on each node — check GPU utilization; a rank doing infinite compute (not stuck at barrier) may be the straggler.
4. Check IB link status: `ibstat` — look for port state "Active". A failed link leaves the collective waiting for RDMA completion.
5. `strace -p <pid>` — if stuck in a kernel call, identify which syscall.

**Network partition during AllReduce**:
- One IB link fails mid-operation.
- NCCL RDMA send/recv does not complete.
- Job hangs at the barrier. No error message unless timeout is configured.
- Detection: IB port counters — `perfquery -x 0 <port>` shows symbol errors and link-down events.

**Thermal throttle straggler**:
- One GPU at 80% clock speed due to thermal throttle.
- AllReduce waits for the slowest rank — the throttled GPU.
- Effect: all N GPUs wait for the 20% slowdown. If AllReduce is 15% of step time, the job is now 15% × 20% = 3% slower overall. If AllReduce is 50% of step time, the job is 10% slower.
- Detection: per-rank step time histogram; the throttled rank consistently shows higher barrier wait time. `nvidia-smi -q -d PERFORMANCE` shows thermal throttle status.

**NCCL OOM**:
- NCCL allocates pinned host memory for communication buffers.
- If host DRAM is full, pinned memory allocation fails.
- Error: `NCCL WARN Cuda failure 'out of memory'` or `NCCL WARN Failed to pin host memory`.
- Fix: reduce `NCCL_BUFFSIZE` (default 4 MB per channel × channels × peers), or free host memory.

### 7. Non-blocking and overlapped communication

**DDP bucket AllReduce**:
PyTorch DDP fires AllReduce per bucket as gradients fill during the backward pass. With default 25 MB buckets and a model with gradients computed last-layer-first:
- Bucket 0 (last layers) fills first → AllReduce fires.
- While AllReduce for bucket 0 is in flight, backward continues computing gradients for earlier layers.
- Bucket 1 fills → AllReduce fires for bucket 1.
- Overlap: AllReduce of bucket i runs concurrently with backward pass of earlier layers.

**Overlap quality measurement** (PyTorch Profiler):
- Good: NCCL kernel timeline runs concurrently with CUDA compute kernels. `allreduce_time / step_time < 0.15`.
- Bad: NCCL events appear as gaps in the compute timeline. The CPU is blocking on the NCCL operation.
- Common cause of poor overlap: `bucket_cap_mb` set too large (one huge AllReduce at end of backward — no overlap possible). Fix: reduce `bucket_cap_mb` to 5–10 MB.

**FSDP overlap**:
- Forward: AllGather for the next unit begins while the current unit's forward computes.
- Backward: ReduceScatter for the current unit fires while the previous unit's backward computes.
- Requires the FSDP unit ordering to be known in advance — the default transformer wrap policy handles this correctly.

**Why overlap is limited when all gradients are ready**:
With gradient accumulation, gradients are not synchronized until the last micro-batch. By that point, the entire backward pass is complete — there is no compute left to overlap with the AllReduce. This is why gradient accumulation with FSDP requires `model.no_sync()` during accumulation steps: redundant AllReduces would fire on every micro-batch without it, with no overlap benefit.

## Operational Relevance

- **Set `NCCL_TIMEOUT`**: never run production training without a collective timeout. Indefinite hangs on rank failure are the default NCCL behavior.
- **Benchmark with NCCLtest before training**: run `all_reduce_perf` and `all_gather_perf` at the planned tensor sizes and world size before launching a training run. Baseline bandwidth deviations > 20% from peak indicate topology or configuration issues.
- **Keep TP within a single NVLink domain**: tensor parallel AllReduces are latency-sensitive. Spanning an NVSwitch boundary (intra-node) is acceptable; spanning InfiniBand (inter-node) degrades MFU significantly.
- **Monitor per-rank barrier time**: log the standard deviation of time-at-barrier across ranks. A single rank consistently 10%+ above mean is a straggler — investigate before it compounds.
- **Alert on IB port errors**: a single symbol error per minute is normal. Multiple errors per second preceding a training hang indicates imminent link failure.
- **Use topology-specific baselines**: intra-node and inter-node collective timing should each have their own expected ranges. A healthy intra-node `1 GB` AllReduce and a healthy cross-node `1 GB` AllReduce are not supposed to look similar.

## Debugging / Failure Scenarios

### Scenario: 256-GPU AllReduce 10× slower than expected, IB near-idle

IB near-idle but AllReduce is slow means data is not reaching the IB layer:

1. Check if NVLink is being used for intra-node communication and IB for inter-node. With `NCCL_DEBUG=INFO`, look for `NCCL INFO Channel 0 : 0[0] -> 1[0] via P2P/IPC` (NVLink) vs `NCCL INFO Channel 0 : 0[0] -> 8[0] via NET/IB` (IB).
2. Check if NCCL has fallen back to SHM or socket transport instead of RDMA. Fallback happens if IB devices are not detected: `NCCL_DEBUG=INFO | grep -i "transport\|NET"`.
3. Check if `NCCL_IB_HCA` is binding to the correct HCA. On multi-HCA nodes, NCCL may select a management NIC.
4. Check if `NCCL_IB_GID_INDEX` is set correctly for RoCEv2 fabrics.
5. Run `all_reduce_perf -b 1G -e 1G -f 2 -g 8 -n 20` locally (intra-node) and compare. If intra-node is also slow, the issue is NVLink topology, not IB.

### Scenario: Training job hangs after 2 hours, NCCL logs silent

Silent hang = rank failure without timeout configured. Steps:

1. Check process count: `ps aux | grep python` on each node. Count matches world size?
2. Check GPU status: `nvidia-smi` on each node. One GPU showing 0% utilization while others show 100% is the failed/straggler rank.
3. Enable `NCCL_TIMEOUT=300` and relaunch. The job will now crash with a timeout error identifying which rank hung.
4. Check system logs: `dmesg | tail -50` for OOM kills, GPU resets (XID errors), or NFS mount failures (hung data loader).
5. Check NCCL communicator health: `NCCL_DEBUG=WARN` shows warnings before failure that may identify the root cause.

### Scenario: AllReduce throughput degraded after adding 2 nodes

Adding nodes changed the communicator topology. Steps:

1. Run NCCLtest at new world size: `all_reduce_perf -b 1G -e 1G -f 2 -g {world_size} -n 20`. Compare bus bandwidth to previous measurement.
2. Check if the new nodes have IB links at different speeds: `ibstat` — port speed should be uniform.
3. Check if the ring topology now crosses more network hops due to node placement: `NCCL_DEBUG=INFO | grep "Channel"`.
4. Check if the new nodes' GPUs have different PCIe topology (GPU and NIC on different root complexes): `nvidia-smi topo -m`.

## Observability

- **AllReduce bus bandwidth**: run `all_reduce_perf` weekly as a health check; alert on > 10% degradation from baseline.
- **Per-step AllReduce time**: `allreduce_ms / step_ms` from PyTorch Profiler NCCL trace; alert if > 0.30 (communication becoming a bottleneck).
- **Per-rank barrier time variance**: standard deviation of barrier arrival times; alert on any rank > 20% above mean.
- **IB port error counters**: `perfquery` on all IB ports; alert on error rate increase.
- **NCCL timeout events**: log and alert on any collective timeout — indicates a rank or link failure.
- **NVLink error counters**: `nvidia-smi nvlink -e` on all nodes; link errors predict imminent NVLink degradation.

## References
- NCCL documentation (docs.nvidia.com/deeplearning/nccl).
- Patarasuk & Yuan. "Bandwidth Optimal All-reduce Algorithms for Clusters of Workstations". 2009.
- Li et al. "PyTorch Distributed: Experiences on Accelerating Data Parallel Training". MLSys 2020.
- MPI standard AllReduce specification (mpich.org).
- NVIDIA NCCLtest documentation and benchmarks.
- Thakur et al. "Optimization of Collective Communication Operations in MPICH". 2005.

## Labs
- [allreduce-benchmark-lab.md](labs/allreduce-benchmark-lab.md)
- [nccl-hang-drill.md](labs/nccl-hang-drill.md)
- [gpu-node-health-synthesis-drill.md](labs/gpu-node-health-synthesis-drill.md)

Related pages:
- [nccl-topology-and-failure-modes.md](./nccl-topology-and-failure-modes.md)
- [ucx-gpudirect-and-userspace-comms.md](./ucx-gpudirect-and-userspace-comms.md)

Relevant lab: `allreduce-benchmark-lab.md` — run NCCLtest at varying world sizes and tensor sizes; plot bandwidth vs message size to observe the ring vs tree transition.
