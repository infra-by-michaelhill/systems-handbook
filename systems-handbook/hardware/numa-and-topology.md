---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - hardware/foundations.md
---

# NUMA and Topology

## Key Questions
Questions this page equips you to answer:

1. Why can a two-socket server show high CPU utilization but poor throughput when thread pinning is absent?
2. How do you quantify the latency penalty of local vs 1-hop vs 2-hop NUMA memory access on your platform?
3. AMD EPYC reports multiple NUMA nodes per socket: what does NPS mode change, and when should you choose NPS1 vs NPS4?
4. A process has high `numa_miss` despite low CPU usage. What placement mistake is most likely?
5. How do you determine which GPUs and NICs are local to which NUMA nodes, and why does this affect model load and DMA throughput?
6. Why does first-touch initialization frequently decide runtime performance for large arrays?
7. When does `numactl --interleave=all` help, and when does it make latency worse?
8. How do cgroup cpuset, Kubernetes Topology Manager, and VM vNUMA interact with physical topology?
9. Why can remote memory traffic reduce both latency and bandwidth under contention?
10. What is the minimum topology evidence you need before blaming scheduler or kernel regressions?

## Mental Model
NUMA turns one large memory system into multiple local memory domains connected by an inter-socket fabric.

- Benefit: aggregate memory bandwidth scales with sockets/controllers.
- Cost: memory access time is non-uniform; remote accesses are slower and consume interconnect bandwidth.

At scale, performance depends less on average CPU utilization and more on placement quality:

1. thread-to-core placement
2. memory page placement
3. device (GPU/NIC) proximity
4. communication path hop count

## Control Flow / Architecture
Memory access path in a NUMA server:

1. Thread runs on a core in NUMA node A.
2. Load misses private/shared caches and goes to memory controller path.
3. If target page is local to node A: served by local memory controller.
4. If page belongs to node B: request traverses UPI (Intel) or Infinity Fabric (AMD) to remote controller.
5. Data returns over same fabric, consuming shared interconnect bandwidth.

Performance consequence:

- remote access adds latency and fabric contention
- high remote rates can degrade both local and remote workloads simultaneously

## Internal Mechanics
### 1) UMA vs NUMA
UMA (Uniform Memory Access):

- all CPUs see approximately equal memory latency
- simpler programming model
- poor scalability beyond limited socket/controller designs

NUMA (Non-Uniform Memory Access):

- each socket (or sub-socket partition) has local memory
- remote memory is reachable via interconnect (Intel UPI, AMD Infinity Fabric)
- bandwidth scales by adding controllers/channels per socket, but access latency becomes non-uniform

Representative latency classes (platform dependent):

- local: ~80 ns class
- 1-hop remote: ~130-200 ns class
- 2-hop remote: ~200-350 ns class

### 2) NUMA topology in modern servers
Common layouts:

- 2-socket: typically two NUMA nodes, one inter-socket hop.
- 4-socket: topology may be mesh/ring-like; some socket pairs are farther (2-hop equivalents).

AMD EPYC specifics:

- chiplet architecture (multiple CCDs and I/O die) introduces locality domains even within one physical socket.
- BIOS NPS (NUMA Nodes Per Socket) modes expose different NUMA granularity:
  - NPS1: one NUMA node per socket
  - NPS4: four NUMA nodes per socket (finer locality, more complexity)
- on EPYC-class systems, "remote" does not always mean cross-socket; an intra-socket remote access can still land around the `~110-140 ns` class and be meaningfully slower than truly local DRAM.

NPS tradeoff:

- higher NPS can improve locality control for tuned workloads
- but increases placement complexity and can hurt generic schedulers if not NUMA-aware

### 3) Topology inspection tools
Primary inspection commands:

```bash
lstopo
numactl --hardware
lscpu
numastat
cat /proc/buddyinfo
ls -d /sys/devices/system/node/node*
cat /sys/devices/system/node/node*/distance
```

What each provides:

- `lstopo` (hwloc): sockets, NUMA nodes, core/thread layout, caches, PCIe tree, GPUs/NICs.
- `numactl --hardware`: node memory sizes and distance matrix.
- `lscpu`: sockets/cores/threads and NUMA summary.
- `/sys/devices/system/node/nodeN/`: per-node CPU lists, meminfo, distance.
- `/proc/buddyinfo`: allocator free blocks by zone/order (helps explain locality fragmentation).
- `numastat`: per-node allocation and miss counters (`numa_miss`, `numa_foreign`, etc.).

### 4) NUMA effects on performance
Latency:

- each remote hop adds fabric transit and queueing delays.
- repeated remote accesses in pointer-heavy paths compound quickly.

Bandwidth:

- remote reads/writes consume shared interconnect bandwidth.
- high concurrency can saturate fabric links and reduce effective memory throughput.

Coherence traffic:

- cache-line ownership transfers across sockets travel over same interconnect fabric.
- false sharing across sockets is especially expensive.

NUMA miss signal:

- rising `numa_miss` in `numastat` indicates memory allocated away from consuming CPU/node.
- if a supposedly node-local workload shows more than roughly `~30%` remote allocations or `numa_miss` keeps climbing under steady placement, locality has become a first-order performance problem.

### 5) CPU and memory affinity
Core controls:

```bash
numactl --cpunodebind=N --membind=N ./app
numactl --preferred=N ./app
taskset -c 0-7 ./app
```

Semantics:

- `--cpunodebind + --membind`: hard bind CPU and memory to one node.
- `--preferred`: prefer node, allow fallback.
- `taskset`: CPU affinity only; memory may still be remote.

Programmatic APIs:

- `mbind(2)` for VMA-level policy
- `set_mempolicy(2)` for process-level policy

Scheduler/orchestrator controls:

- cpuset cgroup restricts allowed CPUs and memory nodes.
- used by Kubernetes CPU Manager, Slurm, and container runtimes for placement guarantees.

### 6) NUMA-aware allocation strategies
First-touch (Linux default):

- page is allocated on node where first write occurs.

Implication:

- initialization thread often determines memory ownership.
- if another node's threads later process data, every access may become remote.

Common fix:

- parallel initialize data from the same thread set that will consume it.

Interleave policy:

```bash
numactl --interleave=all ./app
```

Useful when:

- working set truly spans nodes uniformly and no clear owner exists.

Harmful when:

- workload has strong node-local working sets (interleave forces remote fraction).

THP/autonuma interaction:

- THP migration and automatic NUMA balancing can move pages.
- this can improve locality for some workloads or create migration noise; monitor before enabling/disabling globally.

### 7) PCIe device NUMA affinity
Devices are physically attached closer to one socket/root complex.

Check device NUMA node:

```bash
cat /sys/bus/pci/devices/<BDF>/numa_node
```

Why it matters:

- DMA to remote NUMA memory adds fabric hops and bandwidth overhead.
- GPU host staging buffers on remote node increase transfer latency.
- NIC RX/TX and interrupt handling on remote node increase packet-processing cost.

Placement rule:

- pin device-driving processes, compute threads, and IRQ handling to device-local NUMA node.
- for communication-heavy GPU jobs, a bad GPU-to-NIC NUMA pairing can easily cost on the order of `~10-15%` throughput before any explicit link errors appear.

Per-process confirmation:

```bash
numastat -p <pid>
```

Use this after pinning changes to confirm the workload actually became local rather than just "configured" to become local.

GPU topology view:

```bash
nvidia-smi topo -m
```

This reports GPU<->GPU and GPU<->CPU locality paths with NUMA-relevant hints.

### 8) NUMA in containers and VMs
Kubernetes Topology Manager:

- coordinates CPU, memory, and device assignments with NUMA awareness.
- policies:
  - `none`
  - `best-effort`
  - `restricted`
  - `single-numa-node`

VM environments:

- hypervisor can expose vNUMA to guest.
- performance depends on host placement matching vCPU and vRAM locality.
- latency-sensitive VMs should be pinned to host NUMA nodes with aligned memory backing.

Failure mode:

- vCPU pinned but memory not pinned (or vice versa) creates hidden remote-memory penalties.

## Operational Relevance
- AI training/inference: host-side data pipelines, GPU memory staging, and NIC traffic are highly sensitive to NUMA locality.
- HPC/quant: remote memory and cross-socket coherence can dominate tail latency and reduce deterministic behavior.
- Multi-tenant clusters: NUMA-unaware scheduling creates noisy-neighbor effects through shared fabric contention.
- Capacity planning: core-count growth without locality controls often lowers per-core effective memory performance.

## Debugging / Failure Scenarios
### 1) Throughput drops after scaling from one socket to two
1. Compare `numastat` before/after for `numa_miss` growth.
2. Bind worker threads and memory to node-local policy.
3. Re-run with parallel first-touch initialization.

### 2) GPU data-loader is slow despite idle CPU
1. Map each GPU/NIC to NUMA node (`nvidia-smi topo -m`, PCIe `numa_node`).
2. Pin loader and staging memory allocations to device-local node.
3. Verify IRQ affinity for network path is local.

### 3) 4-socket host shows inconsistent p99 latency
1. Inspect distance matrix (`numactl --hardware`).
2. Identify 2-hop-sensitive code paths.
3. Partition workload by socket group to minimize far-node traffic.

### 4) Single-socket EPYC shows many NUMA nodes
1. Check BIOS NPS mode.
2. Evaluate workload characteristics:
   - if locality-aware, higher NPS may help
   - if generic/unpinned, lower NPS may be simpler and more stable

### 5) VM latency regressions after host maintenance
1. Confirm vNUMA topology still matches host pinning policy.
2. Verify vCPU and guest memory backing are colocated.
3. Compare remote-memory counters and fabric utilization.

## Observability
High-signal NUMA telemetry:

```bash
numactl --hardware
numastat -p <pid>
lscpu -e=cpu,node,socket
lstopo-no-graphics
cat /sys/devices/system/node/node*/numastat
cat /sys/devices/system/node/node*/distance
cat /sys/bus/pci/devices/<BDF>/numa_node
```

What to track continuously:

1. `numa_miss` and `numa_foreign` rates
2. per-node memory free/pressure trends
3. remote vs local access ratios (via PMU/uncore counters where available)
4. device-locality compliance (GPU/NIC process and IRQ placement)
5. cgroup/cpuset placement drift

## References
- hwloc project and documentation (`lstopo`): https://www.open-mpi.org/projects/hwloc/ and https://www.open-mpi.org/projects/hwloc/doc/
- `numactl(8)` man page: https://man7.org/linux/man-pages/man8/numactl.8.html
- Linux NUMA documentation: https://docs.kernel.org/mm/numa.html
- AMD EPYC tuning guide (includes NPS/NUMA configuration guidance): https://docs.amd.com/v/u/en-US/58011-epyc-9004-tg-bios-and-workload
- Intel Xeon scalable family overview (UPI and multi-socket topology context): https://www.intel.com/content/www/us/en/developer/articles/technical/intel-xeon-processor-scalable-family-overview.html
- Kubernetes Topology Manager documentation: https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/
- `numastat(8)` man page: https://man7.org/linux/man-pages/man8/numastat.8.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from NUMA and Topology on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where NUMA and Topology is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where NUMA and Topology is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
