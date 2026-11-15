---
type: handbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs: []
---

## Key Questions
1. Service latency regresses. Which question can metrics answer quickly, which requires traces, and which needs logs?
2. Why does adding `user_id` as a metric label create memory and query instability in Prometheus-style systems?
3. At what scale does 100% logging become an availability risk for the logging pipeline itself?
4. What failure mode is detected by monitoring but not by observability, and vice versa?
5. Why does head-based 1% sampling miss the exact failures you care about in low-frequency tail latency incidents?
6. What does OpenTelemetry standardize, and what architecture problems remain unsolved after adopting it?
7. Where in the pipeline (instrumentation, collector, storage, query, alert) do silent data-loss failures usually occur first?
8. How do you decide whether to spend budget on metrics cardinality, log retention, or trace fidelity?

## Mental Model
Observability is the ability to ask new questions of a running system without redeploying it.

Monitoring is narrower:

- Monitoring answers predefined questions (known failure modes).
- Observability supports unknown-unknown diagnosis by preserving enough structured evidence.

"Three pillars" is useful for communication but wrong as architecture.

- Events are the primitive.
- Metrics, logs, traces, and profiles are different projections/aggregations of event streams.

Design implication: instrument once with coherent context (service, instance, request/trace identity), derive multiple signals downstream where possible.

## Control Flow / Architecture
### End-to-end pipeline
1. Instrumentation in app/runtime emits telemetry.
2. Local/sidecar/daemon collector receives and batches signals.
3. Pipeline performs enrichment, sampling, and routing.
4. Storage backends persist queryable data (TSDB/log store/trace store/profile store).
5. Query layer and dashboards serve analysis.
6. Alerting layer evaluates SLO/symptom rules and routes incidents.

### Failure boundaries
- Instrumentation boundary:
  - Missing fields/context, dropped spans/logs.
- Collection boundary:
  - Backpressure, queue overflow, exporter errors.
- Storage boundary:
  - Retention truncation, index pressure, write rejection.
- Query boundary:
  - Expensive queries time out or return partial data.
- Alert boundary:
  - Rule logic, routing, inhibition/silence errors.

## Internal Mechanics
### Signal taxonomy and operational utility
- Metrics:
  - Efficient trend/aggregation across large fleets.
  - Weak for single-request forensic detail.
- Logs:
  - Rich event context and payload detail.
  - Expensive at volume; weak for low-latency aggregate math.
- Traces:
  - Causal request path and latency decomposition.
  - Sampling and propagation gaps can hide incidents.
- Profiles:
  - Continuous/on-demand CPU/heap/block insight.
  - Not a replacement for request-level telemetry.

### Metrics types
- Counter: monotonic increments (errors, requests).
- Gauge: instantaneous value (queue depth, in-flight).
- Histogram: bucketed distributions, aggregatable.
- Summary: client-side quantiles, not safely aggregatable across replicas.

### Cardinality mechanics
Cardinality = number of unique label combinations per metric.

Explodes with unbounded labels:

- `user_id`, `request_id`, raw URLs, dynamic error text.

Effects:

- TSDB memory growth (series metadata + indexing).
- Slow query fanout and compaction overhead.
- Higher ingest CPU and storage churn.

Control strategies:

- Label allowlists and bounded enums.
- Route high-cardinality identity to logs/traces instead of metrics.
- Cardinality budgets per service/team.

### Sampling mechanics
Why sample:

- Full-fidelity traces/logs are often cost-prohibitive.

Sampling modes:

- Head-based: decide at trace start (cheap, blind to outcome).
- Tail-based: decide after seeing whole trace (captures errors/slow paths, requires buffering infra).
- Adaptive: dynamic rates by traffic/latency/error characteristics.

Sampling cost of ignorance:

- 1% head sampling misses many rare high-severity events.
- Tail sampling improves incident capture but increases collector complexity and memory pressure.

### Instrumentation models
- Automatic instrumentation:
  - Fast adoption, limited semantic precision.
- Manual instrumentation:
  - Higher engineering effort, better domain fidelity.

OpenTelemetry provides:

- Common APIs/SDKs/protocols/semantic conventions.
- Vendor-neutral collection/export path.

OpenTelemetry does not provide:

- SLO design.
- Cost governance.
- Correct sampling policy by default.

### Cost model (first-order)
- Metrics: low cost per event but sensitive to cardinality.
- Logs: volume-driven cost (ingest + index + retention).
- Traces: per-request overhead and backend fanout.

Common anti-pattern:

- Over-invest in raw log volume and under-invest in high-quality metrics/SLO signals.

## Operational Relevance
- Observability architecture is an availability dependency, not optional tooling.
- Poor telemetry design creates blind incidents and expensive false certainty.
- Cost controls must be embedded in instrumentation policy, not retrofitted at storage layer.

Baseline policy controls:

- Metric label governance and review.
- Structured logging contract (required fields).
- Trace propagation conformance tests.
- Pipeline SLOs (ingest success, end-to-end freshness).

## Debugging / Failure Scenarios
### Scenario: latency increase with conflicting signals
- Metrics show p99 increase but error rate flat.
- Traces show downstream span expansion on subset.
- Logs show timeout retries for one tenant group.

Interpretation:

- Aggregate symptom from metrics, causal localization from traces, root-cause context from logs.

### Scenario: Prometheus memory blow-up after deploy
Likely cause:

- Newly introduced high-cardinality label.

Actions:

1. Diff metric label sets pre/post deploy.
2. Identify top series growth metrics.
3. Remove/normalize unbounded labels.

### Scenario: trace blind spot during incident
Likely cause:

- Head sampling filtered rare bad requests.

Actions:

- Add tail sampling policy for error and high-latency traces.
- Temporarily raise sample rate for affected route.

### Scenario: full logging causes outages
Likely causes:

- Agent backpressure, disk fill, network saturation, storage throttle.

Actions:

- Apply source sampling for low-value INFO events.
- Preserve 100% ERROR/security events.
- Implement drop policies with explicit counters.

## Observability
Observe your observability system.

- Pipeline ingestion success rate by signal type.
- Collector queue depth, drop count, retry latency.
- Storage write reject/error rate and query latency.
- End-to-end freshness: event timestamp to query availability.
- Cardinality growth rate and top offending label keys.
- Sampling decision distribution by service/route/outcome.
- Alert rule evaluation lag and notification delivery success.

Example guardrail queries:

```promql
# Series growth guardrail
sum(prometheus_tsdb_head_series)

# Collector drop rate
rate(otelcol_exporter_send_failed_spans[5m])
```

## References
- Majors, "Distributed Systems Observability".
- Majors, Fong-Jones, Miranda, "Observability Engineering".
- OpenTelemetry specification: https://opentelemetry.io/docs/specs/
- Google SRE books (monitoring/alerting/SLO chapters).
- Brendan Gregg, "The USE Method".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Series growth guardrail on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Series growth guardrail is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Series growth guardrail is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
