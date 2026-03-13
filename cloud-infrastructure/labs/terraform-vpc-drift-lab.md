---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - cloud-infrastructure/iac-and-terraform.md
---

# Lab: Terraform VPC Provisioning and Drift Detection

**Type**: Hands-on Lab
**Section**: cloud-infrastructure/iac-and-terraform.md
**Difficulty**: Intermediate
**Time**: 60-90 min
**Requirements**: AWS account; Terraform 1.5+; AWS CLI; IAM permissions for VPC, EC2, Elastic IP, and route table operations

## Objective

Provision a small AWS VPC with Terraform, intentionally create drift in the AWS console, and then use `terraform plan`, `terraform state`, `terraform apply -refresh-only`, `terraform import`, and `terraform apply` to bring Terraform and AWS back into agreement. The goal is to make drift visible as an operational problem rather than an abstract concept.

## Prerequisites

### Software

- `terraform version`
- `aws --version`
- `jq --version`

### AWS prerequisites

- An AWS CLI profile with permissions to create and destroy:
  - VPCs
  - subnets
  - internet gateways
  - NAT gateways
  - route tables
  - Elastic IPs
- At least two available Availability Zones in the selected region

### Prior Reading

- [Terraform in Cloud Operations](../iac-and-terraform.md)

## Setup

Create a clean working directory:

```bash
mkdir -p ~/labs/cloud/terraform-vpc-drift
cd ~/labs/cloud/terraform-vpc-drift
```

Set a region and confirm credentials:

```bash
export AWS_REGION=us-west-2
export AWS_PROFILE=default
aws sts get-caller-identity
```

Expected output:

```json
{
  "UserId": "AIDA...",
  "Account": "123456789012",
  "Arn": "arn:aws:iam::123456789012:user/your-user"
}
```

Create `variables.tf`:

```hcl
variable "aws_region" {
  type    = string
  default = "us-west-2"
}

variable "name_prefix" {
  type    = string
  default = "tf-vpc-drift"
}
```

Create `main.tf`:

```hcl
terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 5.0"
    }
  }
}

provider "aws" {
  region = var.aws_region
}

data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  azs = slice(data.aws_availability_zones.available.names, 0, 2)

  common_tags = {
    Lab         = "terraform-vpc-drift"
    ManagedBy   = "terraform"
    Environment = "lab"
  }
}

resource "aws_vpc" "main" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_hostnames = true
  enable_dns_support   = true

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-vpc"
  })
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-igw"
  })
}

resource "aws_subnet" "public_a" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.42.0.0/24"
  availability_zone       = local.azs[0]
  map_public_ip_on_launch = true

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-public-a"
    Tier = "public"
  })
}

resource "aws_subnet" "public_b" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = "10.42.1.0/24"
  availability_zone       = local.azs[1]
  map_public_ip_on_launch = true

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-public-b"
    Tier = "public"
  })
}

resource "aws_subnet" "private_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.42.10.0/24"
  availability_zone = local.azs[0]

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-private-a"
    Tier = "private"
  })
}

resource "aws_subnet" "private_b" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.42.11.0/24"
  availability_zone = local.azs[1]

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-private-b"
    Tier = "private"
  })
}

resource "aws_eip" "nat" {
  domain = "vpc"

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-nat-eip"
  })
}

resource "aws_nat_gateway" "main" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public_a.id

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-nat"
  })

  depends_on = [aws_internet_gateway.main]
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-public-rt"
  })
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.main.id
  }

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-private-rt"
  })
}

resource "aws_route_table_association" "public_a" {
  subnet_id      = aws_subnet.public_a.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "public_b" {
  subnet_id      = aws_subnet.public_b.id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table_association" "private_a" {
  subnet_id      = aws_subnet.private_a.id
  route_table_id = aws_route_table.private.id
}

resource "aws_route_table_association" "private_b" {
  subnet_id      = aws_subnet.private_b.id
  route_table_id = aws_route_table.private.id
}
```

Create `outputs.tf`:

```hcl
output "vpc_id" {
  value = aws_vpc.main.id
}

output "public_subnet_ids" {
  value = [aws_subnet.public_a.id, aws_subnet.public_b.id]
}

output "private_subnet_ids" {
  value = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}

output "public_route_table_id" {
  value = aws_route_table.public.id
}

output "private_route_table_id" {
  value = aws_route_table.private.id
}
```

Initialize Terraform:

```bash
terraform init
```

Expected output highlights:

```text
Initializing the backend...
Initializing provider plugins...
- Finding hashicorp/aws versions matching ">= 5.0.0"...
- Installed hashicorp/aws ...
Terraform has been successfully initialized!
```

## Exercises

### Exercise 1: Apply the baseline VPC

Preview and apply:

```bash
terraform plan -out=tfplan
terraform apply tfplan
```

Expected output highlights:

```text
Plan: 12 to add, 0 to change, 0 to destroy.
Apply complete! Resources: 12 added, 0 changed, 0 destroyed.
```

Inspect the resulting state objects:

```bash
terraform state list
terraform output
```

Expected resources include:

```text
aws_eip.nat
aws_internet_gateway.main
aws_nat_gateway.main
aws_route_table.private
aws_route_table.public
aws_route_table_association.private_a
aws_route_table_association.private_b
aws_route_table_association.public_a
aws_route_table_association.public_b
aws_subnet.private_a
aws_subnet.private_b
aws_subnet.public_a
aws_subnet.public_b
aws_vpc.main
```

### Exercise 2: Create drift in the AWS console

Make two manual changes in the AWS console:

1. Open `VPC -> Subnets`, find the subnet tagged `tf-vpc-drift-public-a`, and change its `Name` tag to `tf-vpc-drift-public-a-drifted`.
2. Open `VPC -> Route Tables`, find the subnet `tf-vpc-drift-private-b`, and change its route-table association from the private route table to the public route table.

Why these two edits:

- Tag drift should show up as an in-place update: `~`
- Route-table association drift should show up as a replacement: `-/+`

Now run:

```bash
terraform plan
```

Expected diff highlights:

```text
  # aws_subnet.public_a will be updated in-place
  ~ resource "aws_subnet" "public_a" {
        id = "subnet-0abc1234"
      ~ tags = {
          ~ "Name" = "tf-vpc-drift-public-a-drifted" -> "tf-vpc-drift-public-a"
            "Lab"  = "terraform-vpc-drift"
        }
    }

  # aws_route_table_association.private_b must be replaced
-/+ resource "aws_route_table_association" "private_b" {
      ~ id             = "rtbassoc-0123abcd" -> (known after apply)
      ~ route_table_id = "rtb-0public1234" -> "rtb-0private5678" # forces replacement
        subnet_id      = "subnet-0def5678"
    }

Plan: 0 to add, 1 to change, 1 to destroy, 1 to add.
```

### Exercise 3: Inspect Terraform state and refresh it deliberately

List state again:

```bash
terraform state list
```

Inspect one resource before and after refresh-only. First inspect the route-table association:

```bash
terraform state show aws_route_table_association.private_b
```

Run a refresh-only apply:

```bash
terraform apply -refresh-only
```

Terraform documents `-refresh-only` as a planning mode that updates state and root outputs without applying configuration changes. This is useful when you want Terraform's state to reflect reality before deciding how to reconcile the drift.

Expected output highlights:

```text
Note: Objects have changed outside of Terraform
...
Apply complete! Resources: 0 added, 0 changed, 0 destroyed.
```

Inspect the drifted subnet in state:

```bash
terraform state show aws_subnet.public_a
```

Expected highlight:

```text
tags = {
  "Name" = "tf-vpc-drift-public-a-drifted"
  "Lab"  = "terraform-vpc-drift"
}
```

Now ask Terraform how it would reconcile the now-refreshed state back to code:

```bash
terraform plan
```

You should still see the same logical changes, but now you know the state file also reflects the drifted reality.

### Exercise 4: Reconcile the drift

Apply the declared configuration:

```bash
terraform apply
```

Expected output highlights:

```text
Apply complete! Resources: 0 added, 1 changed, 1 destroyed, 1 added.
```

Confirm you are back to a clean state:

```bash
terraform plan
```

Expected output:

```text
No changes. Your infrastructure matches the configuration.
```

### Exercise 5: Import a console-created route table

Create a new route table outside Terraform in the AWS console:

1. Open `VPC -> Route Tables`
2. Choose `Create route table`
3. Select the lab VPC
4. Name it `tf-vpc-drift-console-import`
5. Do not associate it to a subnet

Append this resource to `main.tf`:

```hcl
resource "aws_route_table" "console_import" {
  vpc_id = aws_vpc.main.id

  tags = merge(local.common_tags, {
    Name = "${var.name_prefix}-console-import"
  })
}
```

Before importing, Terraform believes it needs to create that object:

```bash
terraform plan
```

Expected output highlight:

```text
  # aws_route_table.console_import will be created
  + resource "aws_route_table" "console_import" {
      + id     = (known after apply)
      + vpc_id = "vpc-0abc1234"
    }

Plan: 1 to add, 0 to change, 0 to destroy.
```

Find the AWS route-table ID:

```bash
aws ec2 describe-route-tables \
  --filters "Name=tag:Name,Values=tf-vpc-drift-console-import" \
            "Name=vpc-id,Values=$(terraform output -raw vpc_id)" \
  --query 'RouteTables[0].RouteTableId' \
  --output text
```

Import it:

```bash
terraform import aws_route_table.console_import rtb-0123456789abcdef0
```

Expected output highlights:

```text
aws_route_table.console_import: Import prepared!
aws_route_table.console_import: Refreshing state... [id=rtb-0123456789abcdef0]
Import successful!
```

Confirm the object is now bound to a single Terraform address:

```bash
terraform state show aws_route_table.console_import
terraform plan
```

Expected final output:

```text
No changes. Your infrastructure matches the configuration.
```

## Validation

Run the full validation sequence:

```bash
terraform state list | sort
terraform output
terraform plan
```

Pass criteria:

- Both manual drift cases were visible in `terraform plan`
- You observed both `~` and `-/+` diff types
- `terraform apply -refresh-only` updated state without reconciling the live infrastructure
- `terraform import` bound the console-created route table to exactly one Terraform address
- The final `terraform plan` prints `No changes. Your infrastructure matches the configuration.`

## Teardown

Destroy all resources:

```bash
terraform destroy
```

If the NAT gateway delays destruction, wait for AWS to release it and re-run the command once.

## Discussion

This lab demonstrates the real operational meaning of Terraform state:

- `terraform plan` is your primary drift detector
- `terraform apply -refresh-only` is the safe way to update state from reality before deciding on reconciliation
- `terraform import` is how you adopt existing infrastructure without recreating it
- route-table associations are a good example of resources that often replace instead of update

In production, the same workflow belongs in CI-backed Terraform delivery with remote state, locking, and change review. The important operational habit is not memorizing commands. It is refusing to "fix" drift by guessing.
