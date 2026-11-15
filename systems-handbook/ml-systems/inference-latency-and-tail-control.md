---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
  - ml-systems/inference-serving.md
---

# Inference Latency and Tail Control

## Key Questions
1. How do you decompose end-to-end inference latency into queueing, prefill, decode, and output-path time?
2. Why can p99 TTFT explode while average GPU utilization still looks healthy?
3. When does throughput tuning hurt tail latency more than it helps cost efficiency?
4. Why are prompt length distribution and output length distribution first-class capacity inputs?
5. When do chunked prefill and disaggregated prefill help p99?
6. How do admission policy and batching policy interact during overload?
7. What is the highest-signal way to reason about latency collapse under bursty traffic?
8. Which metrics actually correlate with user-visible latency?

## Mental Model
Inference latency is usually four things added together:

- request queueing delay
- prefill compute time
- decode iteration time
- post-processing and egress time

Most latency incidents are not "the model got slower." They are queueing and scheduling incidents driven by request shape, KV-cache pressure, cold starts, or bad batch formation.

Tail control is mostly about preventing one expensive request shape from forcing many other requests to wait behind it.

## Control Flow / Architecture
### Latency path
1. Request arrives and waits for admission.
2. Scheduler decides whether it can enter prefill now or must queue.
3. Prefill processes the prompt and allocates initial KV state.
4. Request joins the decode set and participates in iteration-level batching.
5. Generated tokens are streamed or buffered to the caller.

### Main latency buckets
- queueing:
  - wait before first model work starts
- prefill:
  - prompt ingestion and initial KV materialization
- decode:
  - per-token generation
- control overhead:
  - tokenization, routing, marshaling, and output handling

## Internal Mechanics
### Tail latency is queueing first
If the service is near capacity, small changes in arrival rate or request size can produce disproportionate p99 growth because queueing rises nonlinearly.

That is why these distributions matter:

- prompt length
- target output length
- tenant burstiness
- cold-start frequency

### Prefill versus decode
Prefill tends to be compute-heavy and bursty. Decode tends to be steady and memory-bandwidth-sensitive. A service with good average decode throughput can still have bad TTFT because prefill requests wait too long to start.

Operator anchor:
- on H100-class systems, decode often lands in roughly the `~1-2 ms/token` class for many real serving stacks once batching and model shape are accounted for.
- once observed p99 is more than about `~3x` the median for TTFT or per-token latency, start assuming queueing or head-of-line behavior before assuming "a slightly slower model."

### Chunked prefill
Chunked prefill limits how much prompt work a long request can monopolize per scheduler turn. It usually improves tail behavior for mixed workloads at the cost of slightly more work or slightly higher latency for the long prompt itself.

### Disaggregated prefill
Separating prefill from decode can help when:

- long prompts dominate prefill time
- decode latency for short requests must stay predictable
- KV transfer overhead is smaller than the isolation benefit

This is a workload-shape decision, not a universal best practice.

### Overload policy
Tail control during overload comes from:

- admission limits
- queue caps
- fair scheduling
- timeout budgets
- request shedding for paths that cannot meet SLOs anyway

Without those, the service keeps accepting work and converts a short burst into a long-tail incident.

## Operational Relevance
- TTFT and TBT should be treated as separate SLOs because they fail for different reasons.
- Prompt length distribution is as important as request rate when sizing inference capacity.
- Tail-latency regressions often start in scheduler policy long before they look like GPU faults.

## Debugging / Failure Scenarios
### Scenario: p99 TTFT spikes while throughput stays high
Check:

- queue depth
- prefill backlog
- prompt length outliers
- cold starts or model reloads
- bimodality in the TTFT histogram, which usually means a mix of fast-path hits and a clearly slower prefill or cold path rather than one smooth regression

### Scenario: p50 looks fine but p99 is terrible
Check whether a small fraction of long prompts or bursty tenants are dominating scheduler turns.

### Scenario: latency spikes after "throughput optimization"
Check whether larger batches or more aggressive utilization targets increased queueing delay faster than they reduced per-token compute cost.

### Scenario: TTFT is steady but streaming slows down
If first-token latency is flat while generation throughput or inter-token p99 degrades, suspect decode-side memory bandwidth contention or cache-pressure effects rather than prefill saturation.

## Observability
- TTFT p50/p95/p99
- TBT p50/p95/p99
- queue depth and queue age
- prompt length and output length distributions
- prefill versus decode time split
- request rejection or timeout rate
- TTFT histogram shape, not just percentiles
- per-token latency histogram and prefill-vs-decode breakdown

## References
- vLLM overview: https://docs.vllm.ai/en/v0.8.3/
- vLLM chunked prefill / disaggregated examples: https://docs.vllm.ai/en/latest/examples/online_serving/disaggregated_prefill/
- TensorRT-LLM runtime flags and scheduler policy: https://nvidia.github.io/TensorRT-LLM/performance/performance-tuning-guide/useful-runtime-flags.html

## Labs
- [vllm-batching-lab.md](labs/vllm-batching-lab.md)
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
