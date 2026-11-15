---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/gpu-architecture.md
---

# CUDA Execution and Memory Model

## Key Questions
1. What CUDA runtime behaviors actually matter to operators and performance engineers?
2. Why do streams, default-stream semantics, and implicit synchronization create surprising stalls?
3. When is a workload limited by launch overhead, device memory traffic, or synchronization boundaries?
4. What is the operational difference between pageable memory, pinned memory, and device memory?
5. Why do host-to-device transfers sometimes dominate even when kernels look healthy?
6. Which synchronization mistakes cause "GPU busy but no forward progress" symptoms?
7. How do BAR1, peer access, and pinned host memory show up in real incidents?
8. What should you inspect first when CUDA work appears serialized unexpectedly?

## Mental Model
CUDA is a host-driven execution system over device-resident work queues.

The important operational boundaries are:

- kernel launch from host to device
- host/device memory movement
- stream ordering and synchronization
- memory visibility between producer and consumer work

Most real issues are not "the kernel is mathematically wrong." They are queueing, synchronization, and data-movement problems that turn theoretically parallel work into serialized execution.

## Control Flow / Architecture
### Basic CUDA work path
1. Host runtime allocates host and device memory.
2. Host enqueues memory copies or kernels onto one or more streams.
3. GPU schedules blocks from ready kernels.
4. Completion or explicit synchronization makes results visible to later work.
5. Host inspects status, launches more work, or tears resources down.

### Main memory domains
- pageable host memory
- pinned host memory
- device memory
- peer memory on another GPU

### Main ordering domains
- per-stream ordering
- explicit event dependencies
- host-side synchronization

## Internal Mechanics
### Streams and ordering
Operations in one stream execute in order. Operations in different streams may overlap if:

- there are no dependency edges
- copy engines and compute engines are both available
- memory resources allow it

The default stream deserves special suspicion. Depending on how it is used, it can introduce implicit synchronization that quietly serializes unrelated work.

Two operator-relevant questions:

- is work being submitted to one stream when the design assumes many?
- did a framework or helper library accidentally place copies on the legacy default stream?

If the answer to either is yes, the symptom is often low effective GPU utilization with visible idle gaps between otherwise healthy kernels.

### Launch overhead
CUDA launch is not free. Tiny kernels or fragmented workloads can become launch-bound:

- host thread spends time enqueueing work
- device work is too small to amortize scheduling cost
- profiler shows many tiny kernels separated by gaps
- modern datacenter GPUs commonly see kernel-launch overhead in the `~5-10 us` class; once kernels get close to that duration, dispatch overhead becomes part of the bottleneck rather than background noise.

This matters in inference loops, control kernels, and fragmented preprocessing pipelines.

Launch-bound behavior often shows up as:

- one CPU thread pegged while GPUs are only partly busy
- many short kernels with poor overlap
- framework traces dominated by dispatch and synchronization instead of device work

### Pageable versus pinned host memory
Pinned host memory exists so DMA engines can move data predictably between host and device.

Operational implications:

- pageable memory often means extra copies or lower transfer efficiency
- pinned memory improves transfer behavior but increases pressure on host memory and OS limits
- on PCIe Gen4 x16, a healthy pinned-memory host-to-device path often lands in the `~25 GB/s` practical class; significantly below that is a signal to inspect staging, NUMA locality, and link negotiation.
- too much pinned memory can create its own system-level problems

Pinned memory is an operational resource, not just an optimization. When too much is pinned:

- the kernel has less reclaimable memory
- allocator churn rises
- other host services can become the bottleneck
- container or cgroup memory policy can behave unexpectedly

### Memory visibility and synchronization
CUDA work is asynchronous by default. That is good for performance and dangerous for debugging.

Symptoms of bad synchronization:

- host reads stale results
- one stream depends on another without an event edge
- copies and kernels appear serialized even though different streams exist

High-signal implicit synchronization points include:

- host reads from device-backed tensors before stream completion
- pageable-memory transfers
- some library calls that force device-wide progress checks
- broad synchronization calls such as `cudaDeviceSynchronize`
- seemingly harmless `cudaStreamSynchronize()` calls inserted in a hot loop, which can serialize a long async pipeline that was supposed to overlap copies and compute

### Peer access and BAR1
Peer access and BAR1 mapping matter when:

- GPUs communicate directly
- NICs or peers access GPU memory
- GPUDirect-style paths are expected

If the topology or driver path is wrong, the system may silently fall back to slower copies or fail to expose the expected direct path.

### Host/device movement and staging boundaries
For operators, the important distinction is not every CUDA memory API. It is whether the path is:

- direct device-to-device
- host staged through pinned memory
- host staged through pageable memory

Each step up that ladder adds latency, host CPU cost, and queueing risk. A data path that stages through host memory can still "work" while collapsing batch throughput or decode latency.

### Managed memory and page migration
Managed memory can simplify programming but introduces an additional operational question: when and where are pages migrating?

If a workload faults managed pages across the host/device boundary in the hot path, the visible symptom is often:

- irregular latency spikes
- low achieved bandwidth with no obvious link fault
- profiler traces full of page migration activity instead of useful compute

This is why managed memory should be treated as an explicit performance choice, not an invisible convenience, in production inference and training systems.

## Operational Relevance
- Many "GPU performance" incidents are really stream-ordering or host/device transfer incidents.
- Pinned memory and stream design are part of infrastructure performance, not only kernel engineering.
- Understanding what should overlap is often enough to find the first bad bottleneck.
- The first useful question in many CUDA incidents is "what is forcing synchronization?" rather than "which kernel is slow?"
- CUDA runtime behavior often explains cross-layer symptoms that appear in schedulers, model servers, or distributed runtimes.

## Debugging / Failure Scenarios
### Scenario: kernels look small and GPU has gaps between them
Check for launch-bound execution, host-side enqueue bottlenecks, and excessive fragmentation.

### Scenario: copies and kernels should overlap but do not
Check:

- default-stream usage
- missing nonblocking streams
- pageable instead of pinned host memory
- hidden synchronization calls

Tools:

- Nsight Systems for timeline overlap
- framework profiler traces
- host CPU flame graphs for enqueue bottlenecks

Useful first command:

```bash
nsys profile --trace=cuda,nvtx,osrt -o cuda-timeline <workload>
```

Look for repeated launch gaps, long copy bars, and sync points that flatten intended overlap.

### Scenario: multi-GPU data path is slower than expected
Check peer access, topology, and whether the path is really direct or staging through host memory.

### Scenario: latency spikes appear only under load
Check for:

- managed-memory migration
- pinned-memory pressure on the host
- copy-engine oversubscription
- one stream carrying both data movement and compute dependencies

## Observability
- host-to-device and device-to-host transfer time
- kernel launch rate and average kernel duration
- stream concurrency in Nsight Systems
- pinned host memory usage
- BAR1 and peer-mapping visibility where relevant
- CPU submit-thread utilization
- per-request prefill versus decode timing where inference servers expose it
- unified-memory migration counters if managed memory is present

## References
- CUDA Programming Guide: https://docs.nvidia.com/cuda/cuda-programming-guide/index.html
- CUDA GPUDirect RDMA docs: https://docs.nvidia.com/cuda/archive/12.6.3/gpudirect-rdma/index.html
- NVIDIA GPUDirect RDMA user manual: https://docs.nvidia.com/networking/display/gpudirectrdmav18

## Labs
- [mfu-roofline-lab.md](../ml-systems/labs/mfu-roofline-lab.md)
- [gpu-node-health-synthesis-drill.md](../compute-platforms/labs/gpu-node-health-synthesis-drill.md)
