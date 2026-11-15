---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - cloud-infrastructure/foundations.md
---

## Key Questions
1. A team proposes moving a 100-GPU inference fleet entirely to Spot to save money. What is the technically correct response?
2. How do you compute cost per million tokens, and why does throughput matter as much as hourly rate?
3. You have 80% stable inference demand and 20% bursty training demand. How much savings-plan commitment should you actually buy?
4. S3 request charges rise 40% while stored bytes stay flat. Which application changes are most likely responsible?
5. Why can a lower hourly price still yield a higher cost per successful training run?
6. Which metrics prove a GPU fleet needs rightsizing rather than more traffic?
7. When are cross-AZ, NAT, and internet egress charges large enough to influence architecture, not just finance reporting?
8. How do you attribute shared-cluster or shared-network cost without hiding idle waste?
9. Which workloads should never be placed on Spot as the sole capacity source?
10. What does a good cost anomaly workflow look like before humans start ad hoc investigations?

## Mental Model
Cloud cost engineering is a performance discipline.

Spend is driven by:

- rate:
  - what each resource-hour, GB, or request costs
- quantity:
  - how much infrastructure and traffic you consume
- efficiency:
  - how much useful work those resources actually deliver

The right target is not "minimum hourly rate." It is minimum cost per successful outcome: request served, model trained, or token generated.

## Control Flow / Architecture
### Cost feedback loop
1. Resources are tagged and metered.
2. Billing data lands in Cost Explorer or CUR.
3. Spend is attributed by account, environment, team, service, or namespace.
4. Engineers compare spend with utilization and throughput.
5. Actions follow: rightsize, re-architect, commit, or stop waste.

### Commitment loop
1. Measure trailing steady-state demand.
2. Remove obvious waste first.
3. Commit only the durable baseline with Savings Plans or reserved capacity.
4. Leave burst and experimentation on flexible pricing.

### AI unit-economics loop
1. Measure cluster hourly cost.
2. Measure delivered throughput and successful completion rate.
3. Compute cost per training run or cost per token.
4. Decide whether the next dollar should go to optimization, commitments, or more capacity.

## Internal Mechanics
### Purchase models
- On-Demand:
  - highest flexibility, no commitment.
- Reserved Instances and Savings Plans:
  - commonly `30-60%` below on-demand in exchange for commitment.
- Spot:
  - commonly `60-90%` below on-demand in exchange for interruption risk.

The correct mix is usually:

- committed baseline for predictable serving
- on-demand headroom for urgent elasticity
- Spot for tolerant training or batch work

### Concrete cost anchors
Three numbers prevent hand-wavy cost conversations:

- In many general cloud estates, average server utilization still lands in the `10-30%` range, which is why rightsizing often beats rate negotiation.
- Spot interruption notices give you about `2 minutes` to checkpoint, drain, or fail over gracefully; if recovery takes longer, the sticker discount is overstated.
- Network and request-path costs become architectural once they reach persistent double-digit percent of workload spend rather than isolated finance noise.

### Cost per token math
First-order formula:

- `cost_per_million_tokens = hourly_cost / tokens_per_second * (1_000_000 / 3600)`

Illustrative example:

- Before optimization:
  - 8x A100-class cluster at an illustrative `$32/hour`
  - throughput `100 tokens/second`
  - cost per million tokens `~$88.89`
- After optimization:
  - 4x A100-class cluster at an illustrative `$16/hour`
  - throughput `180 tokens/second`
  - cost per million tokens `~$24.69`

The important point is the ratio, not the exact price. Real prices vary by region, purchase option, and generation.

### Training economics and interruption cost
Training spend is better modeled as:

- `effective_training_cost = cluster_cost_per_hour * wall_clock_hours / success_probability`

If Spot lowers hourly price but doubles restart risk and recompute loss, it can still be the wrong choice for non-checkpointable jobs.

### Attribution and chargeback
Practical attribution stack:

- AWS tags on every billable resource:
  - team, project, environment, service
- CUR or Cost Explorer at account and tag dimension
- Kubernetes layer:
  - namespace, workload, and idle cost allocation through Kubecost or equivalent

Important rule:

- Attribute idle shared capacity explicitly.
- If no team pays for idle GPU headroom, no team has incentive to reduce it.

### Savings Plans and commitment sizing
Do not commit against total historical spend. Commit against the durable floor after rightsizing.

For a fleet with 80% stable inference and 20% bursty training:

- target commitment should cover most of the stable serving floor
- keep burst and training largely uncommitted
- leave headroom for architectural change and traffic volatility

Operators usually regret overcommitting more than undercommitting.

### Rightsizing
Rightsizing is not just shrinking instances. It includes:

- reducing over-requested Kubernetes resources
- moving to smaller or newer instance generations
- eliminating idle GPU pools
- reducing replica count where latency budgets permit

For GPU fleets, low GPU utilization with high memory reservation often signals a workload-shape problem, not simply "buy fewer GPUs."

As a rough rule:

- if utilization is below `~30%` for sustained periods, the first question is usually "why is the workload packed so poorly?"
- if utilization is `~70-85%` with healthy latency or batch-completion behavior, the next dollar often belongs in throughput optimization or commitments, not more capacity

### Data transfer and hidden network costs
At modest scale, data transfer looks like accounting noise. At platform scale it becomes architecture.

Common offenders:

- cross-AZ chatty services
- NAT Gateway bytes for S3 or API traffic that should use endpoints
- internet egress from artifact distribution or model downloads
- per-request charges from small object patterns in S3

Teams often optimize compute while ignoring the network path that made the compute unnecessary expensive to feed.

### Cost anomaly detection
Good anomaly detection is a triage accelerator, not a replacement for engineering analysis.

An effective workflow includes:

- automatic detection and alerting
- account/service/tag dimensions in the alert
- runbooks for the top common cost spikes
- resource inventory diffing to confirm the actual source

## Operational Relevance
- Cost dashboards without utilization and throughput are finance reports, not engineering tools.
- The cheapest purchase model is workload-dependent:
  - inference needs continuity, training can often trade continuity for price.
- Cloud spend reduction frequently comes from topology fixes:
  - endpoints, AZ placement, request fanout, and rightsized reservations.
- Commitment decisions should be owned jointly by platform engineering and finance, but grounded in technical telemetry.

Useful commands:

```bash
aws ce get-cost-and-usage --time-period Start=2026-03-01,End=2026-03-31 --granularity=MONTHLY --metrics UnblendedCost
aws ce get-cost-and-usage --time-period Start=2026-03-01,End=2026-03-31 --granularity=DAILY --metrics UsageQuantity
aws ce get-savings-plans-utilization --time-period Start=2026-02-01,End=2026-03-01
aws ce get-rightsizing-recommendation --service AmazonEC2
aws ce get-anomalies --date-interval StartDate=2026-03-01,EndDate=2026-03-31
```

## Debugging / Failure Scenarios
### Scenario: team wants 100-GPU inference fleet entirely on Spot
Response:

- Do not put the whole serving baseline on interruptible capacity.
- Keep baseline capacity on committed or on-demand resources.
- Use Spot for overflow, batchable tiers, or well-buffered asynchronous paths.
- Only expand Spot share after measuring interruption rate, failover time, and SLO impact.

Serving cost reduction that violates latency or availability objectives is not a real savings.

### Scenario: quantization changes cost per million tokens
Use the formula directly.

Illustrative result with the example above:

- before:
  - `32 / 100 * (1_000_000 / 3600) ~= 88.89`
- after:
  - `16 / 180 * (1_000_000 / 3600) ~= 24.69`

That is about a 72% reduction in cost per million tokens because both hourly cost and throughput improved.

### Scenario: savings-plan purchase for 80% stable inference, 20% bursty training
Recommendation:

- commit near the stable inference floor, not the whole blended average
- leave bursty training flexible
- re-evaluate after rightsizing and after any major architecture change

The mistake is buying commitments against temporary peaks or against workloads you intend to move to Spot.

### Scenario: monthly bill doubles while steady-state traffic is flat
Check these in order:

1. Savings Plans coverage and utilization:
  - did a family, region, or account shift push stable work back onto on-demand pricing?
2. Purchase-option mix:
  - did Spot or reserved-backed workloads silently spill onto on-demand?
3. Tag coverage:
  - did untagged resources or a new account make the actual source invisible to normal dashboards?
4. Topology changes:
  - did traffic move cross-AZ, through NAT, or through higher-request-rate S3 paths?

When traffic is flat but spend jumps, the root cause is usually purchase mix, topology, or attribution quality before it is raw compute demand.

### Scenario: S3 request cost up 40% with flat storage volume
Likely causes:

- more GET, LIST, or HEAD calls from application fanout
- retries from downstream errors
- smaller object sizes causing more requests per GB
- new crawlers, inventories, or analytics jobs
- poor client caching behavior

Debug from request count and caller pattern first, not from stored bytes.

## Observability
- Spend:
  - cost by account, tag, service, region, and purchase option
- Efficiency:
  - cost per successful training run
  - cost per million tokens
  - GPU-hours purchased vs useful GPU-hours delivered
- Commitment health:
  - Savings Plans coverage and utilization
  - idle reserved capacity
- Attribution health:
  - percent of spend with missing or low-quality cost-allocation tags
- Network and storage cost drivers:
  - NAT bytes
  - cross-AZ bytes
  - S3 request counts by operation
- Kubernetes:
  - namespace cost, idle cost, and over-requested resources

High-signal derived indicators:

- commitment waste:
  - committed spend not consumed by baseline demand
- interruption-adjusted Spot value:
  - sticker discount minus recompute and failover cost
- cost anomaly precision:
  - percent of anomalies resolved to a concrete resource or deployment within one business day

## References
- AWS Savings Plans: https://aws.amazon.com/savingsplans/
- AWS Cost Explorer: https://docs.aws.amazon.com/cost-management/latest/userguide/ce-what-is.html
- AWS Cost Anomaly Detection: https://docs.aws.amazon.com/cost-management/latest/userguide/manage-ad.html
- AWS Compute Optimizer: https://docs.aws.amazon.com/compute-optimizer/
- AWS pricing pages: https://aws.amazon.com/pricing/
- Kubecost: https://www.kubecost.com/

## Labs
**Hands-on Lab**
Take a small tagged AWS environment and compute three views of cost: by service, by team tag, and by unit economics for one workload. Then remove one hidden cost driver, such as NAT-routed S3 traffic, and measure the delta.

Validation criteria:
- You can explain at least one spend bucket with both billing data and infrastructure topology.
- You can compute cost per million tokens or cost per completed batch job from measured throughput.

**Incident Drill**
Simulate a sudden NAT Gateway and S3 request-cost spike caused by a misconfigured batch job. Use billing dimensions and infrastructure inventory to isolate the source before the end of the drill window.

**Design Prompt**
Design a cloud cost strategy for an AI platform with stable production inference, intermittent fine-tuning jobs, and bursty experimentation. Specify the purchase model mix, attribution model, anomaly workflow, and the unit-economics metrics used for engineering decisions.
