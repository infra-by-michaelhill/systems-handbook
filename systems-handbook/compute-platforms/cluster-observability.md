---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - compute-platforms/foundations.md
---

# Cluster Observability

## Key Questions
1. GPU utilization dropped from 85% to 50% with no hardware change. Is this demand collapse, scheduler policy drift, or hidden node health degradation?
2. Which metrics distinguish "GPUs allocated" from "GPUs doing useful training work"?
3. How do you prove queue growth is capacity shortage rather than fragmentation or policy misconfiguration?
4. What leading indicators predict node failure before jobs fail (ECC trends, XID patterns, thermal drift)?
5. How do you detect stragglers that affect synchronous jobs but disappear in cluster averages?
6. Which SLOs should drive expansion decisions: utilization, queue wait, delivered GPU-hours, or failure-adjusted availability?
7. How should canary jobs be designed so they detect end-to-end issues that hardware diagnostics miss?
8. What alert thresholds avoid paging on normal batch variance while still catching reliability regressions quickly?
9. How do you quantify the operational cost of flapping nodes?
10. Which dashboards are mandatory for on-call vs capacity planning reviews?

## Mental Model
Cluster observability is a closed-loop control system:

1. Measure demand, supply, and loss.
2. Explain variance by layer (scheduler, node, GPU, storage, network).
3. Act (policy changes, node drain/repair, capacity add).
4. Re-measure to confirm impact.

Key distinction:

- Allocated capacity is not delivered value.
- Delivered value is successful, efficient job progress per unit time.

High utilization can coexist with poor output if jobs fail, stall, or run inefficiently.

## Control Flow / Architecture
### Data sources
- Scheduler/control plane:
  - Slurm state, queue, job outcomes, node states.
- GPU telemetry:
  - DCGM exporter metrics per GPU.
- Host telemetry:
  - node_exporter metrics for CPU, memory, disk, network.
- Job/runtime telemetry:
  - Iteration time, MFU, dataloader wait, collective time from framework instrumentation.

### Observability pipeline
1. Export metrics from Slurm/DCGM/node agents.
2. Ingest into Prometheus-compatible TSDB.
3. Build Grafana dashboards for fleet and tenant slices.
4. Apply alerting policies with severity based on blast radius.
5. Feed outcomes into incident and capacity planning workflows.

### Control loops
- Fast loop (minutes): incident detection and node drain.
- Medium loop (hours/days): policy tuning and queue management.
- Slow loop (weeks/quarters): capacity planning and fleet refresh decisions.

Cadence guidance:

- per-GPU and node-health metrics are most useful in the `1-10 second` range
- queue, scheduler, and job-outcome summaries can often be rolled up at longer intervals without losing operational value

## Internal Mechanics
### Cluster-level utilization metrics
Core metrics:

- GPU allocation/utilization ratio.
- CPU allocation/utilization ratio.
- Pending job count and wait-time percentiles.
- Job success/failure rate by class.
- Delivered GPU-hours per day.

Interpretation guidance:

- High queue wait + high utilization -> likely capacity pressure.
- High queue wait + moderate utilization -> likely fragmentation/policy issue.
- Low queue + low utilization -> likely demand shortage or admission bottleneck.

### GPU health and performance telemetry
DCGM metrics to prioritize:

- SM utilization and memory utilization.
- Temperature and power draw.
- ECC single-bit and double-bit error counters.
- NVLink throughput/error indicators.

Error pattern handling:

- Rising correctable ECC trend: candidate for preemptive maintenance.
- Severe XID classes (for example bus/offline failures): immediate drain and hardware triage.
- Thermal drift at constant workload: cooling path degradation or airflow imbalance.

Example alert policy, always scoped to hardware and workload reality:

- any fatal XID or ECC DBE -> immediate drain alert
- sustained GPU temperature `>80 C` under a stable workload -> investigate cooling or throttle risk
- correctable ECC growth far above normal background for that fleet cohort -> maintenance candidate rather than immediate panic

### Job efficiency metrics
- MFU (Model FLOP Utilization): actual FLOPS / theoretical peak.
- Step-time stability: median vs p95/p99 iteration duration.
- Communication fraction: time spent in collectives per step.
- Memory utilization ratio: indicates model fit and possible underuse.
- Requested vs actual walltime ratio: exposes over-reservation behavior affecting scheduler quality.

### Node health scoring
A practical node score combines:

- Hardware reliability events (XID, ECC DBE, NIC resets).
- Performance anomalies (persistent straggler score).
- Health check pass/fail streak.
- Recent job failure attribution.

Use score thresholds for automatic drain and manual review gating.

Canary jobs should validate full stack:

- GPU compute.
- NCCL communication.
- Storage read/write path.
- Scheduler launch and cleanup behavior.

Useful health targets:

- healthy-node percentage above roughly `97%` is a common sanity target for mature fleets
- repeated drops below that level matter more than brief isolated incidents because they usually signal a cohort or rollout problem

### Capacity planning metrics
- Demand: requested GPU-hours/week.
- Supply: available GPU-hours/week (after maintenance windows).
- Failure-adjusted supply: subtract GPU-hours lost to failures.
- Queue wait SLO attainment (p50/p95).
- Reservation utilization and waste.

Expansion signal should combine demand growth and SLO breach persistence, not one-week spikes.

### Reference observability stack
- Slurm exporter for queue/node/job state.
- DCGM exporter for accelerator telemetry.
- node_exporter for host-level counters.
- Grafana for fleet, partition, and tenant dashboards.

## Operational Relevance
- Good observability reduces both incident MTTR and wasted capital.
- Without job-efficiency metrics, organizations often buy more GPUs to hide software/data-path bottlenecks.
- Node health scoring prevents repeated large-job failures from marginal hardware.
- Capacity planning grounded in delivered GPU-hours avoids overreaction to temporary queue spikes.

Recommended operational cadences:

- Daily: queue wait, utilization, failure trend review.
- Weekly: fairness and partition efficiency review.
- Monthly: failure-adjusted availability and capacity forecast review.

## Debugging / Failure Scenarios
### Scenario: utilization collapse Friday afternoon
1. Check queue depth and submission rate change first (demand-side drop vs supply-side issue).
2. Inspect pending reasons (`Priority`, `Resources`, `ReqNodeNotAvail`).
3. Check node state transitions (`drain/down`) and health-check churn.
4. Correlate with recent config deploys and maintenance windows.

### Scenario: high success rate but poor model throughput
Possible causes:

- Communication overhead growth from topology mismatch.
- Input pipeline throttling.
- Thermal throttling reducing sustained clocks.

Concrete fleet-level failure signature:

- periodic `~5 minute` utilization or throughput dips across many jobs often point to synchronized checkpoint or storage pressure, not sudden compute inefficiency

Actions:

- Compare MFU and collective-time fractions over time.
- Validate per-node thermal/power behavior.
- Correlate step-time jitter with I/O wait spikes.

### Scenario: repeated job failures on small node subset
Actions:

1. Build failure heatmap by node and error type.
2. Drain top offenders immediately.
3. Run deep diagnostics before re-admission.
4. Track post-remediation failure recurrence.

### Scenario: queue wait SLO violated but utilization moderate
Likely causes:

- Resource shape mismatch and fragmentation.
- Reservation overhang.
- Partition/QOS policy drift.

Actions:

- Inspect free-shape histograms.
- Audit reservation usage.
- Rebalance partition policies and backfill parameters.

## Observability
### Must-have dashboards
- Cluster overview:
  - GPUs total/allocated/idle.
  - Pending/running jobs and wait-time percentiles.
  - Job success/failure trend.
- Node health:
  - Node state timeline (`idle`, `alloc`, `drain`, `down`).
  - ECC/XID events by node.
  - Thermal and power anomalies.
- Job efficiency:
  - MFU distribution by workload family.
  - Step-time median/p95/p99.
  - Checkpoint duration and failure trends.
- Capacity planning:
  - Requested vs delivered GPU-hours.
  - Failure-adjusted availability.
  - Reservation utilization.

### Alert examples
- Severe hardware alert:
  - ECC DBE or fatal XID event -> immediate drain page.
- Capacity alert:
  - p95 queue wait above SLO for sustained window.
- Reliability alert:
  - Job success rate below threshold over rolling hour.
- Efficiency alert:
  - Prolonged high idle GPU count during business peak.
- Fabric/accelerator alert:
  - unexpected NVLink error growth or a sudden drop in healthy-node percentage after a rollout.

### Useful derived metrics
- Delivered efficiency = delivered GPU-hours / allocated GPU-hours.
- Straggler index = p99 step time / median step time.
- Health volatility = node state flips per day per node.

## References
- NVIDIA DCGM documentation: https://docs.nvidia.com/datacenter/dcgm/
- Slurm documentation: https://slurm.schedmd.com/
- Slurm Prometheus exporter projects (community GitHub implementations).
- Prometheus node_exporter documentation: https://github.com/prometheus/node_exporter
- Grafana documentation and community Slurm/GPU dashboards.
- OpenHPC monitoring and operations documentation.
- NVIDIA data center GPU monitoring best-practices materials.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Cluster Observability on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Cluster Observability is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Cluster Observability is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
