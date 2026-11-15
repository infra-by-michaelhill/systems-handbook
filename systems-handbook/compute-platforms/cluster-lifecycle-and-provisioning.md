---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
  - cloud-infrastructure/iac-and-terraform.md
---

# Cluster Lifecycle and Provisioning

## Key Questions
1. What are the irreversible mistakes in cluster bring-up that surface months later as reliability or performance problems?
2. How do you reason about provisioning as a lifecycle instead of a one-time install?
3. Which steps in node commissioning must be validated before a node can carry production work?
4. How do firmware, BIOS, kernel, driver, and scheduler versions become one coordinated rollout problem?
5. When should clusters be rebuilt versus upgraded in place?
6. How do you distinguish cluster control-plane drift from node-image drift?
7. Which health gates should keep a node drained even if it is technically reachable?
8. How do you stage hardware turnover without mixing incompatible performance classes invisibly?

## Mental Model
Clusters are fleets, not pets. Provisioning is not “install software on some nodes.” It is a continuous process that creates, validates, upgrades, quarantines, and retires capacity while preserving predictable behavior. The operational goal is not just successful boot. It is trustworthy admission: a node should only accept work after hardware, firmware, topology, security baseline, scheduler integration, and observability are all verified.

## Control Flow / Architecture
Lifecycle phases:

1. Rack and network bring-up
2. Firmware and BIOS baseline
3. OS and driver image installation
4. Node registration with scheduler or orchestrator
5. Health validation and burn-in
6. Admission to production partitions
7. Ongoing patching and configuration drift control
8. Drain, repurpose, or retire

Useful timing anchors:

- bare-metal provisioning plus image, driver, and basic health setup often takes `30-90 minutes` per node
- routine driver updates commonly cost `15-30 minutes` of node downtime once drain and reboot are included
- image-based reprovisioning can often cut a known-good rebuild to `5-10 minutes`, which is why immutable-node workflows age better than hand-tuned snowflakes

Important boundaries:
- immutable image versus day-two config
- control-plane desired state versus node-reported actual state
- production-ready versus merely reachable

## Internal Mechanics
### Commissioning checklist
Before admission:
- hardware inventory matches expected BOM
- NUMA, PCIe, NIC, and GPU topology validated
- firmware and BIOS settings match cluster profile
- driver stack matches supported runtime
- clocks and network identity are correct
- telemetry pipeline is active
- scheduler agent and launch path work

### Image discipline
Useful split:
- base image:
  - kernel
  - drivers
  - core agents
- layered config:
  - scheduler identity
  - mounts
  - secrets or certificates
  - feature flags

If image and config ownership are fuzzy, operators cannot explain drift quickly.

### Upgrade strategy
Two common approaches:
- rolling in-place upgrade
- greenfield or side-by-side rebuild then migration

Choose rebuild when:
- firmware or topology baseline changed substantially
- scheduler or runtime ABI boundary changed
- rollback of in-place upgrade is complex or risky

First diagnostic commands when provisioning goes wrong:

```bash
ipmitool chassis status
ipmitool sol activate
```

### Health gating
Nodes should remain drained for:
- hardware error counters above threshold
- fabric path inconsistency
- incorrect topology
- missing telemetry
- failed burn-in or benchmark validation
- partial driver initialization

### Capacity class separation
Mixed fleets should expose explicit classes:
- CPU generation
- GPU generation
- fabric capability
- memory size and bandwidth profile

Otherwise scheduling hides performance heterogeneity inside one logical pool and users blame the application instead of the fleet.

## Operational Relevance
- Node lifecycle quality determines long-term fleet reliability more than any single incident response.
- Bad commissioning leaks broken nodes into production and turns every large job into a diagnostics exercise.
- In AI and HPC clusters, topology and firmware correctness directly affect collective performance, not just hardware availability.
- Rebuild discipline often beats heroic in-place upgrade complexity for high-value clusters.

## Debugging / Failure Scenarios
### Scenario: new nodes are healthy but jobs underperform only there
- Likely commissioning miss:
  - BIOS power profile
  - PCIe topology
  - wrong NIC or GPU firmware
  - missing fabric tuning

### Scenario: upgrade caused random launch failures
- Check control-plane and node-image version skew:
  - scheduler agent
  - PMIx / launcher stack
  - runtime driver compatibility

### Scenario: nodes are not PXE booting or never finish first admission
- Likely causes:
  - DHCP/TFTP or boot-network misconfiguration
  - image or driver artifact drift
  - pending BIOS or firmware settings that require a cold reboot to take effect

Treat this as a provisioning-pipeline failure first, not an application-runtime failure.

### Scenario: one rack has more failures than the rest
- Treat as a lifecycle problem, not isolated node noise.
- Inspect:
  - rack-level power or thermal conditions
  - switch or firmware batch
  - installation cohort

## Observability
- nodes by lifecycle state: provisioning, validating, ready, drained, retired
- admission failure reasons
- image version and config version by node
- health-check failures by class
- burn-in benchmark pass/fail and variance
- rollout progress for firmware, BIOS, kernel, and drivers

High-signal evidence:
- node commissioning report
- topology snapshot
- image digest and config revision
- scheduler drain reason history

## References
- [compute-platforms/slurm.md](slurm.md)
- [hardware/firmware-and-platform.md](../hardware/firmware-and-platform.md)
- [hardware/numa-and-topology.md](../hardware/numa-and-topology.md)
- [cloud-infrastructure/iac-and-terraform.md](../cloud-infrastructure/iac-and-terraform.md)
- [orchestration/cluster-upgrades-and-node-lifecycle.md](../orchestration/cluster-upgrades-and-node-lifecycle.md)

## Labs
- Design prompt: define the exact admission gates a new GPU node must pass before joining a production partition, including topology, telemetry, benchmark, and scheduler checks.
