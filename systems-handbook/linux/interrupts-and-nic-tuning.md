---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
  - site-reliability-engineering
time-to-read: 30m
prereqs:
  - linux/network-stack-internals.md
  - hardware/network-hardware.md
---

# Interrupts and NIC Tuning

## Key Questions
1. When do interrupts help latency, and when do they simply burn CPU at packet rate?
2. How do RSS, IRQ affinity, RPS, and XPS interact on multi-core hosts?
3. Why can one badly placed interrupt queue create cross-host p99 regressions?
4. What does interrupt moderation trade for lower CPU overhead?
5. How do NUMA locality and NIC queue placement affect throughput and jitter?
6. When should a workload busy-poll or spin instead of relying on interrupts?
7. Which counters prove the problem is at the NIC or IRQ layer instead of TCP or application logic?
8. How do you tune without accidentally improving benchmarks while hurting mixed production traffic?

## Mental Model
NIC tuning is queue and CPU placement work. Packets arrive on hardware queues, interrupts or polling move them into CPU execution, and the scheduler and memory topology determine what happens next. Good tuning aligns NIC queues, interrupts, CPUs, and consuming threads. Bad tuning creates cache misses, remote NUMA access, IRQ hotspots, or bursty latency.

## Control Flow / Architecture
Receive-side path:

1. packet lands on NIC receive queue
2. interrupt or NAPI poll runs on some CPU
3. softirq processing moves packet up the stack
4. application thread consumes data, ideally on a CPU local to that queue and memory

Control points:
- queue count
- RSS hash distribution
- IRQ affinity
- interrupt moderation
- busy polling
- CPU isolation and NUMA placement

## Internal Mechanics
### RSS and affinity
- RSS spreads flows across hardware queues
- IRQ affinity pins those queues to CPUs
- RPS can further steer processing in software
- XPS influences transmit-side CPU-to-queue mapping

Best results usually come from keeping the hot path local:
- NIC queue
- IRQ CPU
- application thread
- memory domain

### Interrupt moderation
NICs often batch interrupts to reduce CPU load. That helps throughput but adds waiting time before packets are processed. The right setting depends on workload:
- low-latency RPC or market-like traffic often wants lower moderation
- bulk transfer or large-message traffic can tolerate more batching

### Busy polling
Busy polling can cut wake-up latency by spending CPU cycles waiting for packets rather than sleeping. It is useful only when:
- latency matters more than CPU efficiency
- cores are dedicated
- packet path is otherwise clean

### NUMA and queue locality
Cross-socket queue handling adds:
- cache penalties
- remote memory access
- extra jitter

NIC tuning without NUMA awareness frequently moves work around instead of making it faster.

## Operational Relevance
- IRQ and queue placement materially affect p99 even when aggregate throughput looks fine.
- Shared AI and HPC nodes with RDMA, storage, and service traffic can experience interference if queueing and affinity are not explicit.
- Tuning must be validated under representative mixed traffic, not just synthetic single-flow tests.

## Debugging / Failure Scenarios
### Scenario: one CPU is saturated, overall host CPU looks fine
- Check IRQ distribution and queue affinity first.

### Scenario: throughput acceptable, p99 unstable
- Often moderation, NUMA, or busy-poll mismatch rather than raw bandwidth shortage.

### Scenario: latency improved in one benchmark but overall fleet regressions appeared
- Likely overtuning for one traffic pattern at the expense of mixed workloads.

## Observability
- per-queue packet and drop counters
- IRQ rate and CPU affinity
- softirq usage by CPU
- RX/TX ring utilization and errors
- NUMA locality of NIC and worker threads
- p99 and jitter under different moderation settings

High-signal evidence:
- queue-to-CPU mapping
- one-core hotspots
- whether packets and application threads are crossing sockets unnecessarily

## References
- [linux/network-stack-internals.md](network-stack-internals.md)
- [hardware/network-hardware.md](../hardware/network-hardware.md)
- [networking/kernel-bypass-and-userspace-networking.md](../networking/kernel-bypass-and-userspace-networking.md)
- [networking/rdma-and-hpc-fabric.md](../networking/rdma-and-hpc-fabric.md)
- NIC vendor tuning documentation

## Labs
- Design prompt: document the queue, IRQ, and CPU-placement strategy for one high-throughput host class you operate, and explain what evidence would make you change it.
