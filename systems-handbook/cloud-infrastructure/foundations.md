---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

## Key Questions
1. A training job on Spot instances is interrupted. What must exist in the application and infrastructure for that interruption to be cheap instead of catastrophic?
2. An Availability Zone fails. Which parts of a typical AWS deployment survive automatically, and which fail because they were only ever placed in one AZ?
3. Why is "public subnet" not the same thing as "publicly reachable service"?
4. When does a managed service reduce total cost even if the AWS bill line item is higher than the self-managed alternative?
5. Your cloud bill triples in 60 days. What are the first five buckets to inspect before you assume traffic grew 3x?
6. When is cloud the wrong environment for AI training even if it is the fastest way to get started?
7. How do Direct Connect, site-to-site VPN, and public internet transfer differ in cost, latency, and operational predictability?
8. Why do NAT gateways and cross-AZ traffic often become surprise costs in otherwise small environments?
9. How do you distinguish a provider failure from a customer-controlled misconfiguration during an outage?
10. When does multi-region meaningfully improve resilience, and when is multi-AZ enough?

## Mental Model
Cloud infrastructure is rented capacity exposed as APIs and bounded by three domains:

- Failure domain: region, AZ, account, VPC, subnet, node.
- Trust domain: what the provider secures vs what you configure.
- Cost domain: what is billed per hour, per request, per GB, or per commitment.

Good cloud design is mostly about placing workloads in the right failure domain, assigning the right responsibility boundary, and choosing the right purchase model for each workload shape.

## Control Flow / Architecture
### Provisioning path
1. You declare desired infrastructure in IaC or call a cloud API.
2. AWS control planes allocate resources into a region, then specific AZs and subnets.
3. Identity policies, route tables, and service control policies determine who can reach what.
4. Data paths then flow through load balancers, private subnets, service endpoints, and storage systems.

### Common production topology
For a typical production service in AWS:

- Public subnets hold internet-facing load balancers and NAT gateways.
- Private subnets hold application instances or EKS worker nodes.
- Stateful services either span AZs with managed failover or replicate at the application layer.
- Outbound access uses NAT gateways or VPC endpoints.

The key point is that subnet type describes routing capability, not workload sensitivity. Sensitive systems should still live in private subnets even if they serve public traffic through a load balancer.

### Responsibility boundary
Responsibility moves upward as you choose more managed services:

- IaaS:
  - AWS owns facilities, hardware, and the virtualization layer.
  - You own guest OS hardening, patching, IAM, network policy, encryption choices, and the application.
- Managed platform / database:
  - AWS additionally owns more of the service lifecycle and failover mechanics.
  - You still own schema, data retention, access control, and application-level correctness.
- SaaS-style managed service:
  - You mostly own identity, tenant isolation, and data governance.

## Internal Mechanics
### Region and AZ topology
- A region is a geographic control boundary composed of multiple AZs.
- An AZ is an isolated datacenter failure domain with its own power, cooling, and networking.
- A subnet belongs to exactly one AZ.
- "Multi-AZ" only works if every critical tier actually spans AZs.

Operationally useful rule:

- Stateless services: spread across at least three AZs when the service and budget justify it.
- Stateful services: confirm the replication or failover mode is really cross-AZ, not merely deployed in a multi-AZ VPC.

### Core networking primitives
- VPC:
  - Isolated virtual network and address space boundary.
- Subnet:
  - AZ-scoped slice of a VPC CIDR.
- Route table:
  - Decides where packets go from that subnet.
- Internet Gateway:
  - Internet ingress/egress path for public resources.
- NAT Gateway:
  - Outbound internet path for private resources.
- Gateway and Interface Endpoints:
  - Private connectivity to AWS services without routing through the public internet.
- Transit Gateway / VPC peering:
  - Interconnect VPCs and accounts.
- Direct Connect / VPN:
  - Connect on-prem or colo environments into AWS.

Network incidents are often route design problems, not host problems.

### Shared responsibility as an operations model
The shared responsibility model matters because incident ownership follows it.

- Disk failure inside an EC2 host:
  - Provider concern.
- Security group exposing a database to the internet:
  - Customer concern.
- RDS engine patch cadence:
  - AWS applies and schedules pieces of it, but you still choose maintenance windows, backups, and compatibility testing.

Most expensive cloud incidents are not caused by the provider breaking. They are caused by customers misunderstanding where the responsibility line moved for a given service type.

### Managed vs self-managed tradeoffs
Managed services usually cost more on the raw bill than "EC2 plus open-source software," but they buy down:

- Operator toil.
- Patch management.
- Failover automation.
- Backup and restore mechanics.
- Capacity replacement during hardware failure.

Self-managing is rational when:

- The workload shape is unusual enough that the managed service is a poor fit.
- The team already has strong operational maturity.
- Compliance or hardware requirements force lower-level control.

This is common in AI systems:

- Bare metal is often better for long training runs that need deterministic GPU topology and minimal virtualization overhead.
- Cloud is strong for burst capacity, inference fleets, control planes, experiment environments, and adjacent managed services.

### Purchase models for AI infrastructure
Think in workload classes:

- On-Demand:
  - Highest flexibility, highest hourly price.
  - Good for urgent capacity and unpredictable traffic.
- Spot:
  - Much lower price, interruption risk.
  - Good for checkpointable training, batch inference, and fault-tolerant workers.
- Reserved capacity / Savings Plans:
  - Commitments against stable baseline demand.
  - Good for always-on inference or persistent control-plane services.

Spot is only cheap if the workload is restartable. Without checkpoint/restart, a low sticker price can still produce a high cost per successful training run.

### Hidden bill drivers
The most common "nothing changed but the bill exploded" drivers are:

- Larger or more instances running longer.
- NAT gateway hourly and per-GB charges.
- Cross-AZ data transfer from badly placed tiers.
- S3 request growth from small-object fanout or retry storms.
- Forgotten snapshots, unattached volumes, or stale environments.

The right first pass is to inspect cost by service, by tag, and by account before doing workload-level forensics.

## Operational Relevance
- Blast radius is an architecture choice:
  - Account boundaries, AZ spread, and subnet placement determine whether mistakes stay local.
- Cost control is a topology choice:
  - NAT placement, endpoint usage, and cross-AZ design materially change bills.
- Managed-service selection is a staffing decision:
  - The cheaper bill line item is often the more expensive operating model.
- Cloud for AI is usually hybrid:
  - Baseline services and inference in cloud, specialized training capacity on bare metal or carefully selected cloud pools.

Useful first-pass commands:

```bash
aws ec2 describe-availability-zones
aws ec2 describe-route-tables
aws ec2 describe-nat-gateways
aws ce get-cost-and-usage --time-period Start=2026-03-01,End=2026-03-31 --granularity=DAILY --metrics UnblendedCost
aws health describe-events --filter '{"services":["EC2","RDS","ELASTICLOADBALANCING"]}'
```

## Debugging / Failure Scenarios
### Scenario: Spot interruption during training
For interruption to be non-fatal, the system needs:

- Frequent durable checkpoints.
- Job metadata that records exact training/data position.
- Worker termination handling to flush state before instance loss.
- Scheduler logic that resubmits or reschedules the job.

If any of those is missing, the true cost of Spot is the recompute budget, not the discount rate.

### Scenario: one AZ fails
Ask the questions in order:

1. Which resources were single-AZ by design: subnets, NAT gateways, EBS-backed single-node systems, node groups?
2. Did the load balancer and autoscaling group span the surviving AZs?
3. Did the database actually have synchronous or managed cross-AZ failover enabled?
4. Are you paying unexpected cross-AZ transfer because the steady state was already imbalanced before the failure?

Multi-AZ only works when steady-state placement is balanced before the failure arrives.

### Scenario: cloud bill grows 3x in 60 days
Work top-down:

1. Cost Explorer or CUR by service.
2. Cost by account and environment.
3. Cost by tag: team, project, service.
4. Usage quantity changes: hours, GB, requests, data transfer.
5. Resource inventory diff: new instances, larger node groups, new NAT gateways, snapshots, or runaway batch jobs.

Do not start with isolated resource inspection. Start with spend shape, then chase the outlier service.

### Scenario: bare-metal training cluster needs AWS connectivity
The options are:

- Site-to-site VPN:
  - Fastest to stand up, lowest predictability, internet-based.
- Direct Connect:
  - More predictable latency and bandwidth, better for sustained transfer, more lead time and fixed cost.
- Public internet with application-level encryption:
  - Sometimes adequate for non-sensitive bulk movement or temporary bootstrap.

The right answer depends on required bandwidth, transfer regularity, security posture, and whether occasional jitter is acceptable.

## Observability
- Availability and reachability:
  - AWS Health events.
  - Route table state.
  - Reachability Analyzer output.
  - VPC Flow Logs.
- Resilience posture:
  - Percent of instances or pods spread across AZs.
  - Load balancer healthy targets by AZ.
  - Managed database failover status and replica lag.
- Cost and capacity:
  - Spend by service, account, tag, and purchase option.
  - NAT bytes processed.
  - Cross-AZ data transfer.
  - Spot interruption rate and lost-work estimate.

Derived signals worth tracking:

- Failure-adjusted cost:
  - `cloud_cost / successful_jobs_or_requests`
- Cross-AZ leakage:
  - `cross_az_bytes / total_service_bytes`
- Idle environment tax:
  - spend for non-production resources outside business hours

## References
- AWS Well-Architected Framework: https://docs.aws.amazon.com/wellarchitected/
- AWS Shared Responsibility Model: https://aws.amazon.com/compliance/shared-responsibility-model/
- Amazon VPC concepts: https://docs.aws.amazon.com/vpc/latest/userguide/what-is-amazon-vpc.html
- VPC endpoints: https://docs.aws.amazon.com/vpc/latest/privatelink/vpc-endpoints.html
- AWS Direct Connect: https://docs.aws.amazon.com/directconnect/
- EC2 Spot Instances: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/using-spot-instances.html

## Labs
**Hands-on Lab**
Model a three-tier AWS service in a diagram and CLI worksheet: internet-facing ALB, private application tier, private database tier, and one AWS service accessed through a VPC endpoint instead of NAT. Validate that you can explain every route-table decision on the request path and on the outbound dependency path.

Validation criteria:
- You can identify which hops are internet-routed, privately routed, and cross-AZ.
- You can name the exact failure domain for each tier.

**Incident Drill**
Simulate an AZ loss for a service that uses a single NAT gateway and uneven subnet placement. Determine which workloads lose egress, which survive, and which costs rise because traffic starts hairpinning through another AZ.

**Design Prompt**
Design a hybrid AI platform where model training runs on bare metal but metadata services, artifact storage, feature APIs, and online inference run in AWS. Justify the trust boundary, connectivity method, and purchase model for each workload class.
