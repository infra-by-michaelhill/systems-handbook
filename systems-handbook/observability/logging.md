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
1. Logs are being dropped during traffic spikes. How do you pinpoint the first choke point: app emitter, node agent, aggregator, or storage?
2. Why is DEBUG logging in a hot path dangerous beyond CPU overhead?
3. Loki returns "too many streams". Which label design mistake created stream explosion?
4. How do you correlate one log line to a trace and to metrics without creating cardinality bombs?
5. What is the 90-day incident investigation path if hot-index logs are expired but compressed archives exist in object storage?
6. Why do Elasticsearch shard count and refresh interval become reliability issues at large ingest rates?
7. Log costs jump 5x after deploy. How do you isolate whether growth came from payload size, event rate, or new label dimensions?
8. When should logs be sampled at source vs downstream aggregator?

## Mental Model
Logs are high-fidelity event records with high cost and high failure sensitivity.

- They provide detailed forensic context.
- They do not scale linearly without strict schema and retention policy.

Logging architecture must be treated as a data pipeline with flow control.

- If downstream cannot keep up, upstream must buffer, sample, or drop by policy.
- Unbounded buffering turns observability incidents into node/storage incidents.

## Control Flow / Architecture
### Typical pipeline
1. Application emits structured events.
2. Node-level agent (Fluent Bit/Vector/Fluentd class) tails/collects.
3. Aggregation/distributor layer receives, batches, routes.
4. Storage backend indexes/writes chunks/segments.
5. Query layer serves search and stream retrieval.

### Fanout patterns
- Single sink for operational logs.
- Split route for security/audit logs with stricter retention.
- Optional archival route to object storage for long retention and incident forensics.

### Backpressure surfaces
- App stdout/stderr buffers.
- Agent input/output queues.
- Aggregator ingest queues.
- Backend write rejection/throttle.

## Internal Mechanics
### Structured logging contract
Use machine-parseable format (`json` or `logfmt`) with mandatory fields:

- timestamp
- level
- service/component
- request/trace/span IDs
- tenant/user context (bounded cardinality form)
- error code/class
- latency/duration where relevant

Unstructured text impairs queryability and correlation accuracy.
Structured logging also has a real cost budget: fully structured JSON-style logging is often in the `~2-5x` CPU-cost class versus minimal unstructured strings once serialization and downstream parsing are included.

Volume math matters early:

- `1 KB/request * 10K requests/sec = ~10 MB/sec = ~864 GB/day`, which is enough to turn a "log everything" habit into a storage and ingest incident.

### Log levels as operational policy
- DEBUG:
  - High volume, high PII/secrets leakage risk, high I/O amplification.
- INFO:
  - Business/flow events; often sampled in high-throughput services.
- WARN/ERROR:
  - Keep with high fidelity.

Do not equate stacktrace volume with diagnostic quality; prefer structured exception metadata plus controlled stack capture.

### Loki mechanics
Data model:

- Stream = unique label set.
- Chunks store compressed log lines by stream/time.
- Index maps labels/time to chunk locations.

Components (logical):

- Distributor, ingester, querier, compactor, storage backend.

Cardinality risk:

- High-cardinality labels create too many streams and memory/index pressure.

LogQL supports label filtering + line/content operations; heavy regex scans over huge windows are expensive.

### Elasticsearch mechanics for logs
- Inverted index per shard.
- Refresh interval controls search freshness vs ingest cost.
- Practical shard sizing is usually in the tens-of-GB range (`~20-50 GB/shard`) rather than thousands of tiny shards.
- Too many small shards increase heap and cluster-state load.
- ILM moves indices across hot/warm/cold/frozen tiers and deletes by policy.
- Common retention posture is `7-30d` in hot searchable tiers and `90-365d` in colder or archived storage, depending on compliance and incident needs.

Failure pattern:

- Shard explosion -> cluster instability and query/write latency spikes.

### Sampling strategies
- Request-level/source sampling:
  - Keep all errors/security events.
  - Sample repetitive successful events.
- Adaptive sampling:
  - Increase sample rate on anomaly/error bursts.
- Aggregation-at-source:
  - Emit counters/histograms for repetitive events instead of every line.

### Correlation mechanics
To join logs with traces:

- Include `trace_id` and `span_id` fields in logs.
- Ensure tracing context is propagated through async boundaries.

To align logs with metrics:

- Share bounded labels like `service`, `route`, `region`, `status_class`.
- Avoid unbounded IDs as metric labels.

## Operational Relevance
- Logging quality directly affects incident forensics and legal/compliance response.
- Cost control is a reliability control; over-indexing or over-retention can degrade core production systems.
- Backpressure policy must be explicit: which logs can drop and which must never drop.

Example LogQL:

```logql
{service="api", level="error"}
| json
| trace_id != ""
| line_format "{{.ts}} {{.trace_id}} {{.error_code}} {{.message}}"
```

## Debugging / Failure Scenarios
### Scenario: pipeline dropping logs under load
1. Check app emit rate vs agent ingest.
2. Inspect agent queue fill/drop counters.
3. Check aggregator write latency and rejection rate.
4. Check backend throttling/index saturation.
5. Apply temporary sampling for low-priority levels.

### Scenario: DEBUG flood after feature flag
Likely effects:

- CPU overhead in formatting.
- Increased lock contention in logging path.
- I/O and network saturation.
- Faster retention eviction of useful logs.

### Scenario: Loki "too many streams"
Root cause:

- Unbounded labels (`request_id`, `user_id`, etc.) in stream labels.

Fix:

- Move unbounded dimensions into log body fields.
- Keep stream labels low cardinality.

### Scenario: 90-day investigation with cold archive
Path:

1. Identify incident window and filtering keys.
2. Restore/select archived objects by partition/time prefix.
3. Rehydrate into queryable temporary environment or run offline parsing jobs.
4. Preserve chain-of-custody for security incidents.

## Observability
Observe logging pipeline health with explicit SLOs:

- Ingest success/drop rate by level/source.
- Agent queue depth and flush latency.
- Aggregator throughput and retry counts.
- Backend index/chunk write latency and reject rates.
- Query p95/p99 latency by query class.
- Cost metrics: bytes ingested/day, indexed fields, hot-tier storage growth.

Example metric checks:

```promql
rate(log_pipeline_dropped_entries_total[5m])
rate(log_pipeline_ingested_bytes_total[5m])
```

Backend-first diagnostics:

```bash
curl -s http://localhost:9200/_cat/indices?v
curl -s http://localhost:9200/_cat/shards?v
```

## References
- Fluent Bit/Fluentd documentation.
- Vector documentation: https://vector.dev/docs/
- Loki architecture docs: https://grafana.com/docs/loki/
- Elasticsearch reference docs and ILM guides.
- Turnbull, "The Art of Monitoring".

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Logging on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Logging is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Logging is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
