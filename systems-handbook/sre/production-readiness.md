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

# Production Readiness

## Key Questions
Questions this page equips you to answer:

1. A service passes all PRR checklist items but fails its first load test at 80% of expected traffic. How does this happen?
2. A dependency has a 99.5% SLO. Your service targets 99.9%. What are the options for bridging this gap?
3. What is the minimum viable PRR for a service that needs to launch in 2 weeks with 1 engineer? What corners can you cut?
4. A training job's PRR shows the checkpoint restore has never been tested. Who owns this action item and what is the test?

## Mental Model

A Production Readiness Review (PRR) is a structured reliability audit of a service before it carries production traffic. It is not a code review, a security audit, or a feature gate. Its only question is: **will this service operate reliably enough for us to take operational responsibility for it?**

The PRR works because it forces explicit answers to questions that would otherwise be answered implicitly (and often incorrectly) in production: "what happens when the database connection pool is exhausted?", "how long does it take to roll back?", "does the alert actually fire when the service is down?"

A PRR that produces no blockers is usually a PRR that was not done carefully.

## Control Flow / Architecture

### PRR dimensions

```
Architecture
  ├─ Failure domain isolation: can one instance failing take down others?
  ├─ Dependency map: all dependencies, their SLOs, and failure modes
  └─ Data model: what state is persistent? What is lost on restart?

Capacity
  ├─ Sizing: compute, memory, storage at expected and peak load
  ├─ Headroom: 20-30% reserve above peak
  └─ Autoscaling: does it scale up in time? Does scale-up create thundering herd?

Monitoring
  ├─ SLIs defined and measured
  ├─ Dashboards exist with correct data
  └─ Alerts tested (alert fires when the service is actually broken)

On-call
  ├─ Runbooks written per alert
  ├─ Rotation exists
  └─ Escalation path documented

Deployment
  ├─ Rollback mechanism exists and has been tested
  ├─ Canary or progressive rollout configured
  └─ Deployment time measured

Disaster recovery
  ├─ Backup policy defined
  ├─ Restore tested (not just backup)
  └─ RTO/RPO defined and achievable
```

## Internal Mechanics

### 1. How a service passes the PRR checklist but fails at 80% load

The PRR checklist is necessary but not sufficient. Checklist items are typically binary (exists / does not exist). They do not verify calibration.

**Common causes**:
- **SLI thresholds set at the wrong level**: the alert exists (checklist passes) but fires only when error rate > 50% (which is after load test failure, not before).
- **Capacity estimate used wrong units or wrong assumptions**: "handles 1,000 req/s" was measured against a cached response at 100 bytes; production requests are 10 KB and hit the database.
- **Load test ran against the wrong environment**: staging used a different instance type, different database size, or different network topology than production.
- **Dependencies were not load tested**: the service itself handles 100% load fine; the upstream database, cache, or model server cannot.
- **Autoscaling has cold start latency**: the service can handle 100% load once scaled up, but takes 5 minutes to scale and the load test ramps in 30 seconds.

**Correct interpretation**: a PRR checklist passing is a gate for whether the service is allowed to launch. A passing load test is a gate for whether the service is ready to launch. Both are required. They test different properties.

### 2. Bridging the dependency SLO gap

If your service has a 99.9% SLO and depends on a service with a 99.5% SLO, the dependency will breach your SLO on its own roughly 3.6 hours per month (0.5% of a 30-day month). Your 43.8-minute budget is already consumed.

**Options**:

**1. Graceful degradation**: when the dependency is unavailable, the service falls back to a degraded but functional mode. Example: if the recommendation service is down, the inference API returns a default response instead of a personalized one. The user impact is reduced quality, not an error.

```python
try:
    result = await recommendation_service.get(user_id, timeout=0.5)
except (TimeoutError, ServiceUnavailableError):
    result = DEFAULT_RECOMMENDATION  # graceful degradation
    metrics.increment("recommendation_service.fallback")
```

**2. Caching**: cache responses from the dependency with an appropriate TTL. When the dependency is unavailable, serve stale cache. This requires deciding what staleness is acceptable.

**3. Circuit breaker**: when the dependency fails repeatedly, stop calling it and serve the cached/default response immediately. This prevents cascading timeouts when the dependency is slow.

**4. Negotiate a tighter dependency SLO**: work with the dependency team to improve their reliability to 99.9%. This requires a plan and timeline, not just a request.

**5. Change your SLO**: if the dependency cannot meet the required reliability and graceful degradation is not possible, the service SLO must reflect the dependency constraint. Setting a 99.9% SLO against a 99.5% dependency without degradation is promising something you cannot deliver.

**The mathematics of dependency SLOs**:
```
If your SLO = 99.9% and you have N hard dependencies each at 99.9%:
  Combined availability = 0.999^N
  N=1: 99.9%
  N=2: 99.8%
  N=5: 99.5%
  N=10: 99.0%
```
Each hard dependency that lacks graceful degradation erodes your achievable SLO.

### 3. Minimum viable PRR (2 weeks, 1 engineer)

When a 2-week timeline and 1-engineer constraint is real:

**Cannot cut** (highest leverage):
- [ ] At least one SLI defined and measured (1 hour).
- [ ] At least one alert that fires when the service is broken (2 hours).
- [ ] Rollback mechanism tested: can redeploy previous version in < 10 minutes (1 hour).
- [ ] Escalation path: who to call if the on-call cannot resolve (30 minutes).
- [ ] Runbook for the one alert (2 hours).

**Can defer** (acceptable risk for limited scope launch):
- Load test at 150% peak: defer if expected traffic is well below current infrastructure capacity. Replace with: "monitor CPU/memory utilization for the first week and page if > 80%."
- Full dependency mapping: reduce to "list the 3 critical-path dependencies and confirm they have runbooks."
- Backup/restore test: defer to 30 days post-launch. Document the deferral explicitly.
- Shadow on-call: acceptable if the single engineer is the one going on call (they know the system).

**The honest conversation**: "we are launching with a reduced PRR. The risk we are accepting is: [specific list]. The mitigations are: [list]. We will address the deferred items within 30 days." Document this explicitly. Do not pretend the PRR is complete when it is not.

### 4. Failure mode enumeration

For each dependency in the dependency map, explicitly answer:
- **What is the failure mode?** (returns errors, times out, returns stale data, becomes unavailable entirely)
- **What is the blast radius when this dependency fails?** (total outage, partial degradation, no user impact)
- **Is there a circuit breaker, timeout, and fallback?** (each is a separate thing)

**Timeout is the most neglected reliability primitive**: a service that does not set timeouts on all upstream calls will block goroutines/threads indefinitely during a dependency slowdown, exhausting its connection pool, and producing a cascading failure.

```python
# Wrong: no timeout
response = requests.get("https://upstream.service/api")

# Right: timeout on every external call
response = requests.get(
    "https://upstream.service/api",
    timeout=(3.0, 10.0)  # (connect timeout, read timeout)
)
```

**PRR question**: "What is the timeout on every downstream call in this service?" If the answer is "we use the default" or "I don't know," this is a blocker.

### 5. AI infrastructure PRR specifics

**For training jobs**:

*Checkpoint validation*:
- Does the training script checkpoint at regular intervals? (At minimum: every hour on a 24-hour job).
- Has a checkpoint been restored successfully? (Not just "checkpoints exist" — "we have run the restore and verified training resumed from the correct step.")
- What is the time to restore from the last checkpoint? (This determines the maximum compute-hours lost in a restart.)

*Node failure recovery test*:
- Deliberately kill one node mid-training using `kubectl delete pod --force`.
- Does the job detect the failure and restart from checkpoint, or does it hang?
- How long does recovery take?

*Data pipeline throughput validation*:
- Is the data loader fast enough that GPUs are never idle waiting for data?
- Check: `nvidia-smi` GPU utilization during training should be > 85%. Sustained < 70% indicates a data pipeline bottleneck.

**For inference services**:

*KV cache sizing*:
- KV cache requirement: `2 × num_layers × num_kv_heads × head_dim × bytes_per_element × max_context_tokens × max_concurrent_requests`.
- Is the GPU memory allocation validated against this formula, or was it set by trial and error?
- What happens when the KV cache is exhausted? (Graceful degradation: new requests are queued. Ungraceful: server OOMs and all in-flight requests fail.)

*Latency under peak load*:
- Load test at expected peak concurrent requests. Measure p50, p99, p99.9 latency.
- Set the SLO based on this data, not on aspirational targets.

### 6. PRR blockers vs observations

**Blocker**: a finding that, if not addressed, makes it likely the service will cause an S1 or S2 incident within 90 days.
- No rollback mechanism.
- No monitoring (the team would not know if the service is broken).
- A dependency with no timeout (cascading failure risk).
- Capacity sizing that cannot handle current expected traffic.

**Observation**: a finding that increases risk but does not represent an imminent threat.
- Documentation incomplete.
- Load tested to only 100% peak (not 150%).
- Alert thresholds could be tightened.
- Runbook is incomplete for one of five alerts.

Observations should be addressed within 30 days post-launch. Blockers must be addressed before launch.

## Operational Relevance

- **PRRs are not checkboxes — they are conversations.** The value is in the discussion, not in the form being complete. A team that thoughtfully discusses failure modes for 2 hours and fills in no checklist has done more useful work than a team that fills in the checklist in 20 minutes without reflection.
- **Rollback must be tested, not assumed.** "We can roll back" is not the same as "we have rolled back and timed it." Untested rollback paths fail under incident pressure.
- **PRRs create shared ownership.** A service that has been through a PRR has been reviewed by people who are not the original authors. This reduces the risk of "only one person knows how this works."

## Debugging / Failure Scenarios

### Scenario: Load test passes but production fails at 60% of expected traffic

The load test environment does not match production. Common mismatches:
1. **Database size**: the load test database has 10,000 rows; production has 100 million rows. Query plans are different.
2. **Warm vs cold cache**: the load test ran after a warm-up period; production traffic started cold.
3. **Network latency**: the load test ran within the same datacenter as the services; production routes through more network hops.
4. **Traffic mix**: the load test sent uniform requests; production has a long tail of slow edge cases.

Fix: load tests should use production-representative data snapshots and run from the same network topology. The minimum is: "explain why the load test environment is representative of production." If you cannot explain it, it is not.

## Observability

- **PRR completion rate**: fraction of services in production that have a completed PRR. Target: 100% of S1-path services.
- **Blocker resolution time**: median days from PRR blocker identified to resolved. Alert if > 30 days.
- **Post-launch incident rate for PRR'd services vs non-PRR'd services**: the most direct measure of PRR value. Expectation: services that went through a PRR have fewer S1/S2 incidents in their first 90 days.

## References
- Beyer et al. "The Site Reliability Workbook". Chapter 12 (production readiness review).
- Squarespace Production Readiness Review checklist (publicly shared via talks).
- Google "Service Reliability Hierarchy" (SRE Workbook chapter 1).
- Chaos engineering: "Chaos Engineering" (Rosenthal, Jones). O'Reilly.

## Labs
- Hands-on lab: [production-readiness-review-lab.md](labs/production-readiness-review-lab.md)
- Hands-on lab: [postmortem-writing-lab.md](labs/postmortem-writing-lab.md)
- Incident drill: [fast-burn-rollout-drill.md](labs/fast-burn-rollout-drill.md)
