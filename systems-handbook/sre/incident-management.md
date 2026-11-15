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

# Incident Management

## Key Questions
Questions this page equips you to answer:

1. An on-call engineer is deep in debugging a network failure when a second unrelated service starts failing. How do you handle this operationally?
2. The IC wants to roll back a deployment but the engineering lead insists the deployment is not the cause. How does the IC make the decision?
3. A customer reports an outage before any internal alert fires. What does this tell you about your monitoring?
4. An S1 incident is resolved at 2am. How do you handle the immediate post-incident period to ensure nothing is missed before the team sleeps?

## Mental Model

An incident is a time-compressed decision-making process under uncertainty. The primary failure mode is not that engineers lack technical knowledge — it is that the **process breaks down**: hypotheses are pursued in parallel without coordination, decisions are made without being communicated, and critical information is not recorded.

The Incident Commander pattern exists to solve this. The IC owns the process; the technical responders own the technical problem. When both roles are held by the same person, the process degrades — engineers dive into debugging and lose track of time, communications, and parallel threads.

## Control Flow / Architecture

### Incident severity framework

| Severity | Condition | Response | Comms cadence |
|---|---|---|---|
| S1 | Total outage; all users affected or revenue at risk | All hands; IC required; VP notified | Every 15 min |
| S2 | Major degradation; >20% of users affected or critical path broken | On-call + secondary; IC required | Every 30 min |
| S3 | Partial degradation; <20% of users affected; workaround exists | On-call; no IC required | Every 60 min |
| S4 | Minor issue; no user impact | On-call; async tracking | Next business day |

Severity is assessed by the on-call engineer at the start of the incident and can be upgraded or downgraded as new information arrives. **Always upgrade aggressively; it is cheap to downgrade but expensive to under-resource an S1.**

Useful starting targets:
- S1 mean time to detect: `< 5 minutes`
- S1 mean time to resolve: `< 1 hour`
- S2 mean time to resolve: `< 4 hours`

These are operating targets, not guarantees. If your current process cannot approach them, the gap is usually in alerting, ownership, or rollback discipline rather than in raw debugging skill.

### Roles

```
Incident Commander (IC)
  ├── Technical Lead (TL): leads the technical investigation
  ├── Communications Lead (CL): owns external and internal status updates
  └── Scribe: records the timeline and key decisions in real time
```

For S3/S4 incidents: the on-call engineer plays all roles. For S1/S2: roles must be explicitly assigned and named in the incident channel within the first 15 minutes.

## Internal Mechanics

### 1. Incident Commander responsibilities

The IC's job is to run the process, not to solve the technical problem. Specific responsibilities:

**First 5 minutes**:
- Declare the severity level.
- Open the incident channel (`#inc-YYYY-MM-DD-brief-description`).
- Page the technical lead if different from the on-call.
- Start the incident doc (template should be pre-created in a runbook).

**During the incident**:
- Maintain the running timeline in the incident doc.
- Every 15–30 minutes: ask the TL "what is the current leading hypothesis, what have you ruled out, and what is the next action?"
- Manage escalation: if the TL has been pursuing the same hypothesis for > 30 minutes without progress, call for a hypothesis reset.
- Ensure someone is handling external communications (status page, customer notifications) independently of the technical investigation.

**IC decision authority**: the IC can order a rollback, page additional teams, and escalate severity. These decisions do not require consensus from the technical team. The IC listens to technical input but makes the process call. If the engineering lead says "it's not the deployment" and the IC has no data to the contrary, the IC may still order a rollback as a risk mitigation while investigation continues — because rollback is usually reversible and investigation takes time.

Decision boundary:
- roll back now when the incident started close to a reversible change and rollback is low-risk
- investigate first when rollback is itself dangerous, slow, or cannot undo the likely failure mode cleanly

### 2. Two simultaneous incidents (the parallel incident scenario)

When a second unrelated service starts failing while the on-call engineer is debugging the first:

1. **Escalate the first incident**: page the secondary on-call to take over the original investigation. Do not attempt to debug two incidents simultaneously.
2. **Assess severity of the second incident**: if S1/S2, page additional responders for the second incident independently.
3. **Check for common cause**: are these actually two symptoms of one underlying failure? (e.g., both services depend on the same database, network segment, or auth service). If yes, merge into one incident.
4. **Communication**: post an update in both incident channels noting the parallel incident and that resources are split.

The rule: **one engineer should own one incident**. Split attention degrades both investigations.

### 3. Communication cadence and channels

**Internal channel** (Slack #inc-* or equivalent):
- Real-time stream of consciousness: commands run, outputs observed, hypotheses formed, actions taken.
- The scribe owns this; technical responders can post but the scribe maintains the structured timeline.
- Never delete or edit messages in the incident channel. The record must be accurate.

**Status page** (external-facing):
- Update at the start of the incident: "We are investigating reports of [symptom]. Impact: [description]. Next update: [time]."
- Update every status-page cadence (S1: 15 min, S2: 30 min) whether or not there is new information: "We continue to investigate. No update on root cause. Next update: [time]."
- Update at resolution: "This incident has been resolved. [Brief description of what happened]. We will publish a postmortem within 5 business days."

**Customer notifications**: for paying customers, direct email/in-product notifications are separate from the status page. These should not be sent until the incident is confirmed (not just suspected), and the comms lead owns this decision.

**What "customer reports before internal alert" means**: if a customer reports an outage before any internal alert fires, the monitoring system missed the failure. This is a monitoring gap. Action items from the postmortem must include: (1) identify why the alert didn't fire — wrong threshold, wrong metric, SLI window too wide, alert muted; (2) add a canary alert or synthetic monitoring that would have caught this.

### 4. Timeline and hypothesis tracking

The timeline is the most important artifact produced during an incident. It is the foundation of the postmortem.

**Format**:
```
| Time (UTC) | Event | Source | Actor |
|---|---|---|---|
| 14:00:12 | Error rate on inference-api spikes to 45% | Grafana alert | Auto-page |
| 14:01:30 | On-call acknowledges; opens incident | PagerDuty | @engineer |
| 14:02:00 | S2 declared; IC role assumed; TL paged | Incident channel | @ic |
| 14:04:00 | Hypothesis 1: recent deployment (14:00 deploy of v2.4.1) | Investigation | @tl |
| 14:08:00 | H1 ruled out: v2.4.1 rollback complete, errors persist | Investigation | @tl |
| 14:10:00 | Hypothesis 2: upstream database; DB latency spiked at 13:58 | Investigation | @tl |
| 14:22:00 | DB connection pool exhausted; root cause identified | Investigation | @tl |
| 14:35:00 | Connection pool limit increased; error rate returns to baseline | Mitigation | @tl |
| 14:40:00 | Incident resolved; monitoring for 30 min before closing | Incident channel | @ic |
```

Each hypothesis must be written with its conclusion. A hypothesis that is never recorded and never ruled out is an investigation loop that will be repeated.

### 5. Mitigation vs root cause

**Mitigation priority**: stop the user impact first. Root cause analysis happens after. A rollback that resolves the incident in 5 minutes is correct even if it takes another 2 hours to identify why the deployment caused the problem.

This is the IC's primary responsibility: keep the team focused on mitigation, not on understanding. Understanding is for postmortems.

**Common failure mode**: a technically excellent engineer refuses to roll back because they "know" the deployment is not the cause. This may be correct — but the cost of being wrong (user impact continues) is higher than the cost of rolling back unnecessarily (5 minutes of disruption). The IC's rule: when in doubt, revert.

### 6. Multi-hour incident handoffs

For incidents lasting more than 4–6 hours, explicit handoffs prevent:
- Responders fatiguing and making poor decisions.
- The next responder missing critical context.
- Investigation loops where already-ruled-out hypotheses are re-pursued.

**Handoff document** (written by the outgoing IC, verbally briefed to incoming IC):
```
## Handoff: [Incident Name] at [UTC time]

### Current Status
Service is [stable/degraded/actively failing]. User impact: [description].

### Active Mitigations
- [Mitigation 1] applied at [time]; [current effect]
- [Mitigation 2] applied at [time]; [current effect]

### Confirmed Root Cause / Leading Hypothesis
[What we believe is causing this and what evidence supports it]

### Ruled Out
- [Hypothesis 1]: ruled out because [evidence]
- [Hypothesis 2]: ruled out because [evidence]

### Open Questions
- [Question 1]: who is investigating, what is the approach
- [Question 2]: blocked on [resource/team/information]

### Next Steps
- [Action 1]: assigned to [person], expected by [time]
- [Action 2]: waiting on [team/resource]

### Outgoing IC Contact
[Name] available on [channel] until [time] for questions.
```

### 7. Post-incident immediate period (2am resolution)

When an S1 incident resolves at 2am:

1. **Confirm the service is stable**: watch metrics for 30 minutes before declaring resolution. An incident that "resolves" but re-triggers 10 minutes later is not resolved.
2. **Update the status page**: mark the incident as resolved with a brief description.
3. **Close the incident channel**: post a final message with the resolution summary and postmortem timeline.
4. **Write a brief incident summary** (< 5 minutes): the on-call engineer writes 3–5 bullet points capturing the key facts. This prevents memory loss by morning and makes the postmortem easier to write.
5. **Do not write the postmortem at 2am**: the postmortem requires accurate memory and clear thinking. Schedule it for the following day with at least 8 hours of sleep between.
6. **Check for operational cleanup**: any lingering manual mitigations that need to be reversed? Any monitoring that was muted during the incident that needs to be unmuted?
7. **Check in**: is the on-call engineer in a state to continue their shift? For a major S1, explicitly offering a recovery day is the right management response.

## Operational Relevance

- **Practice the IC role before an S1.** Run tabletop exercises for your team quarterly. An engineer who has never played IC in a low-stakes scenario will be ineffective in an S1 at 3am.
- **Incident channel hygiene**: create a new channel for every incident, even S4s. This makes searchability possible and prevents important incident information from being lost in general channels.
- **The status page is a product feature.** A status page that is never updated during incidents destroys customer trust faster than the outage itself. Commit to a cadence and keep it.

## Debugging / Failure Scenarios

### Scenario: IC orders rollback, TL refuses

The IC has decision authority on process. The TL has decision authority on technical approach. Rollback is a process decision (risk mitigation), not a technical determination (root cause).

The correct response: "I hear you that you believe the deployment is not the cause. I'm ordering the rollback as a precaution while we continue investigating. If errors persist after rollback, that data supports your hypothesis."

If the TL continues to refuse: escalate to the engineering manager. An incident where the IC cannot act is a more serious failure than a mistaken rollback.

### Scenario: Alert fires but team is confused about severity

Classic miscalibration: the alert threshold is set to "something is wrong" rather than "user impact is occurring." Result: the on-call spends 10 minutes trying to determine if this is an S1 or a minor blip.

Fix: every alert should have a severity pre-defined in its documentation. "This alert means X% of users are experiencing Y. Default severity: S2." This eliminates the severity determination step during an incident.

### Scenario: incident declared resolved, then reopens within 24 hours
This usually means the team mitigated a symptom, not the causal path.

Check:
- whether the rollback or mitigation actually changed the failing dependency path
- whether manual mitigations were reverted too early
- whether the "resolved" period included enough observation time to catch recurrence

## Observability

- **Mean time to acknowledge (MTTA)**: time from alert firing to on-call acknowledgment. Target: < 5 minutes. Alert if > 15 minutes.
- **Mean time to detect (MTTD)**: time from incident start to alert firing. Measured as the gap between the earliest data point showing degradation and the first alert. High MTTD means monitoring has blind spots.
- **Mean time to resolve (MTTR)**: time from incident start to user impact ending. The primary reliability metric.
- **Escalation rate**: fraction of incidents that require paging a second team. High rates indicate poor documentation or unclear ownership.
- **Reopen rate**: fraction of incidents that recur shortly after closure. A high reopen rate means teams are closing on mitigation success, not on stability evidence.

## References
- Beyer et al. "Site Reliability Engineering". Chapters 11–14 (being on-call, incident management).
- Limoncelli, Chalup, Hogan. "The Practice of Cloud System Administration". Chapter 7.
- PagerDuty "Incident Response Operational Guide" (response.pagerduty.com).
- Schnepp, Vidal, Andersen. "Incident Management for Operations". O'Reilly.

## Labs
- [fast-burn-rollout-drill.md](labs/fast-burn-rollout-drill.md)
- [postmortem-writing-lab.md](labs/postmortem-writing-lab.md)
- [production-readiness-review-lab.md](labs/production-readiness-review-lab.md)
