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
1. An EC2 instance cannot reach S3. How do you rule out DNS, route tables, VPC endpoints, security groups, NACLs, IAM, and bucket policy in a useful order?
2. What security problem does IMDSv2 solve, and what older software patterns commonly break when you enforce it?
3. A pod in EKS needs to write to S3. What are the required IAM, OIDC, Kubernetes, and network pieces?
4. When should you choose ALB over NLB for AI inference ingress?
5. Why is a private subnet with NAT different from a private subnet with VPC endpoints?
6. How do security groups and NACLs differ operationally, and why are NACLs rarely the first thing to change?
7. What is `iam:PassRole`, and why does it cause so many deployment failures?
8. Which EC2 families matter for AI workloads, and what operational constraint matters more than raw GPU count?
9. How do Spot interruption notices become clean pod eviction or checkpoint activity instead of abrupt job loss?
10. What does EKS actually manage for you, and what remains your problem?

## Mental Model
Most AWS incidents reduce to one of four planes:

- Identity:
  - Who is allowed to do the action.
- Network:
  - Can packets reach the destination and return.
- Compute:
  - Did the workload get the right instance shape, placement, and lifecycle behavior.
- Service control plane:
  - Did the managed service or cluster converge on the desired state.

The fastest operators debug in that order instead of treating every failure like a generic "AWS problem."

## Control Flow / Architecture
### Core AWS request path
For a typical production API:

1. DNS resolves to ALB or NLB.
2. Load balancer targets instances or Kubernetes services across multiple AZs.
3. Instances or pods run in private subnets with security-group-controlled access.
4. Workloads obtain AWS credentials from instance profiles, IRSA, or EKS Pod Identity.
5. Data leaves the VPC through service endpoints, NAT, or private connectivity.

### Concrete AWS calibration points
A few numbers keep AWS debugging grounded:

- EC2 launches for ordinary production fleets usually settle in roughly `30-90 seconds`, so "capacity is slow" and "capacity is unavailable" are different failure classes.
- EBS `gp3` starts at `3000 IOPS` and `125 MB/s` baseline throughput before extra provisioning, so a node can be healthy at the compute layer and still bottleneck on attached volume defaults.
- S3 request pricing is often on the order of `$0.0004` per `1,000` GET requests and `$0.005` per `1,000` PUT/COPY/POST/LIST requests, which is why tiny-object fanout can become both a cost and latency problem.

### Credential path
For EC2:

1. Instance profile attaches an IAM role.
2. Application requests credentials from the Instance Metadata Service.
3. Temporary credentials are rotated automatically.

For EKS IRSA:

1. Kubernetes service account is annotated with an IAM role ARN.
2. Pod receives projected service account token.
3. AWS STS exchanges that token against the cluster OIDC provider.
4. Pod receives scoped temporary credentials.

### Managed Kubernetes control split
EKS manages the Kubernetes control plane lifecycle.
You still manage:

- Node groups or Karpenter behavior.
- CNI/IP capacity.
- Admission policy, RBAC, storage classes, and workload policy.
- Observability, upgrades, and cost controls.

## Internal Mechanics
### VPC design patterns
Useful baseline design:

- Large enough CIDR to support future node growth and pod IP consumption.
- One subnet belongs to exactly one AZ, so true multi-AZ application tiers need separate subnets in each participating AZ.
- Separate public and private subnets in each AZ.
- Internet-facing LBs and NAT gateways in public subnets.
- Application compute in private subnets.
- VPC endpoints for high-volume AWS service access to reduce NAT dependence.

In EKS, subnet sizing is not just node count math. The VPC CNI allocates pod IPs from subnet CIDRs, so small subnets can become the actual scaling bottleneck before EC2 quotas do.

### Security groups vs NACLs
- Security groups:
  - Stateful.
  - Applied to ENIs or instances.
  - Primarily allow rules.
  - Best tool for workload-to-workload traffic policy.
- NACLs:
  - Stateless.
  - Applied at subnet boundary.
  - Allow and deny rules.
  - Useful for broad subnet guardrails, but easy to misread in bidirectional flows.

Operational rule:

- Start with security groups and routes.
- Only chase NACLs early if you know subnet-level policy is in use.

### IAM evaluation and role passing
IAM evaluation is simple in principle:

1. Explicit deny wins.
2. Explicit allow is required.
3. Everything else is implicit deny.

Two patterns matter operationally:

- `iam:PassRole`:
  - A deployer might be allowed to create an EC2 instance or EKS add-on but still fail because it cannot attach the role the service will assume.
- Temporary credentials everywhere:
  - Prefer roles via instance profiles, IRSA, or EKS Pod Identity over static keys.

### IMDSv2
IMDSv2 adds a session token requirement before metadata access. It reduces the blast radius of SSRF-style attacks and accidental metadata exposure from poorly isolated processes.

Enforcing it commonly breaks:

- Old bootstrap scripts that curl metadata without requesting a token.
- Old SDKs or agents.
- Container workloads with incorrect hop-limit or metadata proxy assumptions.

### EC2 instance families for AI
Representative AWS families:

- `p4d.24xlarge`:
  - 8x A100-class training GPUs and high-bandwidth networking.
- `p5.48xlarge`:
  - 8x H100-class training GPUs and much higher aggregate network bandwidth for large distributed jobs.
- `g5`:
  - A10G-based instances frequently used for lower-cost inference and GPU-enabled services.

The raw accelerator is only part of the decision. For distributed training, the real constraint is often:

- EFA support.
- Placement-group fit.
- Cross-node network quality.
- Capacity availability in the chosen region.

### Placement groups and EFA
- Cluster placement groups:
  - Optimize for low-latency, high-throughput east-west traffic.
- Partition placement groups:
  - Reduce correlated failure risk across partitions.
- EFA:
  - AWS's high-performance network interface path for tightly coupled MPI and NCCL workloads.

If the instance family supports excellent GPU performance but the job is placed without the needed network locality, the fleet still underdelivers.

### EKS data-plane identity
EKS has two common pod-to-AWS identity patterns:

- IRSA:
  - Mature, explicit, OIDC-based, still common.
- EKS Pod Identity:
  - Newer EKS-managed identity attachment flow that reduces some IRSA-specific setup overhead.

You need at least:

- A least-privilege IAM policy.
- A role trusted by the cluster identity mechanism.
- A service account bound to the workload.
- Network path to the target service.

Identity success without network reachability is still failure.

### ALB vs NLB
- ALB:
  - Layer 7 HTTP/HTTPS.
  - Path and host routing, WAF integration, HTTP-aware features.
- NLB:
  - Layer 4 TCP/UDP/TLS.
  - Lower overhead, static IP support, useful when connection preservation or non-HTTP protocols matter.

For AI inference:

- ALB fits HTTP APIs and path-based routing.
- NLB fits gRPC, raw TCP, or cases where minimizing L7 mediation matters more than routing features.

### CloudWatch and event visibility
CloudWatch is the default aggregation plane for:

- AWS service metrics.
- Custom application metrics.
- Logs and log queries.
- Alarms and event-based automation.

For production operations, CloudWatch alone is not enough. You usually pair it with:

- CloudTrail for API audit.
- VPC Flow Logs for network forensics.
- Cost Explorer or CUR for spend visibility.

### Spot operational patterns
Spot usage becomes operationally safe when you combine:

- Diversified instance pools.
- Mixed instance autoscaling or Karpenter requirements.
- Interruption notice handling.
- Checkpoint or graceful pod eviction behavior.

The two-minute interruption notice is not time to invent a recovery plan. It is time to run the recovery plan you already tested.

## Operational Relevance
- AWS core competence is mostly graph reasoning:
  - identity edges, route edges, and dependency edges.
- Most failed deploys are authorization or role-passing mistakes, not broken services.
- Most private-network outages are route or endpoint mistakes, not "the VPC is down."
- EKS success depends as much on IP management and node provisioning as on Kubernetes objects.
- Common concrete failure signatures worth recognizing early:
  - `InsufficientInstanceCapacity` during scale-out means the region or AZ cannot currently satisfy the requested shape.
  - S3 `503 SlowDown` usually means client fanout, retry behavior, or prefix concentration is the real issue.
  - Rising EBS queue depth with flat CPU and network often means the attached volume configuration is the current bottleneck, not the instance family.

Useful commands:

```bash
aws ec2 describe-instances --instance-ids i-0123456789abcdef0 \
  --query 'Reservations[].Instances[].{State:State.Name,LaunchTime:LaunchTime,Subnet:SubnetId,SecurityGroups:SecurityGroups[].GroupId}'
aws ec2 describe-security-groups --group-ids sg-1234567890abcdef0
aws ec2 describe-network-acls --filters Name=association.subnet-id,Values=subnet-1234
aws ec2 describe-route-tables --filters Name=association.subnet-id,Values=subnet-1234
aws ec2 describe-vpc-endpoints --filters Name=vpc-id,Values=vpc-1234
aws cloudtrail lookup-events --lookup-attributes AttributeKey=EventName,AttributeValue=PassRole
aws sts get-caller-identity
aws eks describe-cluster --name my-cluster
kubectl describe serviceaccount my-app
kubectl get events --sort-by=.lastTimestamp
```

## Debugging / Failure Scenarios
### Scenario: EC2 instance cannot reach S3
Use this sequence:

1. Confirm name resolution and target path:
  - Is traffic intended to use a gateway endpoint, interface endpoint, or NAT path?
2. Check route tables for the source subnet.
3. Check instance security-group egress.
4. Check subnet NACLs only after routes and SGs are sane.
5. Verify instance role credentials with `aws sts get-caller-identity`.
6. Check bucket policy and VPC endpoint policy if one exists.

This order works because IAM and bucket policy failures look very different from path failures. Do not mix them together.

### Scenario: IMDSv2 enforcement breaks bootstrapping
Likely causes:

- User-data script does not request session token.
- Old AMI baked with outdated agents.
- Container or proxy path to metadata depends on IMDSv1 assumptions.

Fastest validation:

```bash
TOKEN=$(curl -X PUT "http://169.254.169.254/latest/api/token" \
  -H "X-aws-ec2-metadata-token-ttl-seconds: 21600")
curl -H "X-aws-ec2-metadata-token: $TOKEN" \
  http://169.254.169.254/latest/meta-data/iam/security-credentials/
```

### Scenario: EKS pod needs S3 access
Checklist:

1. OIDC provider associated with the cluster.
2. IAM role trust policy matches the service account identity.
3. S3 permissions attached to the role.
4. Service account annotation or Pod Identity association in place.
5. Pod runs with the expected service account.
6. Network path to S3 exists through a gateway endpoint or NAT.

If any step is missing, the pod either gets no credentials or usable credentials with no path.

### Scenario: Spot instance interrupted mid-training
Within the notice window you want:

1. Interruption event captured by node termination handler or local agent.
2. Pod marked for eviction or training process sent graceful shutdown.
3. Final checkpoint or progress marker flushed.
4. Scheduler resubmits onto replacement capacity.

If the checkpoint duration is longer than the notice window, the design is already wrong.

## Observability
- Identity:
  - CloudTrail API failures.
  - STS assume-role failures.
  - Service-account to role mismatch events.
- Network:
  - VPC Flow Logs.
  - Route-table and endpoint inventory drift.
  - ALB/NLB healthy target counts by AZ.
- Compute and orchestration:
  - EC2 status checks.
  - Node group scaling activity.
  - Pod pending reasons and interruption events.
- Control-plane and service metrics:
  - CloudWatch alarms for ALB, NAT Gateway, EKS control plane, and S3 error rates.

High-signal derived metrics:

- Pod IP exhaustion risk:
  - available subnet IPs vs projected max pods
- Spot recovery efficiency:
  - interrupted nodes vs successfully rescheduled pods within target window
- IAM deploy failure rate:
  - failed creates/updates caused by auth or `PassRole`

## References
- Amazon VPC User Guide: https://docs.aws.amazon.com/vpc/latest/userguide/what-is-amazon-vpc.html
- Security groups and network ACLs: https://docs.aws.amazon.com/vpc/latest/userguide/VPC_Security.html
- EC2 Instance Metadata Service: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/configuring-instance-metadata-service.html
- EC2 accelerated computing instances: https://docs.aws.amazon.com/ec2/latest/instancetypes/ac.html
- Amazon EKS IAM roles for service accounts: https://docs.aws.amazon.com/eks/latest/userguide/iam-roles-for-service-accounts.html
- Amazon EKS Pod Identity: https://docs.aws.amazon.com/eks/latest/userguide/pod-identities.html
- Amazon EKS Best Practices: https://aws.github.io/aws-eks-best-practices/
- EC2 Spot interruption notices: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/spot-instance-termination-notices.html

## Labs
**Hands-on Lab**
Create a small EKS cluster with one On-Demand node group and one Spot node group, then deploy a workload that accesses S3 with IRSA or EKS Pod Identity. Validate both credential delivery and pod rescheduling during a simulated Spot interruption.

Validation criteria:
- The pod can read or write the target S3 bucket without static credentials.
- The workload remains available after one Spot node is interrupted or drained.

**Incident Drill**
Break S3 access for one workload in three different ways: remove the IAM permission, remove the gateway endpoint route, and add a subnet NACL deny. Practice identifying the failure domain from the observable symptoms instead of guessing.

**Design Prompt**
Design an AWS landing zone for an AI platform with separate accounts for shared services, experimentation, training, and production inference. Explain the VPC topology, identity model, and where you would allow internet egress.
