---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - orchestration/foundations.md
---

## Key Questions
1. A pod requests `nvidia.com/gpu: 8` and remains `Pending` even though a node reports 8 allocatable GPUs. Which scheduler, topology, plugin, or node-health failures can still block placement?
2. What is the operational difference between Kubernetes device plugins and the NVIDIA GPU Operator?
3. Why do device plugins advertise extended resources as integers, and what does that prevent Kubernetes from doing natively?
4. How do MIG and CUDA time-slicing differ in memory isolation, fault isolation, and scheduling semantics?
5. Why can a device-plugin DaemonSet restart without killing existing GPU workloads, yet still block new scheduling?
6. What does the container runtime actually do to make `/dev/nvidia*` devices and CUDA libraries visible inside a pod?
7. How do topology alignment and NVLink locality affect distributed training performance even when GPU count looks correct?
8. When should a cluster use MIG, when should it use time-slicing, and when should it expose full GPUs only?
9. What is the expected node bring-up sequence after a driver upgrade on a GPU Operator-managed node?
10. How do DCGM metrics and XID errors map back to a specific workload and node lifecycle decision?

## Mental Model
Kubernetes does not understand GPUs directly. It understands opaque integer resources advertised by node-local agents.

The GPU control stack is layered:

- device plugin:
  - tells kubelet what GPU resources exist and allocates them to containers
- container runtime integration:
  - injects device nodes and libraries into the container
- GPU Operator:
  - manages the node software bundle required for all of that to work
- scheduler and topology policy:
  - decide whether the allocated GPUs are a good fit for the workload

Most GPU-cluster failures are boundary failures between those layers, not "the GPU is missing."

## Control Flow / Architecture
### GPU resource flow in Kubernetes
1. Node boots and GPU driver/runtime stack becomes available.
2. NVIDIA device plugin runs as a DaemonSet and registers with kubelet.
3. Kubelet learns extended resources such as `nvidia.com/gpu` or MIG-specific resource names.
4. Scheduler places pods based on integer GPU resource availability plus node labels, taints, and topology policy.
5. Kubelet asks the device plugin to allocate concrete devices.
6. Container runtime exposes device files and supporting libraries into the workload container.

### Operator-managed GPU node flow
With the NVIDIA GPU Operator, node bring-up is usually:

1. node joins cluster
2. driver component reconciles host GPU driver state
3. container toolkit or CDI configuration is installed
4. device plugin, MIG manager, and DCGM exporter become ready
5. node advertises allocatable GPU resources
6. scheduler can place GPU workloads

The operator simplifies dependency management, but it does not solve workload-level placement policy or topology-aware scheduling decisions.

## Internal Mechanics
### Kubernetes device plugin framework
The Kubernetes device plugin framework lets vendors expose hardware to kubelet through a gRPC API.

Core mechanics:

- plugin advertises resources via `ListAndWatch`
- kubelet publishes those as extended resources on the node
- on container startup, kubelet calls `Allocate` to get device assignments and runtime instructions

Important constraints:

- extended resources are integer quantities
- scheduler treats them as opaque capacities
- there is no native fractional `nvidia.com/gpu: 0.5`

Operational implications:

- fractional sharing requires a different abstraction such as MIG or time-slicing
- if the device plugin crashes, kubelet may stop receiving health updates or new allocations even if running pods keep their already-open devices

### Why device plugins run as DaemonSets
The plugin needs direct node-local access to:

- hardware inventory
- driver state
- kubelet registration socket paths

That makes DaemonSet deployment the natural model:

- one plugin pod per GPU-capable node
- restart and reconciliation tied to node lifecycle

If a plugin pod is absent on one node, that node may remain in the cluster but stop advertising or updating GPU resources correctly.

### NVIDIA GPU Operator
The GPU Operator is a node software lifecycle manager for the GPU stack.

It commonly manages:

- NVIDIA driver deployment
- container toolkit / runtime integration
- device plugin
- DCGM exporter
- MIG manager
- optional supporting components for GPU nodes

What it does not do:

- choose which workload should land on which GPU topology
- guarantee training-job placement quality
- replace scheduler policy, quotas, or tenant isolation

### Container runtime, NVIDIA runtime hooks, and CDI
Historically, NVIDIA GPU containers commonly relied on `nvidia-container-runtime` and environment-variable-based hooks such as `NVIDIA_VISIBLE_DEVICES`.

The modern direction is CDI:

- Container Device Interface describes device injection in a runtime-agnostic way
- runtimes consume CDI specs instead of vendor-specific ad hoc hooks

Operationally, the runtime must still provide:

- device nodes
- driver libraries
- environment and mount configuration needed by the workload

This is privileged hardware access by another name. A GPU workload is not "just another container" from the kernel's point of view.

### MIG
MIG partitions a supported GPU into multiple isolated GPU instances with defined memory and compute slices.

Useful properties:

- stronger isolation than time-slicing
- separate schedulable resources exposed by the device plugin
- good fit for multi-tenant inference or small-job fragmentation control

Costs:

- partitioning is static until reconfigured
- reconfiguration is operationally disruptive
- profile availability depends on GPU model and current partition layout

MIG is a resource-shaping mechanism, not a dynamic fairness system.

### CUDA time-slicing
Time-slicing lets multiple processes share a GPU via context switching.

What it provides:

- higher apparent resource density for low-priority or bursty work

What it does not provide:

- dedicated memory isolation
- strong fault isolation
- deterministic training performance

Time-slicing is reasonable for:

- dev/test clusters
- light inference
- opportunistic workloads

It is usually a bad default for tightly coupled production training.

### Topology-aware GPU scheduling
GPU count alone is insufficient for multi-GPU jobs.

Relevant locality dimensions:

- PCIe root complex
- NUMA boundary
- NVLink / NVSwitch connectivity
- NIC proximity for RDMA-heavy training

Kubernetes components that matter:

- node labels describing GPU type or topology
- Topology Manager policy
- CPU Manager and NUMA alignment for mixed CPU/GPU jobs

Failure pattern:

- pod gets the requested GPU count
- collective performance is still poor because allocated devices cross unfavorable locality boundaries

### GPU requests and limits
For native GPU resources, request and limit are effectively the same operationally:

- integer-only allocation
- no overcommit in the normal `nvidia.com/gpu` model

Anti-patterns:

- pretending GPUs behave like CPU millicores
- expecting fractional requests without MIG/time-slicing support
- omitting CPU and memory sizing while focusing only on GPUs

A pod can remain pending even when the GPU number is technically available if:

- no node fits the CPU or memory side constraints
- node taints or affinity block placement
- topology policy rejects the candidate
- plugin or node health is degraded

### Observability and node health
Key GPU telemetry usually comes from DCGM exporter and device-plugin/node events.

High-signal indicators:

- SM and memory utilization
- NVLink bandwidth or errors
- ECC counters
- XID errors
- plugin pod restarts

Example:

- XID 79 ("fallen off the bus") is a node-health event first and a workload symptom second

When XID-class errors appear, treat the node as suspect until the hardware and driver stack are proven healthy.

## Operational Relevance
- GPU scheduling quality depends on plugin health, operator reconciliation, and topology policy together.
- MIG improves isolation and packing, but increases operational complexity around profile management.
- Time-slicing increases utilization opportunistically, but weakens workload isolation and predictability.
- GPU nodes need stricter lifecycle policy than generic CPU nodes:
  - drain, quarantine, and deeper validation after driver or XID-related faults.

Useful commands:

```bash
kubectl get nodes -o wide
kubectl describe node <gpu-node>
kubectl -n gpu-operator get pods -o wide
kubectl -n gpu-operator logs ds/nvidia-device-plugin-daemonset
kubectl -n gpu-operator logs ds/nvidia-dcgm-exporter
nvidia-smi -L
nvidia-smi topo -m
```

## Debugging / Failure Scenarios
### Scenario: pod requests 8 GPUs and stays pending
Check in order:

1. does any single node actually advertise 8 allocatable GPUs of the required resource name?
2. are CPU, memory, taints, or node affinity constraints also satisfiable?
3. is the device plugin healthy on that node?
4. is the node in a partially initialized state after driver or operator reconciliation?
5. is topology or NUMA policy preventing the kubelet from admitting the workload cleanly?

GPU count in `describe node` is necessary but not sufficient.

### Scenario: device plugin pod crashes
For running pods:

- already-allocated devices commonly remain usable until the workload exits or the node state degrades further

For new scheduling:

- resource advertisement and allocation can become stale or unavailable
- new pods may remain pending or fail during container start

Treat plugin crashes as control-plane health issues for GPU admission.

### Scenario: 8-GPU single-node training is slow
Check:

1. `nvidia-smi topo -m`
2. whether all GPUs share the intended NVLink / NVSwitch domain
3. CPU/NIC locality for the process
4. DCGM or Nsight evidence of communication bottlenecks

This is often a topology-quality problem, not a missing-GPU problem.

### Scenario: node reboots after driver upgrade
Expected sequence:

1. node returns
2. operator components reconcile driver/runtime/toolkit state
3. device plugin and MIG manager restart
4. node advertises GPU resources again
5. scheduler can place new GPU pods

If the node is Ready but has no GPU allocatable resources, the GPU stack is not actually ready yet.

### Scenario: XID 79 on active training node
Response sequence:

1. mark node suspect and stop placing new work there
2. gather GPU and kernel logs
3. assess whether the running job is hung or degraded
4. drain or quarantine node after preserving the right diagnostics
5. require validation before returning node to service

## Observability
- Control-plane health:
  - device-plugin pod readiness and restart count
  - GPU Operator reconciliation failures
  - node allocatable GPU resource changes
- Device health:
  - XID and ECC events
  - DCGM utilization, memory, clocks, temperatures, power
  - MIG inventory and profile exposure
- Placement quality:
  - pending GPU pods by reason
  - requested vs allocatable GPU resources by node and profile
  - topology-related performance anomalies
- Workload correlation:
  - map pod to node, GPU UUID, and XID timeline

High-signal derived indicators:

- unhealthy admission risk:
  - nodes Ready but missing expected GPU allocatable resources
- isolation mismatch:
  - workloads using time-slicing where dedicated or MIG isolation was expected
- topology inefficiency:
  - low collective throughput despite full logical allocation

## References
- Kubernetes device plugins: https://kubernetes.io/docs/concepts/extend-kubernetes/compute-storage-net/device-plugins/
- NVIDIA GPU Operator overview: https://docs.nvidia.com/datacenter/cloud-native/gpu-operator/latest/overview.html
- NVIDIA MIG User Guide: https://docs.nvidia.com/datacenter/tesla/mig-user-guide/
- Container Device Interface spec: https://github.com/cncf-tags/container-device-interface/blob/main/SPEC.md
- NVIDIA DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/
- Kubernetes Topology Manager: https://kubernetes.io/docs/tasks/administer-cluster/topology-manager/

## Labs
**Hands-on Lab**
Configure MIG resources or a mock equivalent, deploy the NVIDIA device plugin, and schedule pods requesting distinct GPU resource names. Verify that the node advertises the expected resources and that a request for a nonexistent profile stays pending.

Validation criteria:
- You can show the exact resource names on the node before and after MIG or mock configuration.
- You can prove that a pending pod is blocked by resource shape, not just generic cluster failure.

**Incident Drill**
Simulate a device-plugin outage on one GPU node and compare behavior for running GPU pods versus newly scheduled GPU pods. Determine which signals tell you admission is broken before users report it.

**Design Prompt**
Design a multi-tenant Kubernetes GPU platform for mixed training and inference workloads. Decide where to use full GPUs, MIG, and time-slicing; explain operator lifecycle management, topology policy, and node quarantine rules.
