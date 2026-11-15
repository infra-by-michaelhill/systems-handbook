---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - observability/foundations.md
---

## Key Questions
1. A service has high p99 latency but low CPU utilization. Why is an on-CPU profile the wrong first tool, and what should you collect instead?
2. What does a wide frame in a flame graph actually mean, and what does it not mean?
3. Why do missing frame pointers or stripped symbols make continuous profiling look broken?
4. How do `perf`, eBPF profilers, and language-specific profilers differ in data quality and operational safety?
5. Why can `nvidia-smi` report 95% GPU utilization while Nsight still shows large idle gaps?
6. What does off-CPU profiling reveal that metrics, traces, and on-CPU profiles often miss?
7. When is a CPU profile showing `pthread_mutex_lock` or `futex` the start of the investigation instead of the answer?
8. How do you decide whether a profile change with no current SLO impact is worth acting on?
9. What profiling signals distinguish a memory leak from high allocation churn with effective garbage collection?
10. How do you attach continuous profiling evidence to incident response and postmortems without turning profiling into an ad hoc specialist-only tool?

## Mental Model
Continuous profiling is time-series observability for code execution paths.

Instead of counting requests or tracing one request path, profiling repeatedly samples where a process spends time or allocates memory:

- on-CPU:
  - what code is actively executing
- off-CPU:
  - what code is waiting on I/O, locks, or scheduler delays
- memory and allocation:
  - what code is creating pressure, not just what code is alive in the heap

The core value is retrospective diagnosis. Metrics tell you that latency got worse. Profiles tell you what the process was actually doing during that interval.

## Control Flow / Architecture
### Continuous profiling pipeline
1. Agent samples stacks at low frequency, commonly around `~99 Hz` for CPU.
2. Stack samples are symbolized and aggregated by process, binary, container, service, or tenant labels.
3. Profiles are pushed or scraped into a profiling backend.
4. Query layer compares time ranges, labels, and deltas between versions or incidents.
5. Engineers inspect flame graphs, top tables, or diff profiles during incident response and optimization work.

### On-demand vs continuous profiling
- On-demand:
  - `perf record`, debugger attach, one-off `py-spy` or Nsight session
  - good for deep targeted debugging
  - bad when the incident already ended or cannot be safely reproduced
- Continuous:
  - always-on low-overhead sampling
  - enables "what changed at 14:03?" analysis after the fact
  - lower fidelity than a highly tailored one-off session, but much better incident coverage

### Production integration path
Typical production deployment:

- node-level agent:
  - eBPF or `perf_event_open`-based collector
- language/runtime support:
  - native unwinding, JVM safepoints, Python sampling helpers where needed
- backend:
  - Parca, Pyroscope, or vendor profiler store
- workflow:
  - incident dashboards link metrics, traces, and profiles by the same service labels

## Internal Mechanics
### Sampling model
Continuous profiling is sampling, not tracing.

For CPU profiling:

- kernel timer or perf events interrupt execution periodically
- current user/kernel call stack is captured
- repeated samples approximate where CPU time accumulates

Important consequences:

- very short functions may be under-sampled
- wide bars represent cumulative sample weight, not wall-clock sequence
- profiles are statistical and become more trustworthy with enough sample volume

### On-CPU vs off-CPU profiling
On-CPU profiles answer:

- what code consumed scheduled CPU time

Off-CPU profiles answer:

- where code was blocked while not running

Typical off-CPU causes:

- lock contention
- disk or network I/O waits
- scheduler delay
- futex sleep
- condition variable waits

If latency is high but CPU is low, on-CPU profiles may show very little. That is not a clean bill of health. It often means the bottleneck is waiting, not computing.

### `perf`, eBPF, and runtime-specific profilers
- `perf`:
  - kernel-native sampling via `perf_event_open`
  - strong for native stacks and system-wide visibility
  - requires symbol resolution and sufficient permissions
- eBPF-based profilers:
  - use BPF to sample and aggregate with low overhead
  - good for always-on host-wide collection
  - quality depends on unwinding support and symbols
- runtime profilers:
  - Go `pprof`, JVM async-profiler, `py-spy` for Python
  - often better symbolization for managed runtimes
  - narrower scope than host-wide system profilers

Operational rule:

- prefer host-wide profilers for fleet visibility
- fall back to runtime-specific profilers when unwinding quality is poor or language semantics matter

### Stack unwinding and missing frames
Stack traces are only as good as the unwinder can reconstruct.

Common failure causes:

- binary stripped of symbols
- frame pointers omitted
- DWARF unwind info unavailable or too expensive to use continuously
- JIT or interpreter runtime without profiler-aware symbol export

Symptoms:

- `[unknown]` frames
- truncated stacks
- missing user-space leaves

Mitigations:

- install debug symbols
- keep frame pointers when performance policy allows
- use runtime-aware profiler such as async-profiler or `py-spy`
- validate unwinding quality before trusting optimization conclusions

### Flame graph interpretation
A flame graph is an aggregated stack visualization.

Rules:

- x-axis:
  - merged stacks laid out for readability, not time order
- y-axis:
  - call depth
- width:
  - cumulative sample weight
- color:
  - usually decorative unless a tool encodes semantics

How to read it:

- look for wide leaves:
  - hot functions
- look for wide middle frames:
  - hot call paths or expensive common parents
- compare diffs:
  - what became wider after a deploy or incident window

What flame graphs do not show directly:

- request latency distribution
- exact sequencing over time
- whether the time was productive or waiting unless the profile type is clear

### Profiling backends: Parca and Pyroscope
- Parca:
  - always-on profiling backend with eBPF-oriented collection model and time-range/diff workflow
- Pyroscope:
  - continuous profiling backend with multi-language agent support and strong Grafana integration

Both store profile snapshots over time and support:

- by-label filtering
- diff views
- regression comparison across deploys

The operational value is not the UI. It is that profiles become queryable historical telemetry instead of one-off files on an engineer laptop.

### GPU profiling
GPU profiling splits into two layers:

- lightweight continuous telemetry:
  - DCGM metrics, device memory, power, clocks, SM occupancy proxies
- deep timeline or kernel profiling:
  - Nsight Systems for timeline gaps, CPU-GPU synchronization, transfer overlap
  - Nsight Compute for kernel-level occupancy, memory behavior, and roofline analysis

Important correction to common intuition:

- `nvidia-smi` utilization means some kernel ran during the sample window
- it does not mean the GPU was efficiently fed or fully occupied

A training job can show high GPU utilization while still suffering:

- host-side launch gaps
- input-pipeline stalls
- PCIe or NVLink transfer serialization
- collective wait time between kernels

### Common findings and what they imply
- wide busy-loop leaf:
  - CPU spin or poor polling behavior
- `pthread_mutex_lock`, `futex`, or lock-library hotspots:
  - lock contention, convoying, or poor critical-section design
- allocator and GC-heavy profile:
  - high allocation churn rather than necessarily a leak
- kernel-heavy stacks:
  - syscall overhead, page faults, network stack, or I/O path cost
- GPU idle gaps between kernels:
  - input starvation, synchronization bottleneck, or launch orchestration overhead

### Sampling bias and decision quality
Profiles are a decision input, not proof in isolation.

You still need to ask:

- was the sample window representative?
- were enough samples collected?
- did symbols resolve correctly?
- is the hotspot actually user-impacting or just more visible after a code-path shift?

A profile delta without SLO regression may still matter if:

- it consumes new headroom
- it predicts future scaling cost
- it exposes a newly dominant inefficient path

## Operational Relevance
- Continuous profiling closes the gap between symptom telemetry and code-path diagnosis.
- On-CPU and off-CPU profiles should be treated as separate signals, not interchangeable views.
- Profiling belongs in incident response:
  - profile captures around incidents should be first-class evidence in postmortems.
- GPU and CPU profiles often explain utilization mismatches that dashboard counters hide.

Useful commands:

```bash
perf record -F 99 -g -p <pid> -- sleep 30
perf script
bpftrace -e 'profile:hz:99 /pid == 1234/ { @[ustack] = count(); }'
py-spy top --pid <pid>
py-spy record -o profile.svg --pid <pid> --duration 30
```

## Debugging / Failure Scenarios
### Scenario: high p99 latency, low CPU
First question:

- is the process waiting rather than running?

Best next signal:

- off-CPU profile or blocking profile

Then correlate with:

- lock metrics
- I/O latency
- scheduler pressure

### Scenario: flame graph shows 40% in `pthread_mutex_lock`
Interpretation:

- many samples are spending time contending on a mutex path

Next steps:

1. identify which lock and protecting code path
2. inspect contention frequency and lock hold time
3. reduce shared critical section or change concurrency model

### Scenario: `nvidia-smi` 95%, Nsight shows idle gaps
Interpretation:

- utilization counter is coarse
- kernels are launching often enough to look busy overall, but there are meaningful bubbles

Likely causes:

- CPU launch bottleneck
- data-loader stall
- synchronization barrier
- transfer overlap failure

### Scenario: broken or missing frames in eBPF profiler
Likely causes:

- no frame pointers
- missing symbols
- incompatible unwinding for the runtime

Mitigations:

- install debug symbols
- switch profiler or unwinder mode
- use runtime-specific profiler without recompiling when available, for example `py-spy` for Python

### Scenario: profile changed after library upgrade, metrics unchanged
Decision questions:

1. did CPU cost or allocation cost increase materially?
2. is headroom reduced for future traffic?
3. does the diff expose a path that could regress later under scale?

Not every profile change is urgent, but it is legitimate capacity intelligence even without immediate p99 pain.

## Observability
- Profiling pipeline health:
  - sample ingestion success
  - symbolization failure rate
  - profile freshness by service
- CPU and blocking insight:
  - top stacks over time
  - on-CPU vs off-CPU proportions
  - kernel vs user-space share
- Memory insight:
  - allocation hotspots
  - heap growth by code path
  - GC-related frames
- GPU insight:
  - Nsight timeline gaps
  - DCGM throughput/utilization correlation
  - kernel launch cadence and idle periods

High-signal derived indicators:

- profiling blind spot rate:
  - percent of profiles dominated by unknown frames
- code-path regression:
  - hot stack diff after deploy vs previous version
- utilization mismatch:
  - high resource utilization counter with profile evidence of waiting or bubbles

## References
- Brendan Gregg, *Systems Performance*.
- Gregg, "The Flame Graph." https://www.brendangregg.com/flamegraphs.html
- Gregg, *BPF Performance Tools*.
- Linux `perf` documentation: https://perf.wiki.kernel.org/
- Parca documentation: https://www.parca.dev/docs/overview/
- Pyroscope documentation: https://grafana.com/oss/pyroscope/
- NVIDIA Nsight Systems documentation: https://docs.nvidia.com/nsight-systems/
- NVIDIA Nsight Compute documentation: https://docs.nvidia.com/nsight-compute/
- NVIDIA DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/

## Labs
**Hands-on Lab**
Capture an on-CPU profile for a CPU-bound workload using `perf` or `bpftrace`, generate a flame graph, then repeat with a runtime-aware profiler such as `py-spy` for Python. Compare the top frames and identify where symbol quality changes the conclusion.

Validation criteria:
- You can identify the dominant hot path from the flame graph.
- You can explain whether missing frames are a profiler limitation or an application behavior clue.

**Incident Drill**
Take a service with elevated latency and no obvious CPU saturation. Collect one on-CPU view and one off-CPU or blocking view, then decide whether the incident is compute-bound, lock-bound, or I/O-bound.

**Design Prompt**
Design a continuous profiling deployment for a mixed fleet: Go APIs, Python control-plane services, and GPU training jobs. Explain agent placement, backend choice, symbol strategy, overhead budget, and how profile data is attached to incident response.
