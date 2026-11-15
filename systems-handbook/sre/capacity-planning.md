---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
time-to-read: 30m
prereqs:
  - sre/foundations.md
---

# Capacity Planning

## Key Questions
Questions this page equips you to answer:

1. Your cluster is at 85% GPU utilization. Is this good or bad, and what additional information do you need?
2. A new model launch will require 3× current inference traffic within 90 days. GPU lead time is 4 months. What options do you have?
3. Little's Law: a training scheduler processes 100 job submissions per day, each taking an average of 2 days to complete. How many jobs are in the system at steady state?
4. A storage system is at 70% capacity and growing 5% per month. It takes 8 weeks to provision additional storage. When do you need to order more storage?

## Mental Model

Capacity planning is a predictive discipline. Its goal is to never run out of capacity in a way that surprises the team. Reactive capacity expansion — ordering GPUs after the cluster is full — is a reliability failure, not just an operational inconvenience, because lead times often exceed the planning horizon.

The practical mechanics: measure current utilization, model demand growth, know the provisioning lead time, apply a headroom policy, and set an alert threshold that triggers procurement before the headroom is breached. This sounds simple; the failure mode is that all four inputs are known only imprecisely.

## Control Flow / Architecture

### Capacity planning cycle

```
Measure utilization (continuous)
    │
    ▼
Model demand growth (monthly)
    ├─ Historical trend extrapolation
    ├─ Product roadmap events (model launches, traffic spikes)
    └─ Worst-case scenario (2× baseline)
    │
    ▼
Calculate headroom depletion date
    headroom_months = (capacity × (1 - target_utilization) - current_demand) / monthly_growth
    │
    ▼
Compare to provisioning lead time
    if headroom_months < lead_time_months + 1: ORDER NOW
    │
    ▼
Procurement decision
```

## Internal Mechanics

### 1. The 85% GPU utilization question

Whether 85% GPU utilization is good or bad depends on what "utilization" measures and the context:

**If it means compute utilization** (GPU is doing useful work 85% of the time):
- This is excellent for a batch workload with predictable arrival rates.
- For a real-time inference service, 85% is dangerously high: the queuing model (M/M/1) predicts that at ρ = 0.85, average queue length = ρ/(1-ρ) = 5.7. A single surge to 90% brings queue length to 9. Latency becomes unpredictable.
- For training clusters: 85% cluster-level compute utilization is good. Individual GPU utilization within a training job should be > 90% for the job to be cost-effective.

**Additional information needed**:
- **What is the distribution?** A cluster at 85% average with 40% variance means some nodes are at 100% and some are idle — fragmentation, not just utilization.
- **What is the trend?** 85% growing at 5%/month means you're at the provisioning threshold now. 85% flat for 6 months means you have time.
- **Is this peak or average?** 85% average with 100% peak means SLO breaches are already occurring.
- **What does it cost to be wrong?** For inference: 85% utilization means low latency headroom; a traffic spike will cause queuing. For training: 85% means jobs are usually schedulable; a large job submission might have to queue.

**Rule of thumb headroom by workload**:
| Workload | Safe utilization ceiling |
|---|---|
| Real-time inference (latency-sensitive) | 60–70% |
| Interactive training scheduler | 70–80% |
| Batch training / offline jobs | 80–90% |
| Storage systems | 60–70% |
| Network links | 40–60% |

Another useful planning split:
- stateless services usually want `30-50%` headroom above expected peak
- stateful systems usually want `50-100%` headroom because failover, rebuild, and migration events consume capacity exactly when you are already stressed

### 2. Little's Law

**Formula**: `L = λ × W`

- `L`: average number of items in the system (queue + being served)
- `λ`: average arrival rate
- `W`: average time an item spends in the system

**Training scheduler example**:
- `λ` = 100 jobs/day
- `W` = 2 days (average job duration)
- `L = 100 × 2 = 200 jobs` in steady state

This means the cluster needs enough capacity to have 200 jobs in flight simultaneously, not just to process 100 per day. If the cluster can only run 100 jobs at a time and 200 are in the system, 100 are queued at any given time, adding 1 day of average wait time.

**Practical use**: if the queue is growing (L is increasing over time), either `λ` is increasing, `W` is increasing, or both. To drain the queue, you must either reduce arrivals (reject/defer jobs) or increase capacity (reduce W by adding GPUs, or reduce job duration via efficiency).

**Inference API example**:
- Request arrival rate: `λ` = 1,000 req/s
- Average latency: `W` = 200 ms = 0.2 s
- Active requests in the system: `L = 1,000 × 0.2 = 200 concurrent requests`

This tells you the required concurrency headroom. If the server can only handle 150 concurrent requests, you are already saturated.

### 3. M/M/1 queueing model and the 80% ceiling

The M/M/1 model: single server, Poisson arrivals, exponential service times.

At utilization ρ:
```
Average queue length (items waiting):    Lq = ρ² / (1 - ρ)
Average total items in system:           L  = ρ / (1 - ρ)
Average wait time in queue:              Wq = ρ / (μ × (1 - ρ))
```

| Utilization (ρ) | Avg items in system (L) | Queue amplification |
|---|---|---|
| 0.50 (50%) | 1.0 | 2× service time |
| 0.70 (70%) | 2.3 | 3.3× service time |
| 0.80 (80%) | 4.0 | 5× service time |
| 0.85 (85%) | 5.7 | 6.7× service time |
| 0.90 (90%) | 9.0 | 10× service time |
| 0.95 (95%) | 19.0 | 20× service time |

The non-linearity above 70–80% is why the practical ceiling is 70–80% for latency-sensitive systems. At 90%, a brief burst to 95% multiplies queue depth by 2× instantly.

### 4. GPU cluster capacity math

**Total available GPU-hours per month**:
```
Gross capacity = num_GPUs × 24 hr/day × 30 days/month
                = 1,000 GPUs × 720 hr = 720,000 GPU-hours

Deductions:
  Maintenance windows:  ~5% = 36,000 GPU-hours
  Failure/unhealthy:    ~3% = 21,600 GPU-hours (industry range: 2–5%)
  Scheduling fragment.: ~10% = 72,000 GPU-hours (small jobs leave gaps)

Net available = 720,000 - 36,000 - 21,600 - 72,000 = 590,400 GPU-hours

Headroom policy (20%): usable = 590,400 × 0.80 = 472,320 GPU-hours/month
```

**Demand model**:
```
Current demand: 400,000 GPU-hours/month
Monthly growth: 15% (compounding)

Month  Demand (GPU-hours)  Headroom remaining
  0    400,000             72,320 (15%)
  1    460,000             12,320 (2.6%) ← ordering deadline passed
  2    529,000             -56,680 (over capacity)
```

With 4-month GPU lead time, you need to order at or before month 0 to have capacity available at month 4 when demand of ~700,000 will exceed current capacity.

### 5. The 3× inference traffic growth scenario

If a new model launch requires 3× current inference traffic in 90 days and GPU lead time is 4 months:

**Options, in order of feasibility**:

1. **Cloud burst (immediate, expensive)**: provision on-demand cloud GPUs for the delta between current capacity and 3× demand. Cost is typically 2–5× the equivalent on-premises cost, but the capacity is available within hours.

2. **Reserved cloud instances (medium-term, moderate cost)**: if the growth is expected to be sustained, commit to 1-year reserved GPU instances in the cloud. Available within days. 30–40% cheaper than on-demand. Appropriate for sustained growth.

3. **Model optimization (reduces demand, parallel to procurement)**: reduce GPU requirements per inference request through quantization (FP8/INT8 reduces memory and compute by 2–4×), speculative decoding (increases throughput), or distillation (smaller model). This reduces how many GPUs are needed rather than adding more GPUs.

4. **Traffic shaping (reduces peak demand)**: implement request queuing and admission control. Shed non-SLA traffic first. This is a risk management measure, not a capacity solution.

5. **Delay the launch (if feasible)**: if the launch can wait until GPU procurement completes (~4 months), plan for it. This is the correct answer only if the business timeline allows it.

**Pragmatic combination**: cloud burst for the launch window (weeks 0–8 of growth); reserved instances or on-premises procurement for sustained demand (months 3+). Model optimization runs in parallel to reduce the final hardware requirement.

Lead-time calibration:
- cloud scale-out is usually minutes to hours
- reserved cloud capacity is usually days
- on-prem GPU procurement is usually months, commonly `3-9 months` for constrained hardware classes

### 6. Storage capacity planning and the provisioning deadline

**Storage growth example**:
- Current: 70% of capacity = 70 TB of 100 TB
- Monthly growth: 5% of current usage = ~3.5 TB/month
- Provisioning lead time: 8 weeks = 2 months
- Target utilization ceiling: 80% = 80 TB

**Calculation**:
```
Available headroom before ceiling: 80 TB - 70 TB = 10 TB
Monthly growth: 3.5 TB/month
Months to ceiling: 10 / 3.5 = 2.86 months ≈ 8.6 weeks

Must order by: today + (8.6 weeks) - (8 weeks lead time) = 0.6 weeks from now
```

**Answer: order storage this week.**

The general formula:
```
order_by = (ceiling - current_usage) / monthly_growth - lead_time_months
```

If `order_by` is negative, you are already late.

**Storage headroom is asymmetric**: running out of compute causes job queuing (recoverable). Running out of storage causes write failures that can corrupt in-flight data, crash applications, and require emergency data migrations. Apply more conservative headroom (30–40%) to storage than to compute.

### 7. Validate the model at `~120%` projected peak

A capacity model that only explains average load is not useful. Before trusting it, run load tests or replay tests at about `120%` of projected peak demand.

This serves two purposes:
- it finds the actual failure mode before users do
- it validates whether the bottleneck is the one your spreadsheet assumed

If the system fails well below modeled capacity, the likely problem is not arithmetic. It is usually one of:
- correlated bottlenecks that were treated as independent
- a hidden control-plane limit
- fragmentation or skew
- recovery behavior that collapses before the steady-state limit

## Operational Relevance

- **Capacity planning is not optional for AI infrastructure.** GPU procurement lead times are 3–6 months. Teams that plan reactively regularly find themselves constrained by hardware availability 6 months after their demand signal was obvious.
- **Track demand separately from capacity.** A dashboard showing only utilization hides whether you are on a growth trajectory or stable. Track demand growth rate as a separate metric.
- **Model launches are discontinuous demand events.** A model that goes from internal testing to external traffic can generate 10× or 100× the previous traffic in days. Capacity planning for model launches must happen before the launch is confirmed, not after.

## Debugging / Failure Scenarios

### Scenario: Cluster appears to have capacity but jobs are queuing

A cluster at 75% utilization but with a growing job queue. Common causes:
1. **Fragmentation**: no single node has enough available GPUs for the next job. A cluster with 100 nodes at 75% utilization may have no contiguous 8-GPU slots available if all running jobs use 7 GPUs.
2. **Topology constraints**: distributed training jobs require nodes in the same InfiniBand pod. Available GPUs exist, but not in the same IB domain.
3. **Memory fragmentation**: GPU memory is available but not in the right sizes for the next job.
4. **Scheduler inefficiency**: the scheduler is not bin-packing efficiently.

**Diagnosis**: `kubectl describe nodes` to see actual GPU availability per node; compare to job requirements. Check scheduler logs for rejection reasons.

### Scenario: capacity plan looked safe, but the incident still ran out of headroom
Common causes:
1. The plan was built on average demand instead of peak or p95 demand.
2. A correlated failure removed spare capacity exactly when load increased.
3. The model counted gross capacity, not usable capacity after maintenance, failure, and fragmentation.

Diagnosis:
- compare planned peak to actual peak over the last `30/90` days
- compare failover assumptions to the real blast radius from the incident
- recalculate with usable capacity instead of theoretical maximum

## Observability

- **GPU cluster utilization by zone**: per-rack or per-switch-domain utilization, not just aggregate. Aggregate masks fragmentation.
- **30/90-day utilization trends**: capacity planning should track both recent pressure and the longer trend line; one without the other either misses surges or overreacts to short spikes.
- **Job queue depth and wait time P90**: how many jobs are waiting and how long the 90th percentile waits. Increasing P90 queue time is the early warning of capacity pressure.
- **Capacity headroom projection**: current utilization vs ceiling with trend line. Alert when projected headroom depletion is within `lead_time + 1 month`.
- **Storage growth rate**: GB/day, by storage pool. Alert when projected fill-time is within `lead_time + 2 weeks`.
- **Projected exhaustion date**: a single date makes planning actionable. If you cannot name the date, the plan is still qualitative.
- **Cost per request / cost per GPU-hour delivered**: this catches the case where you technically have enough capacity but are meeting demand inefficiently enough that the plan is economically broken.

## References
- Beyer et al. "Site Reliability Engineering". Chapter 23 (managing load).
- Kleinrock. "Queueing Systems". Volume 1. (foundational queueing theory)
- Menasce, Almeida. "Capacity Planning for Web Performance". Prentice Hall.
- Brendan Gregg. "Systems Performance". Utilization, saturation, and error frameworks.

## Labs
- [sli-slo-budget-lab.md](labs/sli-slo-budget-lab.md)
- [error-budget-review-lab.md](labs/error-budget-review-lab.md)
- [production-readiness-review-lab.md](labs/production-readiness-review-lab.md)
