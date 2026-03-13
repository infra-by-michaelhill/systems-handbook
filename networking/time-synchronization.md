---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - networking/foundations.md
  - linux/timekeeping-and-clocks.md
---

# Time Synchronization

## Key Questions
1. When is NTP good enough, and when does a system need PTP-grade time discipline?
2. Why do distributed incidents become much harder to reconstruct when clocks drift only a few milliseconds?
3. How do offset, skew, and jitter differ operationally?
4. What parts of the stack determine timestamp quality on a host?
5. How do network asymmetry and queueing distort time-sync accuracy?
6. Why can a healthy-looking sync daemon still produce misleading timestamps?
7. Which workloads require hardware timestamping or NIC-assisted clocks?
8. How do you validate time quality instead of merely checking that a daemon is running?

## Mental Model
Time synchronization is not one number called “correct time.” It is a control loop that tries to align local clocks with a reference while minimizing offset and rate error. The real operational question is whether the resulting timestamps are accurate enough for the system’s needs: causal reconstruction, security token validity, distributed database correctness, market-data ordering, or cross-node performance measurement.

## Control Flow / Architecture
Time path:

1. host obtains reference from NTP, PTP grandmaster, or local clock source
2. daemon measures offset and delay
3. kernel or hardware clock is disciplined
4. applications read time from system or monotonic clocks
5. logs, traces, deadlines, and protocols rely on those timestamps

Important clock layers:
- wall clock
- monotonic clock
- NIC or PHC hardware clock
- reference source and network path

## Internal Mechanics
### NTP versus PTP
- NTP:
  - good for general-purpose fleet synchronization
  - millisecond to sub-millisecond range depending on network quality
- PTP:
  - better when sub-millisecond or microsecond accuracy matters
  - often uses hardware timestamping and grandmaster clocks

### Offset, skew, jitter
- offset:
  - current difference from reference
- skew:
  - difference in rate of clock progression
- jitter:
  - short-term variability in timing measurements

Large skew means the clock keeps wandering. Large jitter means measurements are noisy even if average offset seems small.

### Sources of bad time
- asymmetric network paths
- queueing in switches or hosts
- unstable oscillators
- virtualization layers
- TSC instability or frequency changes
- reference source failures

### Application implications
- tracing and logs need consistent wall time
- timeout logic and benchmarking should use monotonic time
- distributed ordering systems may require tighter bounds than human-visible services

## Operational Relevance
- Poor time discipline makes incident reconstruction and audit trails unreliable.
- Time quality matters directly for low-latency measurement, leader leases, certificate validity, and distributed commit protocols.
- HPC and AI clusters may not need exchange-grade timing everywhere, but they do need enough discipline to debug cross-node behavior and correlate failures cleanly.

## Debugging / Failure Scenarios
### Scenario: logs from different hosts contradict each other
- Check:
  - wall-clock offset
  - sync source health
  - whether hosts are using monotonic or wall timestamps inconsistently

### Scenario: PTP daemon healthy, but latency measurements are noisy
- Likely timestamp quality issue:
  - no hardware timestamping
  - network asymmetry
  - busy host or NIC queueing

### Scenario: only one rack shows time anomalies
- Treat as a network or reference-distribution problem, not just a daemon issue.

## Observability
- offset from reference
- frequency correction or skew
- sync state changes
- source quality and failover
- PHC versus system clock delta
- timestamp error bounds where available

High-signal evidence:
- current offset and jitter, not just “synchronized=true”
- reference source used
- hardware timestamping enabled state

## References
- [linux/timekeeping-and-clocks.md](../linux/timekeeping-and-clocks.md)
- [distributed-systems/consistency-models.md](../distributed-systems/consistency-models.md)
- [observability/distributed-tracing.md](../observability/distributed-tracing.md)
- [systems-programming/benchmarking-and-latency-measurement.md](../systems-programming/benchmarking-and-latency-measurement.md)
- NTP and PTP implementation documentation used in your environment

## Labs
- Design prompt: define the time-quality requirements for three classes of systems you operate, including acceptable offset, jitter, and measurement source.
