---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/collective-communication.md
  - hardware/gpu-architecture.md
---

# NCCL Topology and Failure Modes

## Key Questions
1. Why does NCCL performance depend as much on topology as on raw link speed?
2. Which NCCL environment variables matter in real troubleshooting, and which should stay temporary?
3. How do topology misreads create silent bandwidth collapse?
4. What failure chain turns one bad link, rank, or NIC into a collective hang?
5. When does NCCL use NVLink, SHM, sockets, or RDMA paths?
6. Why can inter-node transport be healthy while NCCL still underperforms?
7. What should operators check before blaming "NCCL" in the abstract?
8. How do communicator setup, topology XML, and transport choice affect production behavior?

## Mental Model
NCCL is a topology-aware collective layer over multiple transport options.

It is trying to map each communicator onto:

- intra-node GPU paths
- shared-memory or peer-to-peer paths
- inter-node network paths

Collective behavior is bounded by the slowest path that the chosen graph must traverse. That is why NCCL incidents often start as topology, device-selection, or path-selection incidents rather than library bugs.

## Control Flow / Architecture
### NCCL setup path
1. Ranks form a communicator.
2. NCCL discovers devices and topology.
3. Algorithms and protocols are selected for the message size and graph.
4. Channels are built over the chosen transport paths.
5. Collective operations execute repeatedly on that plan.

### Main transport classes
- P2P or NVLink for fast intra-node GPU paths
- SHM for some local host-mediated paths
- NET for socket or RDMA-backed inter-node paths

### Calibration points that matter in practice
Order-of-magnitude timing anchors keep topology discussions honest:

- On a healthy `8`-GPU H100-class NVSwitch node, a `1 GB` AllReduce is often in the low single-digit millisecond range, roughly `~1.5 ms` rather than tens of milliseconds.
- The same `1 GB` operation across nodes on a healthy `400 Gbps`-class fabric often lands closer to `~15-25 ms`, which is why one unexpected inter-node hop can dominate step time.
- If logs show `NET/Socket` where you expected `NET/IB`, assume you are in the wrong performance regime until proven otherwise.

## Internal Mechanics
### Topology sensitivity
NCCL does not only need bandwidth. It needs the right device adjacency:

- GPU-to-GPU locality
- GPU-to-NIC locality
- multi-NIC mapping
- inter-node path symmetry

Misplaced NIC affinity or asymmetric topology can cut effective collective bandwidth dramatically even if all devices are technically alive.

### Useful environment variables
High-signal variables include:

- `NCCL_DEBUG`
- `NCCL_DEBUG_SUBSYS`
- `NCCL_TOPO_DUMP_FILE`
- `NCCL_SOCKET_IFNAME`
- `NCCL_IB_HCA`
- `NCCL_IB_GID_INDEX`
- `NCCL_NET_GDR_LEVEL`
- `NCCL_ALGO`
- `NCCL_PROTO`
- `NCCL_ASYNC_ERROR_HANDLING`
- `NCCL_TIMEOUT`

These are powerful and easy to misuse. Most should be treated as debugging or deployment-specific controls, not permanent blanket defaults.

Useful discipline:

- use `NCCL_DEBUG=INFO` or `TRACE` only long enough to identify path choice
- dump topology when the hardware shape is in doubt
- pin interfaces or HCAs only when automatic selection is proven wrong
- avoid cargo-culting algorithm overrides into production defaults

Fastest first-check commands:

```bash
NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH \
all_reduce_perf -b 1G -e 1G -f 2 -g 8

nvidia-smi topo -m
```

### Hangs and silent stalls
A rank failure, stuck network completion, or broken path can leave all other ranks waiting at the next collective. Without timeouts and enough logging, this looks like "training froze for no reason."

In practice, NCCL hangs usually reduce to one of four classes:

- one rank never entered the collective
- one rank entered late because compute or data loading stalled
- transport progress stopped on one path
- communicator setup made a bad path choice and the collective is crawling rather than truly dead

### Performance collapse patterns
Common causes:

- wrong NIC selected
- wrong interface selected
- socket fallback instead of RDMA
- topology graph that crosses slower links than expected
- one slow or unhealthy rank forcing the collective tail

Another common case is protocol mismatch. Small-message latency and large-message bandwidth behave differently depending on `LL`, `LL128`, and `Simple` protocol choice. If message size distribution changes, the "same" job can suddenly move into a worse regime without any hardware failure.

### Topology checks that pay off quickly
Before chasing framework bugs, confirm:

- `nvidia-smi topo -m`
- GPU to NIC affinity for each rank
- selected interface and HCA from NCCL logs
- whether traffic is using RDMA, sockets, or a mixed path
- whether a single GPU, NIC, or link is visibly slower than peers

If those do not line up with the mental model of the job, the rest of the stack is usually downstream of that mismatch.

## Operational Relevance
- NCCL health depends on topology hygiene, not just package version.
- Good baseline tests before large jobs save far more time than after-the-fact guesswork.
- Operators need a shortlist of variables, logs, and topology checks that explain path choice fast.
- A single straggling rank can degrade an entire job without triggering an obvious fault, so fleet health and collective health have to be reasoned about together.

## Debugging / Failure Scenarios
### Scenario: collective bandwidth is far below expectation
Check:

- actual selected transport
- GPU/NIC locality
- communicator topology logs
- whether traffic fell back to sockets or the wrong HCA

Then compare single-node and multi-node baselines. If intra-node bandwidth is healthy and inter-node bandwidth is not, suspect NIC or fabric path selection before touching model code.

Concrete failure signature:

- `all_reduce_perf` delivering roughly half the expected bandwidth while NCCL logs show `NET/Socket` or the wrong HCA is usually a transport-selection problem, not a model-framework problem.

### Scenario: job hangs with no obvious error
Check:

- rank liveness
- NCCL timeout behavior
- network-link health
- whether all ranks actually entered the collective

If one rank is stuck in a dataloader or host-side pre-processing path, the collective symptom appears in NCCL even though the root cause is outside NCCL.

### Scenario: adding nodes worsened performance disproportionately
Check whether the new communicator graph is traversing slower or more asymmetric paths than before.

### Scenario: performance regressed after a driver or container update
Check whether:

- communicator initialization changed
- NCCL or CUDA path selection changed
- GPUDirect or RDMA capability disappeared
- interface naming or HCA enumeration changed inside the runtime environment

## Observability
- communicator setup logs
- selected transport and interface
- collective bandwidth from baseline tests
- per-rank barrier or collective timing skew
- timeout count and hang diagnostics
- per-rank step-time spread
- NCCL topology dump artifacts for known-good node shapes
- fabric counters aligned with collective slowdowns

High-signal thresholds:

- treat `>20%` degradation from a known-good `all_reduce_perf` baseline as a topology or transport incident until disproven
- treat any unexpected `NET/Socket` fallback on RDMA-capable clusters as immediately actionable

## References
- NCCL user guide: https://docs.nvidia.com/deeplearning/nccl/index.html
- NCCL environment variables: https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/env.html
- NCCL troubleshooting: https://docs.nvidia.com/deeplearning/nccl/user-guide/docs/troubleshooting.html

## Labs
- [allreduce-benchmark-lab.md](./labs/allreduce-benchmark-lab.md)
- [nccl-hang-drill.md](./labs/nccl-hang-drill.md)
- [gpu-node-health-synthesis-drill.md](./labs/gpu-node-health-synthesis-drill.md)
