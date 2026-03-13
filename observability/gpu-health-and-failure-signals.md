---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - observability/foundations.md
  - hardware/hardware-observability.md
---

# GPU Health and Failure Signals

## Key Questions
1. Which GPU metrics are actually leading indicators of bad nodes?
2. How do you separate utilization telemetry from reliability telemetry?
3. Why do some severe GPU incidents never show up in ordinary node dashboards?
4. What should be alerted immediately, and what should be trended over days?
5. How do you correlate job failures, XIDs, ECC counters, and topology data into one view operators trust?
6. Which signals should page humans versus trigger automatic drain?
7. How do you avoid drowning the platform in low-value GPU counter noise?
8. What is the smallest useful GPU health dashboard for on-call work?

## Mental Model
GPU observability is two systems combined: performance telemetry and failure telemetry. Performance tells you whether the accelerator is busy and how it is throttled. Failure telemetry tells you whether the device or its surrounding platform can still be trusted. The mistake is to watch only utilization and treat reliability as “whatever shows up in logs.” Mature GPU operations unify both views and tie them directly to node lifecycle policy.

## Control Flow / Architecture
Signal flow:

1. GPU, driver, and fabric emit counters and events
2. node agents collect and normalize them
3. metrics pipeline stores both rates and discrete events
4. platform correlates:
   - device health
   - node health
   - job outcome
   - cluster lifecycle actions

Core signal classes:
- performance
- thermal and power
- memory integrity
- interconnect integrity
- runtime fault events
- scheduler and job impact

## Internal Mechanics
### Performance versus reliability
Performance signals:
- SM utilization
- memory usage
- power draw
- clock rates
- throttle reasons

Reliability signals:
- XIDs
- ECC counts
- NVLink replay and fatal errors
- PCIe AER or downtraining
- reset count

You need both because low utilization might mean no work, while repeated resets or interconnect errors mean the node should not receive work at all.

### Alert classes
Immediate page or auto-drain candidates:
- severe XID classes
- uncorrectable ECC
- repeated resets
- fatal NVLink or PCIe health events

Trend-based review candidates:
- rising correctable ECC
- rising replay errors
- repeated thermal throttling under normal load
- cohort-level anomaly increase after rollout

### Correlation
Single metrics are weak. Strong operational signals correlate:
- XID event on node N
- training failure on jobs using node N
- NVLink replay growth on same node
- throughput degradation before the failure

That converts raw telemetry into trusted lifecycle evidence.

### Dashboard shape
Minimal useful GPU health dashboard:
- per-node health summary
- fleet ranking by recent severe events
- job failures by node
- thermal/throttle outliers
- interconnect error outliers
- cohort comparison after image or firmware rollout

## Operational Relevance
- Good GPU observability shortens incident triage and improves automated drain quality.
- The platform should alert on signals that change scheduling decisions, not every interesting counter.
- Cohort-aware dashboards are essential after driver, firmware, or node-image changes.
- Elite GPU operations depend on failure-adjusted views of fleet health, not only aggregate utilization.

## Debugging / Failure Scenarios
### Scenario: node looks idle, but jobs assigned there fail more often
- Check reliability telemetry before blaming workload code.

### Scenario: one cohort gets slower after image rollout
- Correlate:
  - throttle reasons
  - reset count
  - interconnect errors
  - topology validation failures

### Scenario: on-call sees many XIDs but no clear action
- Alert policy is too raw.
- Add lifecycle mapping: which events auto-drain, which open investigation, which remain trend-only.

## Observability
- XID events by node, GPU, and severity bucket
- ECC correctable and uncorrectable counters
- NVLink replay and fatal errors
- PCIe link state and AER events where available
- throttle reasons and sustained thermal anomalies
- reset frequency
- job failure correlation by node and slot
- cohort anomaly rate after changes

High-signal views:
- severe-event leaderboard
- bad-node recurrence after return to service
- failure-adjusted delivered GPU-hours

## References
- [hardware/hardware-observability.md](../hardware/hardware-observability.md)
- [hardware/gpu-reliability-and-failure-modes.md](../hardware/gpu-reliability-and-failure-modes.md)
- [compute-platforms/gpu-node-bringup-and-health.md](../compute-platforms/gpu-node-bringup-and-health.md)
- [observability/metrics.md](metrics.md)
- [observability/alerting.md](alerting.md)

## Labs
- Cross-stack synthesis drill: [gpu-node-health-synthesis-drill.md](../compute-platforms/labs/gpu-node-health-synthesis-drill.md)
- Design prompt: define the exact GPU health signals in your environment that should page, auto-drain, or remain trend-only.
