---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - security/foundations.md
  - linux/namespaces-cgroups.md
---

# Isolation and Sandboxing

## Key Questions
1. What kinds of isolation are required for multi-tenant services, build systems, and shared compute clusters?
2. Why is “containerized” not the same as “sandboxed”?
3. How do namespaces, cgroups, seccomp, capabilities, and LSMs compose into a real boundary?
4. Which workloads justify VM-grade isolation instead of container-grade isolation?
5. How do GPU and RDMA access complicate otherwise clean sandbox models?
6. What operational failures appear when sandbox policy is too weak versus too strict?
7. How do you reason about escape risk, blast radius, and performance overhead together?
8. Which signals show a workload is violating its isolation contract before it becomes a security incident?

## Mental Model
Isolation is the set of boundaries that constrain what a workload can see, touch, exhaust, or escape. Sandboxing is how you implement those boundaries in practice. Good isolation design is not one mechanism. It is layered control over identity, filesystem, network, syscalls, devices, memory, CPU, and inter-process reachability. The right question is not “is it isolated?” but “isolated from what, by which mechanisms, and with what residual risk?”

## Control Flow / Architecture
Isolation layers commonly stack like this:

1. identity boundary
2. filesystem and mount boundary
3. process and IPC boundary
4. network boundary
5. syscall and capability boundary
6. resource-control boundary
7. device-access boundary
8. optional hypervisor boundary

Common deployment patterns:
- container plus seccomp and cgroups
- microVM or VM for stronger tenant boundary
- batch job sandbox with scheduler-enforced quotas
- build sandbox with read-only inputs and network restrictions

## Internal Mechanics
### Container isolation pieces
- namespaces:
  - PID
  - mount
  - network
  - IPC
  - user
- cgroups:
  - CPU, memory, I/O, pids
- seccomp:
  - syscall filtering
- capabilities:
  - privilege subset control
- LSMs:
  - SELinux, AppArmor, Landlock-style constraints

Any one missing layer changes the boundary meaningfully.

### When container isolation is not enough
Prefer VM or microVM isolation when:
- untrusted code runs from multiple tenants
- kernel-attack surface reduction matters more than raw density
- device access cannot be safely subdivided
- build or inference workloads process sensitive inputs with strong separation requirements

### GPU and high-performance device complications
Accelerators weaken naive sandbox assumptions:
- device plugins or `/dev` access expose large privileged drivers
- DMA-capable devices broaden attack surface
- shared GPUs complicate memory and side-channel isolation
- RDMA devices can bypass ordinary network assumptions if not fenced carefully

### Policy failure modes
- Too weak:
  - breakout or lateral movement path exists
  - one tenant can starve shared resources
  - sensitive host metadata or devices exposed
- Too strict:
  - workload crashes on blocked syscalls
  - runtime cannot initialize device access
  - observability and debugging become impossible

### Practical design rule
Choose the smallest mechanism set that enforces the actual trust boundary, then document the residual risk explicitly. Overstating sandbox strength is worse than admitting a weaker but understood boundary.

## Operational Relevance
- Shared AI and HPC platforms need isolation that balances density, performance, and trust.
- Build and CI systems often need stronger sandboxing than ordinary services because they execute untrusted or semi-trusted code.
- GPU and RDMA access paths require special review because they bring privileged device drivers into the workload boundary.
- Isolation policy changes should be rolled out like code: staged, observable, and reversible.

## Debugging / Failure Scenarios
### Scenario: job fails only after hardening rollout
- Check:
  - seccomp denies
  - capability changes
  - mount or device visibility differences

### Scenario: one tenant degrades others without obvious CPU saturation
- Likely resource or device isolation failure.
- Inspect:
  - cgroup limits and throttling
  - shared I/O queues
  - GPU or RDMA device sharing mode

### Scenario: container has no network but process is otherwise healthy
- Distinguish:
  - namespace wiring
  - policy deny
  - service-account or identity failure

## Observability
- seccomp or LSM deny events
- cgroup throttle and OOM counters
- capability and privilege use audit
- device access events
- namespace or network sandbox setup failures
- per-tenant resource skew inside shared nodes

High-signal evidence:
- effective seccomp profile
- capability set
- mounted devices
- cgroup membership and limits

## References
- [security/foundations.md](foundations.md)
- [linux/namespaces-cgroups.md](../linux/namespaces-cgroups.md)
- [linux/permissions.md](../linux/permissions.md)
- [orchestration/kubernetes-security.md](../orchestration/kubernetes-security.md)
- [hardware/pcie-and-interconnects.md](../hardware/pcie-and-interconnects.md)

## Labs
- Design prompt: choose one shared workload type in your environment and write down its exact isolation boundary, enforcement mechanisms, and the strongest remaining escape or blast-radius risk.
