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

# Change Management

## Key Questions
Questions this page equips you to answer:

1. You are rolling out a new CUDA driver to 500 GPU nodes. What is the rollout strategy and what signals tell you to stop?
2. A feature flag system is unavailable. What should happen to the services that depend on it for their configuration?
3. A canary deployment shows 2% higher error rate than baseline. Is this a signal to abort? What additional information do you need?
4. A change is causing an incident. The change cannot be rolled back (it modified database schema). What are the options?

## Mental Model

Every change to a production system is a risk event. The goal of change management is not to eliminate risk (that would require eliminating changes, which eliminates value) — it is to size the risk to the confidence you have in the change and to make the risk reversible wherever possible.

The key distinction: **blast radius and reversibility are independent axes**. A change can have large blast radius but be instantly reversible (a feature flag toggle), or small blast radius but be irreversible (a database schema migration that drops a column). Managing both dimensions separately is the design principle behind progressive delivery, canary analysis, and two-phase database migrations.

## Control Flow / Architecture

### Risk assessment matrix

```
                 Reversible              Irreversible
High blast  │ Feature flag toggle    │ Database column drop
radius      │ Canary at 100% = OK    │ Irreversible schema migration
            │ Quick rollback         │ Handle with extreme caution
────────────┼────────────────────────┼──────────────────────────────
Low blast   │ Config change to 1%    │ Dependency pin version bump
radius      │ Canary deployment      │ Background data migration
            │ Standard approach      │ Careful but manageable
```

High blast radius + irreversible = requires formal change approval, off-hours window, and an explicit rollback plan for the non-schema-reversible components.

### Change velocity and reliability

Reducing change frequency is the wrong response to high change failure rates. Smaller, more frequent changes:
- Have smaller blast radius per change (less cumulative change per deployment).
- Are easier to roll back (one feature, not six bundled together).
- Are easier to attribute causally during incidents.
- Have fewer merge conflicts, which reduces bug introduction.

The correct response to high change failure rate is: reduce blast radius, improve pre-deployment testing, and add canary analysis. The wrong response is: release less often, which creates larger batches that are harder to roll back and harder to debug.

## Internal Mechanics

### 1. CUDA driver rollout to 500 GPU nodes

A firmware/driver upgrade to 500 nodes is a high-blast-radius change that is reversible (by re-installing the previous driver) but slow to roll back. The rollout strategy:

**Phase 1: pilot (1 node)**
- Select a non-critical node with a full-size test job.
- Install new CUDA driver.
- Run: `nvidia-smi` (driver version), `nvidia-smi -l 1` (no errors during idle), then a training job that exercises GPU compute, NVLink (if applicable), and memory bandwidth.
- Validate: job completes successfully, GPU utilization matches expected pattern, no XID errors in `dmesg | grep -i xid`.
- Duration: 24 hours.

**Phase 2: canary (10 nodes, ~2% of fleet)**
- Select one full rack or InfiniBand pod.
- Run the same validation plus: a distributed training job across all 10 nodes (validates NVLink + IB with new driver version).
- Monitor: `perfquery` counters on IB ports, `nvidia-smi --query-gpu=temperature.gpu,power.draw` vs baseline, job duration vs historical baseline for same job.
- Duration: 48 hours.

**Phase 3: progressive rollout (10% → 30% → 100%)**
- 50 nodes → monitor 24h → 150 nodes → monitor 24h → remaining 300 nodes.
- Each stage: verify no increase in XID error rate, no degradation in training job throughput.

**Stop signals** (roll back to previous driver immediately):
- XID 79 (GPU hang) rate > baseline.
- Training throughput degrades > 5% vs historical baseline on the same job.
- NCCL collective timeout increases (indicates IB or NVLink issue with new driver).
- Any XID 13 (double-bit ECC error) on nodes that were previously clean.

**Rollback**: `apt-get install --reinstall cuda-driver-N.N` or equivalent. Faster to execute from a golden image than from driver rollback scripts.

### 2. Feature flag system unavailability

Feature flag systems are a dependency for services that use them for runtime configuration. When the flag system is unavailable:

**Default to safe behavior**: every feature-flagged code path must have an explicit default that is safe for production at 100% traffic. The default is the pre-feature behavior (the behavior before the flag was introduced).

```python
# Correct: explicit default on flag service failure
try:
    enabled = flag_client.is_enabled("new_checkout_flow", user_id)
except FlagServiceUnavailableError:
    enabled = False  # default: old flow (known-safe)

# Wrong: no explicit default — behavior is undefined on flag service failure
enabled = flag_client.is_enabled("new_checkout_flow", user_id)
```

**What happens when the default is wrong**: if the default for a flag is `True` (the new behavior is on) and the flag service goes down, all users get the new behavior simultaneously — effectively a 100%-blast-radius deployment without a canary analysis. This is a flag design failure.

**Rule**: flags that gate new, unvalidated behavior should default to `False` (old behavior). Flags that gate killswitch/emergency rollback behavior may default to `True`.

**Caching flags locally**: flag clients should cache the last-known state of flags with a short TTL (30–60 seconds). This provides resilience against brief flag service outages without stale-flag risk.

### 3. Canary analysis: 2% higher error rate

A canary with 2% higher error rate than baseline — is this a signal to abort?

**Additional information needed**:
- **Absolute error rates**: 2% higher error rate on a baseline of 0.1% (to 0.3%) is very different from 2% higher on a baseline of 5% (to 7%). The former is a 3× increase — almost certainly signal. The latter is within statistical noise.
- **Statistical significance**: is 2% within the confidence interval? At 5% canary weight on 10,000 req/s = 500 req/s to canary. In 5 minutes: 150,000 requests. At 0.1% baseline, sigma ≈ 0.026%. A 2% difference (in relative terms, 0.002% in absolute terms) needs to be compared against this confidence interval.
- **Trending**: is the 2% difference stable, growing, or shrinking? A stable 2% over 10 minutes at low absolute rate might be noise; a growing error rate starting from 0 is signal.
- **Error type**: are the errors new error codes not seen in baseline, or the same error codes at higher frequency? New errors are stronger signal.
- **Affected endpoints**: are all endpoints showing higher error rate, or just one? A single endpoint with higher errors is likely signal for a bug in the changed code path.

**Decision framework**:
- Baseline error rate ≤ 0.1% and canary shows ≥ 0.3% (3× increase) sustained for 2 windows: abort.
- Baseline error rate > 1% and canary shows 2% higher: gather more data, lower the canary threshold for 15 minutes, check if the difference converges.
- Any new error code not seen in baseline: abort.
- p99 latency > 1.5× baseline: abort regardless of error rate.

### 4. Irreversible change causing an incident

A database schema migration added a non-nullable column and is causing the incident (inserts failing with constraint violation errors). The schema change cannot be rolled back without reverting data. Options:

**Option 1: make the constraint temporarily nullable (fastest)**
```sql
ALTER TABLE orders ALTER COLUMN shipping_provider DROP NOT NULL;
```
This immediately stops the constraint errors. Old code can now insert NULL. The schema is now in a valid "phase 1" state. Rollout can proceed with the two-phase migration approach.

**Option 2: backfill existing nulls and re-add the constraint later**
```sql
UPDATE orders SET shipping_provider = 'unknown' WHERE shipping_provider IS NULL;
-- Then, once all code is updated:
ALTER TABLE orders ALTER COLUMN shipping_provider SET NOT NULL;
```

**Option 3: forward-fix the application code**
If the old code version can be patched to populate the new column, a forward deployment of a patched version may be faster than the schema rollback.

**Rule**: any database migration that adds a NOT NULL constraint must be done in two phases separated by a full fleet rollout of code that writes the column. Combining schema constraint change and code change in one deployment is always wrong.

**The general principle for irreversible changes**: when you cannot undo the change, you must go forward. Forward-fix options:
1. Neutralize the constraint (make it nullable, remove it, or change the default).
2. Forward-deploy code that is compatible with both the old and new schema state.
3. If neither is possible: declare a data recovery incident — the schema change was not safe to apply.

### 5. Emergency change process

An emergency change is a change made during an incident that bypasses normal change review. It requires:
- **Lower approval threshold**: IC approval is sufficient; does not require full change review board.
- **Higher monitoring intensity**: the change is monitored more closely than normal (synthetic monitoring, manual watch) for 30 minutes post-application.
- **Mandatory postmortem**: regardless of outcome, an emergency change always produces a postmortem entry. "We made an emergency change to X" is a finding.
- **Pre-existing runbook**: the type of change must be pre-authorized in a runbook. "Emergency database connection limit increase: IC can approve without change review" is a pre-authorized emergency change.

Emergency changes that do not have a pre-existing runbook should be escalated to the engineering manager before application. An emergency change that was not pre-planned is a sign that the runbook is incomplete.

### 6. Maintenance windows for non-progressive changes

Kernel upgrades, GPU driver upgrades, and network firmware upgrades cannot be done progressively on individual packets — they require node drain and restart. Maintenance window design:

**Communication**: notify users (if user-visible) and on-call engineers 48 hours in advance. State the window, the expected impact, and the rollback plan.

**Go/no-go decision point**: 1 hour before the window, the change owner and IC explicitly decide to proceed or defer. Criteria: all prerequisites complete, rollback artifacts available, monitoring in place.

**Active monitoring**: during the window, an engineer watches the dashboards continuously. Not "check every 30 minutes" — actively watching.

**Stop criteria**: pre-defined signals that trigger immediate halt and rollback, communicated to all participants before the window begins.

**Post-window validation**: run the same validation used in the canary phase. Do not close the window until the service health checks pass.

## Operational Relevance

- **Change frequency is a reliability lever.** Teams that deploy dozens of small changes per day can fix bugs within 30 minutes of detection. Teams that deploy weekly have bugs in production for days. Change management is about making frequent deployment safe, not about making deployment rare.
- **The emergency change process must exist before emergencies.** An organization that writes its emergency change runbook during an incident will write a bad one under pressure.
- **Track change failure rate per team and per change type.** High failure rate on a specific change type (e.g., database migrations, network configuration) indicates a process gap that can be addressed systematically.

## Debugging / Failure Scenarios

### Scenario: Canary looks healthy but causes incidents after full promotion

Post-promotion incident root causes:
1. **Traffic mix shift**: the 5% canary received a non-representative slice of traffic. The failing code path is rarely called but critical. Fix: route by feature flag or user segment rather than random sampling.
2. **Load-dependent failure**: the bug appears only at the full fleet's request rate, not at 5% traffic levels. Fix: run canary at higher traffic weights or for longer durations.
3. **Analysis template bug**: canary analysis checked the wrong metric (p50 instead of p99) or the wrong service (stable traffic measured as canary traffic).
4. **Delayed failure**: the bug involves state accumulation (e.g., a slow memory leak). A 30-minute canary window was too short. Fix: extend canary duration.

## Observability

- **Deployment frequency per service**: deploys per day. A declining trend without a corresponding decrease in change failure rate indicates batching — which increases blast radius.
- **Change failure rate (DORA)**: fraction of deployments that cause an incident within 1 hour. Alert if > 5% over any 7-day window.
- **Canary abort rate per analysis template**: how often canaries are aborted due to analysis failure vs promoted. Low abort rate on a template with high post-promotion incident rate indicates the template needs revision.
- **Rollback success rate**: fraction of rollback attempts that complete within the target time (e.g., < 5 minutes). A failed rollback during an incident is a critical reliability gap.

## References
- "Accelerate" (Forsgren, Humble, Kim). DORA metrics. Key Finding: deployment frequency and change failure rate are independent axes; high frequency is compatible with low failure rate.
- "Continuous Delivery" (Humble, Farley). Addison-Wesley. Deployment pipeline chapters.
- Argo Rollouts documentation (argoproj.github.io/argo-rollouts). Canary analysis.
- LaunchDarkly "Feature Flag Best Practices" (launchdarkly.com/blog).

## Labs
- [error-budget-review-lab.md](labs/error-budget-review-lab.md)
- [fast-burn-rollout-drill.md](labs/fast-burn-rollout-drill.md)
- [production-readiness-review-lab.md](labs/production-readiness-review-lab.md)
