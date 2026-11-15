---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/collective-communication.md
  - networking/rdma-and-hpc-fabric.md
---

# UCX, GPUDirect, and Userspace Communications

## Key Questions
1. What problem does UCX solve in a GPU/HPC communication stack?
2. How do UCX transport selection and device selection affect real-world performance?
3. When does GPUDirect RDMA actually apply, and what topology assumptions must hold?
4. Why do userspace communication stacks fail in ways that look like generic application hangs?
5. Which UCX settings are high signal during debugging?
6. How do multi-rail, NUMA, and GPU/NIC locality interact?
7. When should operators suspect the communication substrate rather than the model framework?
8. What is the fastest way to confirm which transport path UCX chose?

## Mental Model
UCX is a communication substrate that selects and composes transports across host memory, GPU memory, shared memory, and RDMA-capable networks.

Its operational value is that it can use the best available path automatically, but that same flexibility means:

- the chosen path may not be the one you assumed
- topology and device selection matter
- debugging starts with "what transport did it really use?"

GPUDirect RDMA matters because it removes unnecessary host staging when NICs and GPUs can communicate directly. If the topology or software path does not support it, the system often falls back to slower behavior rather than failing loudly.

## Control Flow / Architecture
### Communication path selection
1. UCX inspects devices, transports, and memory types.
2. It selects transports and devices based on capability and locality.
3. Endpoints are created over the chosen transports.
4. Transfers progress through the selected path: shared memory, sockets, RDMA, CUDA memory transports, or combinations.

### Main dimensions
- memory type:
  - host versus GPU
- transport:
  - shared memory, TCP, RC, DC, CUDA-related transports
- device locality:
  - NIC, NUMA, GPU adjacency

## Internal Mechanics
### Why UCX matters
UCX sits underneath many higher-level runtimes and MPI stacks. When performance or hangs appear, the application may only see "communication got slow," while the real issue is:

- wrong transport selection
- wrong NIC selected
- weak locality
- missing GPU direct path

Useful timing intuition:

- a healthy GPUDirect RDMA path often lives in the low single-digit microseconds, roughly `~2-5 us` for small transfers on modern fabrics
- a staged path that bounces through host memory can be several times slower, often closer to `~10-15 us` once the extra copy path is included

### Useful UCX controls
High-signal controls and inspection tools include:

- `UCX_TLS`
- `UCX_NET_DEVICES`
- `UCX_RNDV_THRESH`
- `UCX_IB_GPU_DIRECT_RDMA`
- `UCX_LOG_LEVEL`
- `ucx_info -d`
- `ucx_info -c` and `ucx_info -cf`
- `ucx_perftest`
- `lsmod | grep nvidia_peermem`

These are the fastest way to answer what UCX could use versus what it was allowed to use.

The operational goal is not memorizing knobs. It is verifying:

- which transports were eligible
- which transport was chosen
- whether the chosen path matches topology and workload size

### GPUDirect RDMA as an operational path
GPUDirect RDMA is relevant when:

- GPU memory is the source or sink
- RDMA-capable NICs are present
- software stack and driver path support peer access
- GPU/NIC topology is good enough for the direct path to be worthwhile

If not, the stack may end up staging through host memory, increasing latency and reducing effective bandwidth.

Common reasons GPUDirect does not materialize in production:

- GPU and NIC are on poor PCIe roots
- IOMMU or ACS settings block the efficient peer path
- driver or container image drift removed capability
- UCX policy forced a fallback transport
- the `nvidia_peermem` path is absent, so RDMA capability exists in theory but not in the running stack

### Eager versus rendezvous behavior
UCX uses different protocols depending on payload size and transport.

- eager protocols optimize small-message latency
- rendezvous protocols optimize larger transfers by negotiating the data path first

Operationally, this matters because threshold changes can move a workload from:

- low-latency small-message behavior
to
- a path dominated by registration, pinning, and data-movement setup

That is one reason an application can regress after a batch-size or message-size change even when hardware is unchanged.

### Registration and memory costs
Userspace communication stacks pay real setup costs for memory registration and buffer management. Symptoms include:

- throughput cliffs on first use
- uneven latency after allocator churn
- pathological behavior when buffers are constantly recreated instead of reused

These do not look like network errors, but they still live in the communication substrate.

### Multi-rail and locality
UCX can split large transfers across multiple rails. That helps only when:

- the devices are actually good candidates
- locality is acceptable
- the application pattern benefits from striping

Blind multi-rail can create more complexity than benefit on poorly placed devices.

Multi-rail should be treated as a topology decision, not a universal tuning win. Two mediocre rails on bad locality can lose to one well-placed rail.

## Operational Relevance
- UCX is one of the first layers to inspect when communication behavior changes after a hardware, driver, or topology change.
- The chosen transport matters more than the transport you hoped the system was using.
- GPU direct paths should be treated as verified capabilities, not assumptions.
- UCX is often the glue layer that explains why MPI, model runtimes, and distributed frameworks all regress together after the same platform change.

Practical first-check sequence:

```bash
ucx_info -d
ucx_perftest <peer> -t tag_bw
lsmod | grep nvidia_peermem
```

## Debugging / Failure Scenarios
### Scenario: communication slowed down after a node image or driver change
Check whether UCX transport selection changed and whether the GPU-memory path still uses the expected CUDA / RDMA transports.

Concrete failure signature:

- if UCX falls back to `tcp` on nodes that previously used RDMA, expect cluster-wide slowdowns in the `30-50%` range before you see an application-level error.

### Scenario: multi-GPU communication works but is much slower than expected
Check locality, selected NICs, and whether GPUDirect RDMA is really active.

### Scenario: one configuration works on one node shape and not another
Check device names, NUMA locality, and whether the second node shape exposes the same set of UCX-capable transports.

### Scenario: latency is unstable after scaling message size or batch size
Check whether the eager/rendezvous threshold or registration behavior pushed traffic onto a different protocol path.

## Observability
- UCX selected transports and devices
- endpoint configuration logs
- bandwidth and latency from UCX microbenchmarks
- GPU/NIC locality and multi-rail mapping
- transport fallback events in debug logs
- first-transfer versus steady-state latency
- memory-registration and buffer-reuse behavior where the runtime exposes it

## References
- OpenUCX overview: https://openucx.readthedocs.io/en/master/
- OpenUCX FAQ: https://openucx.readthedocs.io/en/master/faq.html
- OpenUCX features: https://openucx.readthedocs.io/en/master/ucx_features.html
- GPUDirect overview: https://developer.nvidia.com/gpudirect
- GPUDirect RDMA docs: https://docs.nvidia.com/cuda/archive/12.6.3/gpudirect-rdma/index.html

## Labs
- [rdma-bandwidth-lab.md](../networking/labs/rdma-bandwidth-lab.md)
- [allreduce-benchmark-lab.md](./labs/allreduce-benchmark-lab.md)
- [gpu-node-health-synthesis-drill.md](./labs/gpu-node-health-synthesis-drill.md)
