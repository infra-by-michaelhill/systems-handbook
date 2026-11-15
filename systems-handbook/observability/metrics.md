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
1. A counter resets after restart; why does `rate()` still often look sensible while raw values drop?
2. Why can `histogram_quantile()` return `NaN`, and how do you debug missing or malformed bucket series?
3. Why are summary quantiles invalid for global p99 across replicas, while histograms are aggregatable?
4. Prometheus memory grows to 80 GB. Is this ingest volume, cardinality, retention, or TSDB head pressure?
5. Remote write lags and WAL grows. What is the failure sequence if remote remains slow?
6. How do scrape interval and rule evaluation interval interact with alert latency and noise?
7. You have shard-local Prometheus instances. How do you query fleet-wide percentiles correctly?
8. When should you keep Prometheus as scraper/evaluator only and delegate long-term storage to Thanos/Cortex/Mimir?

## Mental Model
Prometheus is a pull-based time-series collector plus local TSDB and query engine.

- Data model: one time series per unique metric+label set.
- Query model: range-vector math over sampled points.
- Storage model: hot mutable head + immutable compacted blocks.

Operational behavior is dominated by three dimensions:

1. Series cardinality.
2. Sample ingest rate.
3. Query complexity/fanout.

## Control Flow / Architecture
### Scrape to query flow
1. Target exposes metrics endpoint.
2. Prometheus scrapes at interval and appends samples to WAL/head block.
   Typical scrape intervals are `15-30s`; shorter intervals improve alert freshness but multiply ingest, remote-write pressure, and rule noise.
3. Rule engine evaluates recording/alert rules at evaluation interval.
4. TSDB compacts 2h blocks into larger immutable blocks over time.
5. Query engine executes PromQL against head + blocks.
6. Optional remote write forwards samples to external backend.

### Data model primitives
- Sample: `float64` value + timestamp.
- Time series identity: metric name + full label set.
- Metric type semantics at instrumentation side:
  - Counter, gauge, histogram, summary.

## Internal Mechanics
### Histogram vs summary
Histogram:

- Emits bucket counters + sum + count.
- Can aggregate across instances before quantile calc.
- Each bucket is its own counter series, so a histogram with `10` buckets usually emits about `12` series per label set once you include `_sum` and `_count`.

Summary:

- Client-calculated quantiles.
- Cannot be merged meaningfully across replicas.

Rule of thumb:

- Use histogram for SLO/fleet aggregation.
- Use summary only for single-instance local quantiles when justified.

### Scraping and staleness
- Pull model gives central control and health visibility.
- If a target stops being scraped, Prometheus marks its series stale after **5 minutes** (the default staleness horizon). Stale series are excluded from range queries and aggregations; a query for `rate(metric[5m])` will return no data rather than the last known value. Use `absent()` to detect this condition explicitly in alerting rules. The 5m default is configurable via `--query.lookback-delta` but changing it affects all queries globally.

Target churn implications:

- Frequent ephemeral targets can create churn in series lifecycle and query surprises.

### TSDB internals (operator-relevant)
- WAL:
  - Append durability for head block.
- Head block:
  - Mutable in-memory data structure with active series/chunks.
- Block compaction:
  - Head flushed to immutable blocks (base around 2h windows), then merged.
- Compression:
  - Chunk encoding (XOR delta style) reduces storage footprint for smooth series.
- Tombstones:
  - Deletion markers applied during compaction.

Memory pressure hotspots:

- High active series metadata.
- High churn labels.
- Large query workloads touching many chunks.
- As rough planning guidance, `1M` active series often costs on the order of `~3-4 GB` of RAM before query working-set and compaction overhead are added.

### PromQL semantics that matter
- `rate(counter[window])`:
  - Counter-aware slope over full range; handles resets.
- `irate(counter[window])`:
  - Uses recent samples; noisier, short-window responsiveness.
- `increase(counter[window])`:
  - Estimated total increment over window.
- `sum by(...)` / `without(...)`:
  - Controls aggregation dimensions and cardinality of result.
- `histogram_quantile()`:
  - Requires proper bucket aggregation grouped by `le`.
- `absent()`:
  - Alert on missing series/path failures.

Example:

```promql
histogram_quantile(
  0.99,
  sum by (le, service) (rate(http_request_duration_seconds_bucket[5m]))
)
```

### Recording rules
Purpose:

- Precompute expensive expressions.
- Normalize query semantics.
- Reduce dashboard and alert latency.

Tradeoff:

- Additional storage/compute at rule-eval time.
- Requires versioned governance to avoid hidden semantics drift.

### Remote write behavior
- Protocol: protobuf over HTTP.
- Batching and retry queues decouple ingest from remote backend.

Failure mode:

- Remote slow/down -> queue backlog -> WAL retention pressure -> possible sample drop or local instability if limits reached.

### Scaling patterns
- Thanos:
  - Sidecar uploads blocks, query layer federates, object storage for long-term retention.
- Cortex/Mimir:
  - Multi-tenant horizontally scalable ingest/query architecture.
- VictoriaMetrics:
  - Alternative high-performance TSDB/cluster options.

Selection depends on tenancy, retention, query fanout needs, and operational staffing.

## Operational Relevance
- Most Prometheus incidents are cardinality and query-shape incidents, not raw CPU shortages.
- Global SLO querying requires correct aggregation strategy and often centralized/federated query architecture.
- Remote write should be treated as backpressure-sensitive asynchronous replication path.

Useful diagnostics:

```promql
prometheus_tsdb_head_series
rate(prometheus_tsdb_head_samples_appended_total[5m])
prometheus_engine_query_duration_seconds{quantile="0.99"}
topk(20, count by (__name__)({__name__=~".+"}))
```

Rule validation:

```bash
promtool check rules prometheus-rules.yaml
```

## Debugging / Failure Scenarios
### Scenario: `histogram_quantile()` returns NaN
Common causes:

- Missing `_bucket` series.
- Incorrect grouping dropped `le` label.
- No samples in query window.

### Scenario: memory spike in Prometheus
1. Inspect head series count growth.
2. Identify high-cardinality metrics/labels.
3. Check scrape target churn.
4. Evaluate query load and rule cardinality amplification.

### Scenario: remote write backlog
1. Measure queue depth/retry metrics.
2. Validate remote endpoint latency/errors.
3. Apply backpressure controls and temporary retention tuning.
4. Protect local Prometheus from WAL exhaustion.

### Scenario: fleet-wide p99 query inconsistent
Likely cause:

- Using summaries or incorrect histogram aggregation across shards.

Fix:

- Aggregate bucket counters across all replicas/shards before quantile calculation.

## Observability
Monitor Prometheus itself:

- Ingest: append rate, scrape failures, scrape duration.
- Cardinality: head series, label value growth.
- TSDB: WAL size/segments, compaction duration, block counts.
- Query: in-flight queries, timeout/error rates, query latency.
- Rule engine: evaluation duration, missed intervals, error counts.
- Remote write: queue length, send failures, retry latency.

Example alerts:

```promql
# Scrape failure ratio
sum(rate(scrape_samples_scraped[5m]) == 0) > 0

# Dangerous series growth
increase(prometheus_tsdb_head_series[30m]) > 500000
```

## References
- Prometheus documentation: https://prometheus.io/docs/
- Robust Perception and Prometheus TSDB internals posts.
- Fabian Reinartz TSDB design discussions.
- "Prometheus: Up and Running" (Brasil, Julien).
- Thanos documentation: https://thanos.io/
- Grafana Mimir/Cortex documentation.

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Scrape failure ratio on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Scrape failure ratio is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Scrape failure ratio is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
