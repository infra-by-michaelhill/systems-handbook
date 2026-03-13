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

# Handbook Paths

## Purpose
Provide one shared systems baseline plus three specialization tracks so readers can move through the repo without guessing what is foundational versus discipline-specific.

## When To Use This
Use this page when you want a short, opinionated reading order rather than browsing section-by-section.

## Reference

### How To Use These Paths
- Complete `Core Systems Path` first. It is the shared baseline for serious systems work across reliability, AI infrastructure, and HPC.
- Pick one specialization after the core feels mechanically clear.
- Use the appendix only when you need extra depth, historical context, or additional reference material.
- Pair each handbook page with its closest lab instead of trying to save all labs for the end.
- The specialization tracks intentionally avoid repeating pages already assigned to the shared core.

## Core Systems Path

### Mandatory Pages
1. [software-engineering/foundations.md](software-engineering/foundations.md)
2. [software-engineering/runtime-analysis-and-complexity.md](software-engineering/runtime-analysis-and-complexity.md)
3. [software-engineering/arrays-hashing.md](software-engineering/arrays-hashing.md)
4. [software-engineering/heaps-stacks.md](software-engineering/heaps-stacks.md)
5. [software-engineering/recursion-search.md](software-engineering/recursion-search.md)
6. [software-engineering/trees-graphs.md](software-engineering/trees-graphs.md)
7. [hardware/foundations.md](hardware/foundations.md)
8. [linux/foundations.md](linux/foundations.md)
9. [linux/processes-and-threads.md](linux/processes-and-threads.md)
10. [linux/memory-management.md](linux/memory-management.md)
11. [linux/network-stack-internals.md](linux/network-stack-internals.md)
12. [networking/foundations.md](networking/foundations.md)
13. [networking/tcp-internals.md](networking/tcp-internals.md)
14. [distributed-systems/foundations.md](distributed-systems/foundations.md)
15. [distributed-systems/consistency-models.md](distributed-systems/consistency-models.md)
16. [service-architecture/foundations.md](service-architecture/foundations.md)
17. [service-architecture/rpc-and-api-design.md](service-architecture/rpc-and-api-design.md)
18. [data-systems/foundations.md](data-systems/foundations.md)
19. [observability/foundations.md](observability/foundations.md)
20. [security/foundations.md](security/foundations.md)
21. [release-engineering/foundations.md](release-engineering/foundations.md)
22. [cloud-infrastructure/foundations.md](cloud-infrastructure/foundations.md)
23. [orchestration/foundations.md](orchestration/foundations.md)
24. [compute-platforms/foundations.md](compute-platforms/foundations.md)
25. [sre/foundations.md](sre/foundations.md)
26. [systems-programming/foundations.md](systems-programming/foundations.md)
27. [systems-programming/performance-engineering.md](systems-programming/performance-engineering.md)

## Site Reliability Engineering Specialization

### Specialization Depth
1. [sre/incident-management.md](sre/incident-management.md)
2. [sre/production-readiness.md](sre/production-readiness.md)
3. [sre/capacity-planning.md](sre/capacity-planning.md)
4. [sre/on-call-design.md](sre/on-call-design.md)
5. [sre/change-management.md](sre/change-management.md)
6. [sre/postmortems.md](sre/postmortems.md)
7. [observability/slo-and-error-budgets.md](observability/slo-and-error-budgets.md)
8. [service-architecture/timeouts-retries-idempotency.md](service-architecture/timeouts-retries-idempotency.md)
9. [service-architecture/rate-limiting-and-overload.md](service-architecture/rate-limiting-and-overload.md)
10. [cloud-infrastructure/aws-core.md](cloud-infrastructure/aws-core.md)
11. [orchestration/cluster-upgrades-and-node-lifecycle.md](orchestration/cluster-upgrades-and-node-lifecycle.md)
12. [debugging/methodology.md](debugging/methodology.md)

### Optional Appendix
1. [networking/load-balancing.md](networking/load-balancing.md)
2. [distributed-systems/distributed-failures.md](distributed-systems/distributed-failures.md)
3. [release-engineering/progressive-delivery.md](release-engineering/progressive-delivery.md)
4. [observability/continuous-profiling.md](observability/continuous-profiling.md)
5. [foundational-texts/books-systems.md](foundational-texts/books-systems.md)

## AI Infrastructure Engineering Specialization

### Specialization Depth
1. [hardware/gpu-architecture.md](hardware/gpu-architecture.md)
2. [hardware/gpu-reliability-and-failure-modes.md](hardware/gpu-reliability-and-failure-modes.md)
3. [compute-platforms/gpu-clusters.md](compute-platforms/gpu-clusters.md)
4. [compute-platforms/collective-communication.md](compute-platforms/collective-communication.md)
5. [compute-platforms/gpu-node-bringup-and-health.md](compute-platforms/gpu-node-bringup-and-health.md)
6. [orchestration/gpu-operator-and-device-plugins.md](orchestration/gpu-operator-and-device-plugins.md)
7. [orchestration/cluster-upgrades-and-node-lifecycle.md](orchestration/cluster-upgrades-and-node-lifecycle.md)
8. [ml-systems/training-at-scale.md](ml-systems/training-at-scale.md)
9. [ml-systems/training-failure-modes.md](ml-systems/training-failure-modes.md)
10. [ml-systems/inference-serving.md](ml-systems/inference-serving.md)
11. [ml-systems/inference-control-plane.md](ml-systems/inference-control-plane.md)
12. [ml-systems/fleet-management-and-capacity.md](ml-systems/fleet-management-and-capacity.md)
13. [cloud-infrastructure/hybrid-and-bare-metal.md](cloud-infrastructure/hybrid-and-bare-metal.md)

### Optional Appendix
1. [networking/rdma-and-hpc-fabric.md](networking/rdma-and-hpc-fabric.md)
2. [ml-systems/model-parallelism.md](ml-systems/model-parallelism.md)
3. [ml-systems/checkpointing-at-scale.md](ml-systems/checkpointing-at-scale.md)
4. [ml-systems/data-pipelines.md](ml-systems/data-pipelines.md)
5. [observability/gpu-health-and-failure-signals.md](observability/gpu-health-and-failure-signals.md)
6. [foundational-texts/papers-systems-performance.md](foundational-texts/papers-systems-performance.md)

## HPC Systems Engineering Specialization

### Specialization Depth
1. [hardware/firmware-and-platform.md](hardware/firmware-and-platform.md)
2. [hardware/memory-architecture.md](hardware/memory-architecture.md)
3. [hardware/numa-and-topology.md](hardware/numa-and-topology.md)
4. [hardware/pcie-and-interconnects.md](hardware/pcie-and-interconnects.md)
5. [hardware/network-hardware.md](hardware/network-hardware.md)
6. [hardware/power-and-thermal.md](hardware/power-and-thermal.md)
7. [hardware/storage-hardware.md](hardware/storage-hardware.md)
8. [networking/rdma-and-hpc-fabric.md](networking/rdma-and-hpc-fabric.md)
9. [compute-platforms/slurm.md](compute-platforms/slurm.md)
10. [compute-platforms/mpi-runtime-and-job-launch.md](compute-platforms/mpi-runtime-and-job-launch.md)
11. [compute-platforms/environment-modules-and-reproducibility.md](compute-platforms/environment-modules-and-reproducibility.md)
12. [compute-platforms/hpc-storage.md](compute-platforms/hpc-storage.md)
13. [compute-platforms/cluster-lifecycle-and-provisioning.md](compute-platforms/cluster-lifecycle-and-provisioning.md)
14. [compute-platforms/gpu-node-bringup-and-health.md](compute-platforms/gpu-node-bringup-and-health.md)
15. [data-systems/coordination-and-metadata.md](data-systems/coordination-and-metadata.md)
16. [linux/interrupts-and-nic-tuning.md](linux/interrupts-and-nic-tuning.md)
17. [linux/timekeeping-and-clocks.md](linux/timekeeping-and-clocks.md)

### Optional Appendix
1. [hardware/hardware-observability.md](hardware/hardware-observability.md)
2. [compute-platforms/resource-scheduling.md](compute-platforms/resource-scheduling.md)
3. [compute-platforms/cluster-observability.md](compute-platforms/cluster-observability.md)
4. [networking/time-synchronization.md](networking/time-synchronization.md)
5. [hardware/index.md](hardware/index.md)
6. [foundational-texts/papers-storage.md](foundational-texts/papers-storage.md)

## Where To Go Next
Finish the shared core, choose one specialization, and then use the appendix only where your current work needs more depth.
