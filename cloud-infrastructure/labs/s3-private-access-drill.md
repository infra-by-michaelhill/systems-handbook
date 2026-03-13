---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - cloud-infrastructure/aws-core.md
---

# Incident Drill: Private S3 Access Failure

**Type**: Incident Drill
**Section**: cloud-infrastructure/aws-core.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

An internal batch service in a private subnet suddenly fails all S3 reads after a network change. Application logs only show `AccessDenied` and timeout-like retries. Your job is to determine whether the root cause is IAM, DNS, route tables, security groups, or a broken VPC endpoint policy.

## Setup

```bash
mkdir -p ~/labs/cloud-infrastructure/s3-private-access
cd ~/labs/cloud-infrastructure/s3-private-access
cat > evidence.txt <<'EOF'
service error: GetObject failed
aws sts get-caller-identity => arn:aws:sts::111122223333:assumed-role/batch-reader/i-0abc
dig s3.us-west-2.amazonaws.com => 52.218.x.x
curl https://s3.us-west-2.amazonaws.com => timeout from private subnet host
route table: 0.0.0.0/0 -> nat-gw-123, pl-68a54001 -> vpce-0abc123
security group egress: allow all
bucket policy: allows arn:aws:iam::111122223333:role/batch-reader
gateway endpoint policy:
{
  "Statement": [
    {
      "Effect": "Deny",
      "Principal": "*",
      "Action": "s3:*",
      "Resource": "*",
      "Condition": {
        "StringNotEquals": {
          "aws:PrincipalArn": "arn:aws:iam::111122223333:role/app-reader"
        }
      }
    }
  ]
}
EOF
```

## Exercises

### Exercise 1: Classify the failure surface
Write down:
- which identity the instance is actually using
- whether basic network egress appears available
- whether bucket policy alone explains the failure

### Exercise 2: Identify the dominant root cause
Use `evidence.txt` and answer:
- why the error can look like IAM even though the role is valid
- why the VPC endpoint path matters more than the NAT path here
- which exact policy statement is blocking access

### Exercise 3: Choose the first mitigation
Pick the smallest safe change:
- widen the bucket policy
- delete the VPC endpoint
- fix the endpoint policy principal
- move the host to a public subnet

Explain why the other options are worse.

### Exercise 4: Define the confirmation signals
List the first three signals you would check after mitigation:
- one data-plane signal
- one identity signal
- one routing signal

## Validation
You should conclude:
- instance identity is correct
- private S3 traffic is using the gateway endpoint path
- the endpoint policy denies the actual role in use
- the best first mitigation is fixing the endpoint policy, not widening bucket policy or changing subnet exposure

## Discussion
This is a cross-plane AWS failure pattern: the symptom looks like application auth trouble, but the decisive root cause lives in network-path-specific policy attached to the VPC endpoint.
