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

# On-Call Design

## Key Questions
Questions this page equips you to answer:

1. Your on-call rotation receives 40 pages per week. Half of them are for an alert that auto-resolves within 5 minutes. What is this, and what do you do?
2. An engineer on-call woke up 3 times last night for the same alert. What are the four possible root causes?
3. A new service is being added to your platform. What is the minimum you require before adding it to an on-call rotation?
4. An on-call engineer makes a mistake under pressure at 3am that causes additional impact. What is the correct organizational response?

## Mental Model

On-call is a reliability instrument, not a punishment. A well-designed on-call rotation produces fast incident response without burning out the people who provide it. When on-call is designed badly — too many pages, insufficient tooling, unclear runbooks, no escalation path — it produces both human cost (burnout, turnover) and reliability cost (slow, poor-quality incident response).

The structural insight: **a page that requires no human decision is not a page — it is toil.** An auto-resolving alert that fires and pages an engineer every night is not operating correctly. It is either a real problem that should be fixed or a false positive that should be removed.

## Control Flow / Architecture

### Alert triage categories

Every page should be dispositioned:
```
Required action (RA): engineer took a manual action to resolve
Auto-resolved (AR): alert cleared without engineer action
Escalated (ES): engineer escalated to another team/person
Noisy/false positive (NP): alert fired but there was no actual issue
Informational (IN): alert provided context but required no action
```

Track these dispositions weekly. Any alert with > 50% AR or NP rate is a candidate for deletion or threshold adjustment. Any alert with > 5 NP pages per week is a noise source that degrades on-call attention.

### Rotation health targets

| Metric | Target | Escalate at |
|---|---|---|
| Actionable pages per week | < 5 | > 10 |
| Total pages per week | < 10 | > 20 |
| Sleep-disturbing pages (10pm–6am) | < 2/week | > 5/week |
| Hours spent on on-call work per week | < 8 | > 20 |
| Toil fraction of on-call time | < 50% | > 60% |

## Internal Mechanics

### 1. The auto-resolving alert (the 40-page scenario)

An alert that fires but auto-resolves within 5 minutes with no engineer action is **toil by definition**: it is manual (someone is woken up), repetitive, automatable (a machine could handle it), and O(n) with service growth.

**What it indicates**:
- The symptom is transient — a brief spike that self-corrects.
- The alert threshold is set at the wrong level for the actual SLO.
- The alert is measuring the wrong thing (implementation noise rather than user impact).

**Response**:
1. Check whether there is actual user impact during these alerts. If no: the alert is purely noise — raise the threshold or change the metric.
2. If there is intermittent user impact: the service has a real reliability problem that auto-recovers. This is not a reason to keep paging — it is a reason to fix the underlying instability.
3. Specific actions: (a) raise threshold to require sustained failure (e.g., 5 minutes > X% rather than 1 minute), (b) add a minimum duration to the alert, (c) fix the underlying cause so the alert stops firing.

**The 40 pages per week case**: if 20 of 40 pages are for one auto-resolving alert, that alert should be deleted or fixed this week. It is degrading the signal value of all other pages.

### 2. Woken up 3 times for the same alert

When an engineer is woken up multiple times for the same alert in one night, the four possible root causes are:

**1. The fix didn't hold**: the mitigation resolved the alert but the root cause persists, allowing the condition to recur. Action: confirm root cause is actually resolved, not just symptoms masked.

**2. The alert is too sensitive**: the threshold is so tight that normal operational variance triggers it repeatedly. Action: review alert history for the past week. If the alert fired N times but only required action M < N/3 times, the threshold is wrong.

**3. The underlying system is unstable**: there is a real recurring failure that requires a structural fix, not a per-incident mitigation. Action: the next morning, file an engineering ticket with the incident log. This is not an on-call problem; it is an engineering reliability problem.

**4. The mitigation requires active monitoring**: the "fix" was actually "watch it" rather than a true resolution. The on-call engineer is woken up each time the watched condition re-triggers. Action: automate the watch or set a specific re-page threshold.

### 3. Minimum requirements before on-call addition

A new service should not be added to an on-call rotation without:

**Required (blockers)**:
- [ ] SLIs defined and measured: at least one metric that reflects user experience.
- [ ] Alert for each SLI: with tested routing to on-call.
- [ ] At least one runbook per alert: with symptom, confirmation query, mitigation steps, escalation path.
- [ ] Rollback mechanism tested: the previous version of the service can be deployed in < 10 minutes.
- [ ] Escalation path documented: who to page if the primary on-call cannot resolve the incident.

**Strongly recommended**:
- [ ] Shadow on-call completed by at least 2 engineers: they have seen the alert, opened the runbook, and understood the system under operational conditions before going solo.
- [ ] Load test at 150% peak: behavior under overload is documented and alerts have been validated.
- [ ] Dependency map: all dependencies and their SLOs are documented.

**Common failure mode**: a new service is added to on-call because "it's in production now." The first time it pages, the on-call engineer has no runbook, no context, and no escalation path. The incident takes 3× longer to resolve. This is a predictable failure.

### 4. Engineer makes a mistake at 3am

An on-call engineer makes a mistake under pressure at 3am that causes additional impact. The correct organizational response:

**During the incident**: do not stop to debrief. Add the mistake to the incident timeline, assign someone to mitigate the additional impact, and continue.

**Immediately after**: the engineer should not be blamed, disciplined, or removed from on-call. Reasonable people make mistakes under pressure in the middle of the night without adequate tooling or context.

**In the postmortem**: attribute the event to the system, not the engineer. The correct framing: "What conditions made this mistake easy to make?" Typical answers:
- Runbook step was ambiguous.
- Confirmation step was absent from the tooling.
- Engineer had been awake for 18 hours.
- The system required a sequence of commands with no dry-run mode.

**Action items**: these should be system changes, not behavior changes for the individual. If the system makes it easy to make the mistake, someone else will make the same mistake in a different incident.

**The organizational test**: would a postmortem that says "the engineer should have been more careful" prevent the next incident? If not, it is the wrong attribution.

### 5. Alert routing architecture

Every alert must have:
- **Owner**: a specific team or rotation, not a group mailbox.
- **Severity**: determines paging behavior (immediate page vs ticket vs dashboard).
- **Runbook link**: URL to the exact runbook section for this alert.
- **Action**: what is the expected human decision? If the answer is "monitor," the alert should not page.

**Routing hierarchy**:
```
Alert fires
  ├── Severity: critical → immediate page (day or night)
  ├── Severity: warning → page during business hours only
  ├── Severity: info → ticket created, no page
  └── No severity defined → treat as critical (assume worst case)
```

**Multi-team alerts**: when an alert requires coordination between teams (e.g., network + application), one team owns the alert and the runbook specifies when to engage the other team.

### 6. Runbook quality standards

A runbook that does not reduce time-to-mitigation is not a runbook — it is a liability. It creates false confidence while failing at the actual job.

**Required runbook sections**:
```
## Alert: [Name]

### Symptom
What the user experiences when this alert fires.
"Users of the inference API are receiving HTTP 503 errors."

### Confirming the issue
Exact query or dashboard to run to confirm this is a real issue.
"Open Grafana → inference-api dashboard → check 'Error Rate by Pod' panel."

### Diagnosis decision tree
A series of yes/no questions that lead to a known mitigation:
1. Are all pods Running? If no: go to [section 3].
2. Is the database responding? Check: `psql -h prod-db -c 'SELECT 1'`. If no: page #db-team.
3. Is the upstream cache available? ...

### Mitigation steps
Exact commands, in order, to resolve the most common root causes.
"kubectl rollout restart deployment/inference-api"

### Escalation
When and who to page if the above steps don't resolve the issue.
"If error rate is not < 1% within 10 minutes, page #ml-platform with incident link."
```

**Runbook quality test**: give the runbook to an engineer who has never operated this service and ask them to walk through it. Any step that requires external knowledge to interpret is a gap.

### 7. AI infrastructure on-call specifics

Training workloads have on-call requirements that differ from stateless services:

**Training job failure categories**:
| Failure type | Detection | Action |
|---|---|---|
| Straggler rank (one slow GPU) | Job monitor shows rank N trailing by > 5% | `kubectl logs` on rank N pod; check `nvidia-smi`; may require pod restart |
| NCCL collective hang | All ranks blocked; no progress for > 10 min | `NCCL_DEBUG=INFO` restart; check `ibstat` for NIC errors |
| Node hardware failure | XID 79 in dmesg; pod restart fails | Drain node: `kubectl drain --ignore-daemonsets node/N`; page hardware team |
| Storage failure | Checkpoint write fails; job halts | Check NFS/Lustre mount: `df -h`; `dmesg | grep -i nfs`; page storage on-call |
| OOM (gradient accumulation too large) | CUDA OOM in pod logs | Reduce batch size via job config; restart from last checkpoint |

**XID error signal/noise tuning**: not all XID errors require waking someone up. XID 13 (double-bit ECC error) = page immediately. XID 63 (row remapping) = alert but wait for job to complete. XID 79 (GPU hang) = page immediately. Build a runbook that maps XID codes to severity.

**GPU health alert structure**: single-metric alerts on XID errors are high-noise. Better: alert when `(XID_79_count + XID_13_count) > 0 OR (training_job_health == 0)`. This reduces noise from cosmetic XIDs.

## Operational Relevance

- **Rotate on-call frequently enough to distribute knowledge.** Weekly rotations ensure at least 1/N of the team sees every alert category. Monthly rotations concentrate knowledge and create single points of failure.
- **Invest in shadow on-call programs.** Engineers who go on-call solo without prior shadowing resolve incidents more slowly, make more mistakes, and have worse on-call experiences. This is not their fault — it is the program's.
- **Treat persistent on-call violations as engineering debt.** An on-call rotation that consistently exceeds health targets is not a people problem — it is a reliability and tooling investment deficit. Track it as a metric and escalate to engineering planning.

## Debugging / Failure Scenarios

### Scenario: On-call rotation has 8 engineers but only 2 take it seriously

Symptom: alerts go unacknowledged or are closed without investigation when engineers 3–8 are on call, but the same alerts produce quick, correct responses from engineers 1–2.

Root cause: knowledge is concentrated. The 2 effective engineers know the systems; the other 6 do not.

Fix: mandatory shadow on-call for all engineers before solo shifts. Joint incident reviews where effective on-call engineers walk through recent incidents. Runbook rewrites based on the questions that were unanswerable without deep system knowledge.

## Observability

- **Pages per engineer per week**: heatmap showing which engineers receive the most pages. Uneven distribution indicates rotation or escalation policy problems.
- **MTTA by engineer**: mean time to acknowledge. High MTTA for specific engineers may indicate page routing issues or schedule problems.
- **Alert disposition rate**: fraction of pages in each category (RA/AR/NP/ES) by week. Track AR and NP rates per alert.
- **Runbook usage rate**: which runbooks are accessed during incidents (if runbooks are in a system that tracks views). Low-usage runbooks may be missing from alert links or unhelpful.

## References
- Beyer et al. "Site Reliability Engineering". Chapters 11, 29 (being on-call).
- PagerDuty "Incident Response Operational Guide" (response.pagerduty.com).
- Majors, Fong-Jones, Miranda. "Observability Engineering". O'Reilly 2022. Chapters on alert design.
- Limoncelli, Chalup, Hogan. "The Practice of Cloud System Administration". Chapter on on-call.

## Labs
- [sli-slo-budget-lab.md](labs/sli-slo-budget-lab.md)
- [fast-burn-rollout-drill.md](labs/fast-burn-rollout-drill.md)
- [postmortem-writing-lab.md](labs/postmortem-writing-lab.md)
