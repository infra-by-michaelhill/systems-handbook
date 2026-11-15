---
type: playbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - linux/foundations.md
  - observability/foundations.md
---

# Example deployment/config timeline commands (adapt to your environment)

## Scenario
Any production incident where impact is confirmed but root cause is unknown, especially when symptoms cross subsystem boundaries (application, runtime, kernel, network, storage, orchestration).

## Fast Triage
- First 5 minutes:
  - Ask the three scope-setting questions explicitly:
    - What changed?
    - What is the blast radius?
    - Is it getting worse right now?
  - Confirm impact scope: user-facing vs internal-only.
  - Freeze timeline anchor: incident start time, first alert, first user report.
  - Capture immutable snapshots before changes (dashboards, key command outputs, logs).
- First 15 minutes:
  - Apply scope bisection: time, instance, traffic segment.
  - Build top 3 hypotheses ranked by prior probability x diagnostic cost.
  - Run cheapest discriminating checks first (USE + RED quick pass).
  - Aim to disprove or materially strengthen at least one hypothesis every ~5 minutes.
- First hour:
  - Either converge to root cause class and mitigation, or escalate with explicit ruled-out hypotheses.
  - Preserve evidence and exact timestamps for post-incident reconstruction.

## Decision Tree
1. Recent change introduced regression (highest prior in most incidents).
   - Code deploy, config change, feature flag, infra rollout, dependency version, traffic policy.
2. Latent defect triggered by new scale/shape.
   - Same binary, different load, cardinality, tenant mix, time-of-day.
3. Dependency degradation.
   - Downstream service, database, cache, DNS, network path.
4. Resource saturation or contention.
   - CPU run queue, memory pressure, I/O queue, lock contention, connection pools.
5. Platform/control-plane fault.
   - Kubernetes scheduler/kubelet issues, control-plane lag, node health events.
6. Measurement/telemetry failure.
   - Broken scrape, clock skew, stale dashboards, partial pipeline outage.

Decision order rule:

- Prefer hypotheses with highest probability and lowest check cost.
- If no hypothesis space reduction after 30 minutes, escalate.

## High-Signal Commands
1. Freeze the incident frame (no changes yet).

```bash
date -u
```

If timestamp differs from dashboard/alert timezone assumptions, note conversion immediately.

2. Answer "what changed" first.

```bash
# Example deployment/config timeline commands (adapt to your environment)
kubectl get events -A --sort-by=.lastTimestamp | tail -n 200
git log --since='2 hours ago' --oneline
```

If a meaningful change aligns with onset, prioritize rollback/feature-flag hypothesis. If no change found, continue.

3. Run RED pass for impacted service (rate, errors, duration).

```promql
sum(rate(http_requests_total{service="<svc>"}[5m]))
sum(rate(http_requests_total{service="<svc>",code=~"5.."}[5m]))
histogram_quantile(0.99, sum by (le) (rate(http_request_duration_seconds_bucket{service="<svc>"}[5m])))
```

If rate dropped with errors flat, suspect upstream traffic/routing. If errors and latency rise together, suspect saturation/dependency.

4. Run USE pass on likely bottleneck hosts/nodes.

```bash
vmstat 1 5
iostat -xz 1 5
ss -s
ip -s link
```

Interpretation:
- High run queue (`r`) + high CPU -> CPU saturation path.
- High `wa` + disk `await` -> I/O bottleneck path.
- RX/TX drops or retransmits -> network path.

5. Scope bisection: time, instance, traffic.

```bash
# Instance split
kubectl top pods -n <ns> | sort -k3 -nr | head
# Traffic split (example by route)
# use logs/traces with route label filters
```

If one instance/zone/tenant is isolated, reduce blast radius and focus there.

6. Hypothesis validation loop (must be explicit).
- For each hypothesis, write:
  - Expected evidence.
  - Command/query used.
  - Observed evidence.
  - Decision: confirmed, rejected, or needs more data.

If evidence does not match expectation, reject and move on. Do not "explain away" mismatch.

7. Collect snapshots before mitigation.

```bash
# Example bundle
tar czf incident-$(date +%s).tgz \
  /tmp/key-outputs.txt /var/log/<service>.log
```

If mitigation changes state, preserve pre-change evidence first.

8. Escalate if stalled (30-minute rule).
- If hypothesis space is not narrowing, escalate with structured handoff:
  - Timeline
  - Impact statement
  - Top hypotheses
  - Commands run and outputs
  - What is ruled out

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| Recent bad deploy/config | Onset aligns with rollout; regression reproducible on new version | Roll back/disable flag | Progressive delivery and automated rollback guardrails |
| Downstream dependency slowdown | Trace spans show downstream latency; local CPU normal | Fallback, timeout tuning, isolate dependency | Dependency SLOs and circuit breakers |
| Resource saturation | USE metrics show sustained saturation/queueing | Scale, rate limit, shed load | Capacity planning and saturation alerts |
| Control-plane lag/failure | Scheduling/reconciliation delays with healthy app code | Restore control plane, fail over | Control-plane SLOs and chaos drills |
| Telemetry blind spot | Conflicting or missing metrics/logs/traces | Validate alternate signal path | Observability pipeline health alerts |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate immediately if any of the following holds:
- Customer-impacting outage with unknown cause after 30 minutes.
- Data loss or security risk suspected.
- Multiple subsystems implicated (for example network + storage + app) with no narrowing.
- Need for privileged actions outside current responder authority.

Escalate to:
- Service owner on-call.
- Platform/SRE lead for cross-cutting infra issues.
- Security/DBA/network specialist as indicated by evidence.

Bring:
- UTC timeline.
- Current impact estimate.
- Hypothesis table with ruled-out branches.
- Exact command outputs and dashboard screenshots.

## Debrief
- Which first signal detected incident, and was it timely?
- Which hypothesis branch was actually correct?
- What time was lost to false leads or cognitive bias?
- Which command/query gave decisive evidence?
- Was escalation too late or too early?
- Which runbook step should be added or removed?
- What guardrail or test would have prevented recurrence?
- Were observability signals missing, delayed, or misleading?

## References
- [linux/debugging.md](../linux/debugging.md)
- [observability/alerting.md](../observability/alerting.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- Brendan Gregg, "Systems Performance" (methodology sections).
- Beyer et al., "Site Reliability Engineering" (Effective Troubleshooting).
- David Agans, "Debugging: The 9 Indispensable Rules".
