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
1. `terraform plan` shows a resource will be destroyed and recreated. What are the most common causes, and how do you prove which one applies before you merge?
2. Two engineers run `terraform apply` at the same time. What happens with and without state locking?
3. A resource was created manually in the console. How do you bring it under Terraform management without replacing it?
4. `terraform apply` times out halfway through. Which resources are real, which are only in state, and how do you resume safely?
5. When are workspaces useful, and when do they hide environment differences that should be explicit in code?
6. When should you use `depends_on`, and when does it merely mask a poor resource model?
7. Why is state the most dangerous file in the Terraform estate?
8. How do module versioning and input boundaries prevent platform teams from turning Terraform into an unreviewable monolith?
9. What testing layers actually catch production-breaking Terraform changes before apply?
10. When is `-target` the right operational escape hatch, and when is it a trap?

## Mental Model
Terraform manages a graph of desired infrastructure and a state snapshot that maps that graph to real provider objects.

Three implications follow:

- Configuration is not enough without valid state.
- State is not enough without reviewed configuration.
- Safe Terraform operations depend on serialized applies, explicit review of diffs, and controlled refactors of resource addresses.

Treat Terraform as infrastructure change control, not just a templating engine.

## Control Flow / Architecture
### Standard delivery loop
1. Engineer updates HCL.
2. `terraform init` installs providers and configures backend.
3. `terraform plan` compares configuration, state, and provider-read reality.
4. Human or CI reviews the diff.
5. `terraform apply` executes graph changes and writes updated state.

### Recommended production pipeline
- Pull request:
  - `fmt`, `validate`, lint, static analysis, and plan.
- Merge:
  - gated apply from CI or an approved control plane.
- Backend:
  - remote state with locking and versioning.
- Governance:
  - policy checks and module version pinning.

### Execution-time calibration
Concrete timing and size anchors help separate normal Terraform behavior from provider trouble:

- a `terraform plan` over a stack with on the order of `~100` resources often finishes in tens of seconds, not milliseconds
- an apply touching on the order of `~500` resources often takes `5-15 minutes`, depending on provider APIs and replacement count
- small-to-medium state files often land around `~1 KB` per managed resource before outputs, provider metadata, and large attribute payloads add overhead

These are heuristics, not guarantees. They are useful because a plan that suddenly jumps from tens of seconds to many minutes usually means API slowness, excessive drift, or a much larger graph than the team thinks it owns.

### Import and refactor flow
1. Write the configuration that matches the existing object.
2. Import the object into the correct resource address.
3. Run plan until the diff is either empty or clearly intentional.
4. If resource addresses changed, use `terraform state mv` or `moved` blocks to preserve identity.

## Internal Mechanics
### Core HCL building blocks
- Resources:
  - Objects Terraform creates or manages.
- Data sources:
  - Read existing provider objects without managing them.
- Variables:
  - Interface to a module.
- Outputs:
  - Export values to other stacks or consumers.
- Locals:
  - Normalize or derive values inside the module.
- Providers:
  - Plugins that translate Terraform graph operations to cloud APIs.

### What state contains
State records:

- Resource addresses.
- Provider-specific IDs.
- Dependency relationships and selected attributes.
- Output values.

Why it is dangerous:

- Losing or corrupting state breaks Terraform's mapping between code and real infrastructure.
- Editing state manually can create drift or accidental replacement that no code review will reveal.

### Remote backends and locking
Production Terraform should use remote state and serialized writes.

Current and common patterns:

- HCP Terraform / Terraform Cloud:
  - integrated remote execution and locking.
- S3 backend:
  - remote object storage for state, with locking support handled explicitly by backend configuration and workflow.
- Legacy estates:
  - often still use S3 for state plus DynamoDB-based locking; this pattern remains common even as backend capabilities evolve.

The operational rule is stable even if the implementation changes: object storage without locking is unsafe for shared use.

Practical guidance:

- set a non-zero lock wait such as `-lock-timeout=5m` for shared environments
- treat repeated lock contention as a delivery-system problem, not as a reason to disable locking

### Drift and refresh
Drift means real infrastructure no longer matches what Terraform believes or what configuration declares.

Typical sources:

- Manual console edits.
- External controllers modifying tags or attributes.
- Provider/API defaults changing over time.

Useful commands:

```bash
terraform plan
terraform apply -refresh-only
terraform state list
terraform state show aws_instance.example
```

`apply -refresh-only` is safer than treating state repair as an undocumented side effect.

### Module design
Good modules are:

- Scoped:
  - one concern, one bounded lifecycle.
- Opinionated:
  - safe defaults, not every provider knob exposed.
- Versioned:
  - consumers pin releases.
- Observable:
  - outputs and tags make downstream operations easier.

Bad modules usually fail by becoming mini-platforms with dozens of variables and unclear ownership.

### Workspaces vs separate directories
Workspaces are useful when:

- The configuration is materially identical across environments.
- Only a small parameter set changes.

Separate directories or stacks are better when:

- Environment topology differs.
- Compliance or blast radius boundaries differ.
- You need distinct review and release cadence.

Workspace isolation is state isolation, not full environment isolation.

### Dependency graph and lifecycle control
Terraform infers most ordering from references. Use explicit `depends_on` only when the real dependency is not encoded in attribute references.

Common advanced controls:

- `create_before_destroy`:
  - reduce downtime for replace operations.
- `ignore_changes`:
  - accept controlled external mutation, but use sparingly.
- `prevent_destroy`:
  - protect critical stateful resources from accidental deletion.
- `moved` blocks:
  - preserve resource identity during refactors.

### Testing Terraform
Use multiple layers:

- `terraform fmt`:
  - consistency.
- `terraform validate`:
  - syntax and graph sanity.
- `terraform plan`:
  - behavioral test of proposed change.
- `tflint`:
  - provider and style linting.
- `tfsec` or `checkov`:
  - static security analysis.
- Terratest:
  - integration validation against real provider APIs.

For production, plan review is not optional. It is the last safe checkpoint before irreversible infrastructure changes.

## Operational Relevance
- Terraform failures are usually state-management or review failures, not HCL syntax failures.
- Module boundaries directly affect the blast radius of every change.
- Drift detection is an operational control:
  - if people keep changing the console, Terraform loses authority.
- Shared backends without locking turn small changes into race conditions.

Useful commands:

```bash
terraform init
terraform validate
terraform plan -out=tfplan
terraform show -json tfplan
terraform import aws_instance.example i-0123456789abcdef0
terraform state mv aws_subnet.old module.vpc.aws_subnet.private_a
terraform graph
```

## Debugging / Failure Scenarios
### Scenario: unexpected destroy and recreate
Most common causes:

1. Immutable argument changed.
2. Resource address changed because of `count`, `for_each`, or module refactor.
3. Provider schema change or API readback difference makes Terraform believe replacement is required.

Debugging sequence:

1. Read the exact attribute marked `forces replacement`.
2. Check whether resource address changed in code history.
3. Confirm provider version change and provider changelog if behavior seems new.
4. Decide whether to preserve identity with `moved` block, `state mv`, or a phased migration.

### Scenario: concurrent apply with no lock
Without locking:

- Both applies can read the same starting state.
- Each may create or modify real resources independently.
- Last writer can overwrite state with a partial or stale view.

The end state can be worse than drift because Terraform may now have an internally inconsistent map of reality.

### Scenario: state lock timeout in a shared backend
Treat this as a coordination failure first.

Debugging sequence:

1. Confirm whether a legitimate apply is still running.
2. Check backend audit history or CI logs before touching the lock.
3. If the prior run crashed, confirm the last successful state write before force-unlocking.
4. Re-run `terraform plan` after the lock is cleared to prove state and provider reality still agree.

The trap is force-unlocking reflexively and then running a second apply against a half-finished first one.

### Scenario: `Error: Cycle` during plan
Most cycles come from one of three causes:

1. two modules exporting values that each other now require
2. overuse of `depends_on` to paper over an unclear model
3. data sources and managed resources depending on each other in the same graph

First diagnostic move:

```bash
terraform graph
```

Then remove the artificial edge or split the lifecycle so Terraform can build an acyclic graph again.

### Scenario: importing a manually created EC2 instance
Safe process:

1. Write the `aws_instance` configuration first.
2. Import with the exact address.
3. Run `terraform plan`.
4. Reconcile every diff until only intended deltas remain.

Import is not discovery. Terraform will not generate correct HCL for you.

### Scenario: apply times out halfway through
Interpretation:

- Some resources may already exist in the provider.
- Some may already be written to state.
- Some may exist only in the provider and need refresh or import.

Safe recovery sequence:

1. Re-run `terraform plan`.
2. Refresh state from the provider.
3. Import missing-but-real resources if necessary.
4. Only then re-apply.

Do not delete resources blindly to "get back to clean." That usually makes the outage worse.

## Observability
- Delivery pipeline:
  - plan count, apply count, failure rate, mean apply duration.
- State safety:
  - backend versioning enabled.
  - lock wait time and lock acquisition failures.
  - state file access audit logs.
- Change quality:
  - percent of plans with destroy actions.
  - drift findings per environment.
  - policy-check and static-analysis failure rate.
- Module health:
  - module version skew across environments.
  - mean time to upgrade provider and module versions.

High-signal derived indicators:

- Unsafe-change rate:
  - plans containing unreviewed destroy or replace actions
- Drift pressure:
  - count of out-of-band changes per environment per month
- Backend risk:
  - environments still lacking remote locking or state versioning

## References
- Terraform language documentation: https://developer.hashicorp.com/terraform/language
- Terraform state: https://developer.hashicorp.com/terraform/language/state
- S3 backend: https://developer.hashicorp.com/terraform/language/backend/s3
- `terraform import`: https://developer.hashicorp.com/terraform/cli/commands/import
- `terraform state mv`: https://developer.hashicorp.com/terraform/cli/commands/state/mv
- Terraform workspaces: https://developer.hashicorp.com/terraform/language/state/workspaces
- Terratest: https://terratest.gruntwork.io/

## Labs
**Hands-on Lab**
Provision a VPC with Terraform, change part of it out of band, and then use plan, refresh-only apply, and import to restore control. The lab should include one in-place update and one forced replacement so you can tell the difference in review.

Validation criteria:
- A final `terraform plan` shows no changes.
- You can explain why one diff was `~` and another was `-/+`.

**Incident Drill**
Simulate a broken shared-state workflow: one engineer changes a subnet route in the console while another merges a Terraform change against stale assumptions. Practice recovering to a clean state without deleting healthy infrastructure.

**Design Prompt**
Design a Terraform platform model for a company with separate AWS accounts for networking, shared services, training, and production inference. Explain module boundaries, backend strategy, locking, approval flow, and drift-detection policy.
