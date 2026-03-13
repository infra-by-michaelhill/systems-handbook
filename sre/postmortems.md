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

# Postmortems

## Key Questions
Questions this page equips you to answer:

1. A postmortem's root cause is listed as "human error." Why is this almost always wrong, and what is the correct reframing?
2. An incident had 12 contributing factors. How do you prioritize which to act on first?
3. A postmortem action item was assigned but is still open 6 weeks later. What does this indicate?
4. The timeline shows the monitoring system did not alert for 45 minutes after the incident started. What are the possible reasons and how do you write a postmortem action item that addresses each?

## Mental Model

A postmortem is a structured learning exercise, not a blame assignment. The goal is to make the system more reliable, not to determine who made a mistake. This is not a moral claim — it is an engineering claim. Attribution to an individual produces exactly one action item: "that person should be more careful." Attribution to a system produces actionable structural changes: "the system should have caught this before the person could make the mistake."

The test of a good postmortem is not the quality of the writing at the meeting — it is whether the action items get completed and whether similar incidents decrease over time. A well-written postmortem with no completed action items has no value.

## Control Flow / Architecture

### Postmortem lifecycle

```
Incident resolved
    │
    ├─ Within 24h: incident owner writes draft timeline and impact
    ├─ Within 48h: contributing factors identified by involved parties
    ├─ Within 5 days: postmortem meeting (60 min max)
    │     ├─ 20 min: timeline walkthrough (facilitator + scribe)
    │     ├─ 20 min: contributing factors discussion
    │     └─ 20 min: action items and ownership
    └─ Within 7 days: postmortem published to shared database
         └─ Action items tracked in project management system
```

### Postmortem document structure

```
1. Incident Summary (3 sentences)
2. Timeline (UTC table)
3. Impact (quantified: users affected, duration, error budget consumed)
4. Root Cause (single sentence: the technical condition that caused the incident)
5. Contributing Factors (3–8 systemic factors)
6. What Went Well (2–4 items)
7. What Went Poorly (2–4 items)
8. Action Items (each: description, owner, due date, success metric)
```

## Internal Mechanics

### 1. Root cause attribution and the "human error" problem

"Human error" as a root cause is almost always wrong as a final answer because it is not actionable. Consider:

> Root cause: Engineer applied the configuration change to production instead of staging.

What actions does this produce? "The engineer should be more careful." This does not change the system.

Correct reframing:
> Root cause: The deployment tooling did not require explicit environment confirmation, and the production and staging configurations shared an identical naming prefix, creating an ambiguity that allowed a production change to be applied without the engineer realizing it.

Actions this produces:
- Deployment tooling requires explicit environment confirmation for production changes.
- Production and staging configuration names are disambiguated with different prefixes.
- A diff preview showing which environment will be affected is displayed before execution.

**The five-whys pitfall**: asking "why" five times often terminates at a human decision rather than a system condition. The correct question at each "why" is not "why did this person do this?" but "what system would have caught this before it mattered?"

```
Incident: Engineer ran `kubectl delete pod` on all pods in the production namespace.

Bad five-whys:
Why? → Engineer ran the command
Why? → Engineer made a typo
Why? → Engineer was tired
Why? → Engineer was working a long shift
Root cause: Engineer fatigue  ← not actionable

Good analysis:
Why did this have user impact? → All pods deleted simultaneously
Why? → kubectl delete pod allows mass deletion without confirmation
Why? → No admission webhook prevents mass pod deletions in production
Why? → The production namespace has no deletion quota or confirmation step
Root cause: Production namespace lacks deletion protection controls
Action: Add a ValidatingWebhookConfiguration that requires confirmation for deleting >2 pods
```

### 2. Timeline reconstruction

The timeline is the most important part of the postmortem. An inaccurate timeline produces wrong contributing factors and wrong action items.

**Sources** (in order of reliability):
1. Monitoring system logs (Prometheus, Grafana alerts) — most reliable; sub-minute timestamps.
2. Application logs with structured timestamps.
3. PagerDuty / alerting system — exact page times.
4. Slack incident channel — searchable; timestamps are accurate.
5. Human memory — least reliable; accurate to the minute at best; subject to reconstruction bias.

**Resolving contradictions**: when two sources disagree on timing, prefer the automated source. When two engineers remember events differently, document both and note the uncertainty. Do not paper over contradictions.

**Common timeline mistake**: the timeline starts at the first alert, not at the first symptom. Look for evidence of anomalies in metrics before the alert fired. The gap between anomaly start and alert is MTTD (mean time to detect) — a key action item target.

```
| Time (UTC) | Event | Source |
|---|---|---|
| 14:52:00 | DB connection pool exhaustion begins (in metrics, not alerted) | Prometheus |
| 14:57:43 | Error rate crosses 5% alert threshold; on-call paged | PagerDuty |
| 15:01:12 | On-call acknowledges | PagerDuty |
| 15:04:00 | Hypothesis: memory leak from v3.2.1 deploy at 14:45 | Slack |
| 15:09:00 | Rollback to v3.2.0 complete; errors persist | Slack |
| 15:12:00 | DB connection pool identified as root cause | Slack |
| 15:18:00 | Connection limit increased; error rate drops | Slack |
| 15:48:00 | Monitoring for stability; incident closed | Slack |
```

MTTD = 14:57:43 - 14:52:00 = ~6 minutes. Not terrible, but we should have caught this earlier.

### 3. Contributing factors analysis

Contributing factors are systemic conditions that, if changed, would have prevented or reduced the incident's impact. They are not root causes — they are the conditions that allowed the root cause to have the effect it did.

**Categories to examine**:
- **Detection**: why did it take N minutes to detect? Was the alert threshold too high? Was a key metric not instrumented?
- **Response**: why did mitigation take N minutes? Was the runbook unclear? Was the on-call not familiar with this system?
- **Prevention**: what would have prevented the root cause from occurring? A code review check? A deployment gate?
- **Blast radius**: why did X% of users experience impact? Could the failure have been contained to a smaller fraction?
- **Knowledge**: was there documentation that should have prevented this? Is there documentation that needs to be written?
- **Process**: was there a process that should have caught this (e.g., load testing, change review)? Did the process exist but get skipped?

**Prioritizing 12 contributing factors**:
Not all contributing factors are equal. Prioritize by:
1. **Recurrence risk**: factors that are likely to cause another incident soon if unaddressed.
2. **Impact multiplier**: factors that amplified the blast radius (e.g., the alert delay that caused 45 minutes of undetected impact is higher priority than the cosmetic error message).
3. **Effort to fix**: a factor that requires 2 hours to fix is higher priority than one requiring a 6-month platform investment, all else equal.

A good postmortem addresses the top 3–5 contributing factors. Addressing all 12 in one postmortem is theater — the action items will not be completed.

### 4. Action item quality standards

**Bad action item**: "Improve database monitoring."
- Not specific: which metrics? Which thresholds?
- Not assigned: who owns this?
- Not time-boxed: when?
- No success metric: how do we know it's done?

**Good action item**:
> Add a Prometheus alert for `pg_stat_activity_max_conn_percent > 80%` on all production PostgreSQL instances, firing at warning severity, routed to the #sre-alerts channel. Owned by @engineer. Due: 2026-03-19. Success metric: alert exists, has fired at least once in staging with correct routing, and is documented in the database runbook.

**Action item owner**: must be a named person, not a team or role. "SRE team" cannot own an action item. "@alice" can.

**Action item due date**: 30 days (urgent, high recurrence risk), 60 days (important but not urgent), 90 days (systemic investment). Do not use "TBD" or "next quarter."

### 5. Postmortem meeting facilitation

The meeting is 60 minutes. The facilitator's job is to keep the conversation productive.

**Common failure modes during the meeting**:
- **Rehashing the timeline** for 45 minutes instead of moving to contributing factors: the facilitator cuts this off at 20 minutes regardless of completeness.
- **Blame surfacing**: any sentence beginning with "so-and-so should have..." is redirected: "what system should have made it obvious that this action was necessary?"
- **Action items debated into mush**: "we should consider maybe..." → facilitator pushes for a specific, named, dated action. If consensus is elusive, the action item is "decision needed on X, owned by @manager, by Y date."
- **The same action items from the last postmortem**: if the contributing factors match a prior incident, the action items from that postmortem either weren't completed or didn't work. Revisit why before adding new ones.

### 6. The 45-minute monitoring gap

When the timeline shows a 45-minute gap between incident start and first alert, the possible causes are:

| Cause | Evidence | Action item |
|---|---|---|
| Alert threshold too high | Alert fires at 10% error rate; incident started at 2% | Lower threshold; add warning tier alert |
| Wrong metric | Alert watches p50 latency; tail users are impacted at p99 | Add p99 alert |
| Alert window too wide | Alert uses 30-minute rolling window; smooths over brief spikes | Reduce window for fast-burn alert |
| Alert was muted | Alert suppressed for maintenance or noise | Audit muted alerts; enforce expiry on suppression |
| No alert existed | This failure mode was never instrumented | Add SLI coverage for this component |
| External customer detection | Customer reported before any internal metric degraded | Add synthetic monitoring (external canary) |

The action item must be specific to the actual cause. "Improve monitoring" is not specific enough.

### 7. Postmortem database and learning at scale

Individual postmortems compound in value when they are searchable and tagged.

**Minimum tagging taxonomy**:
- **Failure class**: network, storage, database, deployment, configuration, capacity, software bug
- **Detection method**: alert, customer report, synthetic monitoring, human observation
- **Severity**: S1/S2/S3
- **Service**: which service was impacted
- **Contributing factors**: alert gap, flawed runbook, cascading dependency, etc.

**Using the database**: before writing a new runbook, search for prior postmortems that touched the same service. Before setting a new alert threshold, search for incidents where a similar threshold was insufficient.

**Signs a postmortem program is working**:
- Action items are completed by their due dates (target: > 80%).
- Engineers search the postmortem database during incidents.
- Repeat incident categories decrease quarter-over-quarter.

**Signs it is theater**:
- Action items consistently deferred or closed as "won't fix."
- Meetings feel like debriefs but no follow-through.
- Engineers can't remember a postmortem that changed how they work.

## Operational Relevance

- **Postmortems are a team investment, not an individual accountability exercise.** If engineers dread writing postmortems because they fear judgment, the program produces cover-up writing rather than honest analysis.
- **Late postmortems lose accuracy.** A postmortem written 3 weeks after an incident has a reconstructed timeline, not a real one. The SLO should be: postmortem published within 5 business days of resolution.
- **Complete the action items or close the postmortem program.** A postmortem database full of open action items is worse than no postmortem program — it demonstrates that learning is not valued.

## Debugging / Failure Scenarios

### Scenario: Action item open 6 weeks later

A postmortem action item still open 6 weeks after assignment indicates one of:
1. **Priority conflict**: the owner was assigned but the work was never prioritized in sprint planning. Fix: action items need a corresponding sprint ticket, not just a document entry.
2. **Scope too large**: "redesign the alerting system" is not a 30-day action item. Fix: scope down to the smallest change that reduces recurrence risk.
3. **Wrong owner**: the person assigned does not own the system. Fix: action items should be assigned to the person who owns the component.
4. **No tracking**: nobody is following up. Fix: assign a postmortem owner who is responsible for tracking action item completion, not just writing the document.

Organizational response: a weekly or biweekly postmortem action item review meeting where open items are triaged. Items that are 2× overdue without explanation are escalated to the engineering manager.

## Observability

- **Action item completion rate**: fraction of action items closed by their due date, per month. Target: > 80%.
- **Postmortem publication time**: median days from incident resolution to postmortem published. Target: < 5 business days.
- **Repeat incident rate by contributing factor class**: incidents in the same failure class within 90 days of a postmortem action item being assigned. High repeat rate → action items are not effective.

## References
- Beyer et al. "Site Reliability Engineering". Chapter 15 (postmortem culture).
- Dekker. "The Field Guide to Understanding Human Error". Second edition.
- Allspaw, John. "Blameless PostMortems and a Just Culture." Code as Craft blog.
- Lorin Hochstein. "Velocity and Safety in Complex Systems." (presentations available on YouTube).

## Labs
- [postmortem-writing-lab.md](labs/postmortem-writing-lab.md)
- [incident-timeline-memo-lab.md](../debugging/labs/incident-timeline-memo-lab.md)
