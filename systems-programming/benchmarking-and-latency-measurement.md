---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
  - site-reliability-engineering
time-to-read: 30m
prereqs:
  - systems-programming/foundations.md
  - systems-programming/performance-engineering.md
---

# Benchmarking and Latency Measurement

## Key Questions
1. What makes a latency benchmark representative instead of decorative?
2. Why do p50 wins often disappear while p99 regressions remain painful?
3. Which clock and timestamp source should be used for a given measurement?
4. How do warmup, cache state, NUMA placement, and frequency scaling distort results?
5. When should you benchmark throughput, latency, or both?
6. How do coordinated omission and closed-loop load generation hide real tail behavior?
7. What is the minimum evidence required before claiming a micro-optimization matters in production?
8. How do you compare results across hosts and runs without fooling yourself?

## Mental Model
Latency measurement is an experiment, not a stopwatch. The measured result depends on workload shape, load generator model, clock source, queueing, warmup state, CPU placement, and noise from the rest of the system. A good benchmark isolates the question being asked and makes the hidden assumptions visible. A bad one measures the benchmark harness or an unrealistically clean environment.

## Control Flow / Architecture
Useful benchmarking loop:

1. define the question
2. choose representative workload and load model
3. pick clock and measurement point
4. control placement and warmup
5. run enough iterations to expose tails
6. compare against production-like behavior

Benchmark shapes:
- microbenchmark of one function or loop
- service benchmark under open-loop load
- end-to-end system benchmark with realistic dependencies

## Internal Mechanics
### Clocks and timestamp sources
Use:
- monotonic clocks for elapsed time
- wall clocks only for human correlation
- hardware or NIC timestamps only when the measurement boundary truly requires them

### Coordinated omission
Closed-loop benchmarks often wait for one request to finish before sending the next. That hides queueing and under-reports tail latency. Open-loop or arrival-rate-controlled generation better reflects overloaded systems.

### Warmup and state
Results change with:
- cache warm state
- branch predictor training
- JIT warmup if relevant
- connection or pool warmup
- DVFS and CPU boost behavior

Always state whether measurements are cold-start, warm, or mixed.

### Placement and noise control
Important controls:
- CPU pinning
- NUMA placement
- isolated cores where needed
- background load awareness

Without those, run-to-run variance can dominate the effect being measured.

### Reporting
Useful output includes:
- p50, p95, p99, and max
- throughput
- variance or confidence interval
- environment description
- comparison against baseline under same conditions

## Operational Relevance
- Latency claims should survive production-like queueing and dependency behavior.
- Tail-aware benchmarks are essential for low-latency work, networking changes, and critical service rollouts.
- AI and HPC control paths also benefit from good measurement because startup, coordination, and checkpoint operations often have long tails that dominate user experience.
- Good benchmark practice reduces false optimization work and misleading incident conclusions.

## Debugging / Failure Scenarios
### Scenario: benchmark improvement vanished in production
- Likely benchmark mismatch:
  - wrong load model
  - missing contention
  - cache or NUMA assumptions
  - coordinated omission

### Scenario: identical code shows different latency on two hosts
- Check:
  - clocksource
  - CPU generation and frequency policy
  - placement and NUMA
  - background activity

### Scenario: p50 improved, p99 worsened
- Common when batching, queueing, or cache effects changed.
- Benchmark should be treated as a regression unless the tail tradeoff is explicitly desired.

## Observability
- benchmark host metadata
- clocksource and measurement method
- run-to-run variance
- percentile latency and throughput together
- queue depth if load is generated
- CPU frequency and utilization during run

High-signal evidence:
- exact measurement boundary
- whether the run was open-loop or closed-loop
- whether the tail is stable across repeats

## References
- [systems-programming/performance-engineering.md](performance-engineering.md)
- [linux/timekeeping-and-clocks.md](../linux/timekeeping-and-clocks.md)
- [networking/time-synchronization.md](../networking/time-synchronization.md)
- [linux/interrupts-and-nic-tuning.md](../linux/interrupts-and-nic-tuning.md)
- Benchmarking methodology references such as HDR Histogram and load-generation tooling docs

## Labs
- Design prompt: choose one benchmark you currently trust and write down the load model, clock source, placement controls, and reasons it could still be misleading.
