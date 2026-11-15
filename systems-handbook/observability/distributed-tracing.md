---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - observability/foundations.md
---

## Key Questions
1. A trace shows 80% latency in DB span, but DB-side query latency is low. What additional latency components should you isolate?
2. Why do traces fragment across Kafka boundaries, and what propagation contract is required on both producer and consumer?
3. How do you implement "100% errors, 1% success" trace capture in practice?
4. When should span data be attributes vs span events vs logs?
5. Jaeger/Tempo misses traces from one service. How do you isolate whether loss is in SDK, collector, transport, or backend storage?
6. Why is tail sampling better for rare slow requests, and why is it operationally harder than head sampling?
7. How do you detect and quantify broken context propagation in a microservice mesh?
8. What is the cost/perf impact of over-instrumenting spans in hot code paths?

## Mental Model
A trace is a causal graph of request work across boundaries.

- Trace: full request transaction graph.
- Span: timed operation node with parent/child or link relationships.
- Context: identity + sampling state that must propagate with every hop.

Tracing answers "where time went" and "which dependency chain caused user-visible latency." It is not a replacement for metrics (rate/error budget) or logs (payload forensics).

## Control Flow / Architecture
### Trace lifecycle
1. Incoming request starts or continues trace context.
2. Service creates spans for local operations and outbound calls.
3. Context propagates via HTTP headers, gRPC metadata, or message headers.
4. SDK processors batch/export spans.
5. Collector receives OTLP, applies sampling/enrichment/routing.
6. Backend stores indexed trace data.
7. Query UI/API reconstructs trace graph.

### W3C TraceContext
Key headers:

- `traceparent`: trace-id, parent span-id, trace flags.
- `tracestate`: vendor-specific key/value state.

Operationally, the propagation overhead is small but not zero: the combined header footprint is often around `~100` bytes, which is negligible for normal RPCs but material at very high QPS or through multiple proxy hops.

Dropped or malformed headers break graph continuity.

## Internal Mechanics
### Span model details
Span fields:

- `name`, start/end timestamps.
- parent/link relation.
- attributes (indexed key/value metadata).
- events (timestamped annotations).
- status (OK/error semantics).

Attributes vs events:

- Attributes: dimensions used for filtering/aggregation.
- Events: timeline breadcrumbs within one span (retries, chunk boundaries, state transitions).

### Propagation across async systems
Synchronous RPC:

- Inject/extract context in headers/metadata.

Messaging (Kafka/SQS/NATS):

- Producer must inject context into message headers.
- Consumer must extract and continue/start span with extracted parent.

If either side omits propagation, downstream spans start new traces and causal chain is lost.

### OpenTelemetry SDK pipeline
- Tracer API creates spans.
- SpanProcessor:
  - `SimpleSpanProcessor` (immediate export, high overhead).
  - `BatchSpanProcessor` (buffered export, production default).
- Exporter:
  - OTLP, Jaeger, Zipkin, vendor exporters.
- Resource attributes identify service/runtime/environment.

Collector adds central control:

- Receive OTLP.
- Process (batch, sampling, transform).
- Export to one/many backends.

### Sampling strategies
- Head-based:
  - Decide at start using probability or parent rules.
  - Cheap but blind to final outcome.
  - Common baseline settings are in the `1-10%` range for successful traffic when cost pressure is real.
- Tail-based:
  - Decide after completion using latency/error predicates.
  - Captures rare bad traces, requires buffering/state and added latency/memory.

Pattern for 100% errors + 1% success:

- Tail sampling policy in collector:
  - keep if status=error or latency > threshold.
  - otherwise probabilistic sample at 1%.

### Backend internals (Jaeger/Tempo class)
- Ingestion layer accepts spans from collectors/agents.
- Storage:
  - Jaeger often backed by Elasticsearch/Cassandra.
  - Tempo stores trace blocks in object storage with index/cache layers.
- Query reconstructs traces by trace ID and indexed metadata.

Capacity math:

- A single span is often around `~1 KB` once IDs, attributes, events, and encoding overhead are included.
- That means `1M` spans/day is roughly `~1 GB/day` of raw span payload before replication, indexing, and cache overhead.

High-volume failure modes:

- Collector queue saturation and drop.
- Backend write throttle.
- Query fanout latency for broad trace searches.

### Analysis patterns
- Critical path decomposition for p99 traces.
- Service dependency graph from parent-child call edges.
- N+1 pattern detection via repeated child span bursts.
- Distributed transaction bottleneck isolation using span overlap and wait segments.

## Operational Relevance
- Tracing is the fastest path from "latency bad" to "which dependency is responsible."
- Propagation correctness is binary: either causal graph exists or it does not.
- Sampling policy should be incident-driven, not static default.

OTLP pipeline pattern example:

```yaml
receivers:
  otlp:
    protocols: {grpc: {}, http: {}}
processors:
  batch: {}
  tail_sampling:
    policies:
      - name: errors
        type: status_code
        status_code: {status_codes: [ERROR]}
      - name: slow
        type: latency
        latency: {threshold_ms: 1000}
      - name: baseline
        type: probabilistic
        probabilistic: {sampling_percentage: 1}
exporters:
  otlp:
    endpoint: tempo:4317
```

## Debugging / Failure Scenarios
### Scenario: missing traces from one service
1. Verify SDK instrumentation emits spans.
2. Check exporter config and endpoint reachability.
3. Inspect collector receive/drop metrics for that service.
4. Verify backend ingestion and tenant/routing config.

### Scenario: broken traces across Kafka
Likely cause:

- Missing header propagation on producer or extract on consumer.

Fix:

- Standardize middleware for inject/extract in both directions.
- Add propagation conformance tests.

### Scenario: high trace overhead
Likely causes:

- Too many spans per request.
- Synchronous/simple processor usage.
- High-cardinality attributes causing backend stress.

Actions:

- Reduce span granularity in hot loops.
- Use batched export.
- Move high-entropy details to events/log correlation.

## Observability
Observe tracing pipeline itself:

- SDK/collector drop counts.
- Export latency and queue depth.
- Sampling decision counts by policy.
- Ingested spans/sec by service.
- Broken trace ratio (root spans without expected descendants).
- Query latency and error rates by backend.

Example checks:

```promql
rate(otelcol_processor_dropped_spans[5m])
rate(otelcol_exporter_send_failed_spans[5m])
```

## References
- OpenTelemetry specification: https://opentelemetry.io/docs/specs/
- W3C TraceContext: https://www.w3.org/TR/trace-context/
- OpenTelemetry Collector docs.
- Jaeger documentation: https://www.jaegertracing.io/docs/
- Grafana Tempo docs: https://grafana.com/docs/tempo/
- Majors, "Distributed Systems Observability" (tracing chapters).

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Distributed Tracing on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Distributed Tracing is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Distributed Tracing is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
