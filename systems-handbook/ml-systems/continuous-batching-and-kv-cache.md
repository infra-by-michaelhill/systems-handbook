---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/inference-serving.md
---

# Continuous Batching and KV Cache

## Key Questions
1. Why is KV cache usually the real capacity limit for long-context serving?
2. What operational difference exists between static batching and continuous batching?
3. How do prefill and decode compete for the same limited memory budget?
4. When do prefix caching and KV reuse materially reduce TTFT?
5. Why do cache fragmentation and eviction policy matter at production load?
6. How do GQA and MQA change KV-cache economics?
7. When should a scheduler choose utilization over no-evict guarantees?
8. Which metrics prove that KV pressure, not compute saturation, is the bottleneck?

## Mental Model
Inference serving is often a memory-allocation problem disguised as a compute problem.

The scheduler is trying to pack:

- active sequences
- prompt growth
- decode iterations
- cached prefixes

into finite KV capacity while keeping latency acceptable.

Continuous batching improves utilization by allowing requests to enter and leave each iteration, but that only helps if KV-cache policy is good enough not to create fragmentation, eviction churn, or queue instability.

## Control Flow / Architecture
### Iteration-level scheduler loop
1. Admit requests that fit current token and KV limits.
2. Run prefill for newly accepted work.
3. Run one decode iteration for active sequences.
4. Free finished sequences and reclaim cache blocks.
5. Repack the next iteration with new work if budget permits.

### Cache-management responsibilities
- allocate blocks
- track residency
- evict or refuse work when capacity is tight
- optionally reuse prefixes across matching requests

## Internal Mechanics
### KV cache as a budget
Serving capacity is often better expressed as concurrent cached tokens than as requests. Context length variance makes "requests per GPU" a misleading metric.

Operator anchor:
- paged-attention systems commonly allocate in fixed blocks of about `16` tokens.
- on H100 80 GB class hardware, the practical concurrency limit for a large model is often set by how many tokens can stay resident, not by how many requests are theoretically "active."

### Continuous batching
Static batching creates head-of-line behavior because requests wait for the slowest batch member. Continuous batching removes that coupling, but then the scheduler must decide:

- how much prefill to admit each turn
- whether to prioritize guaranteed residency or max utilization
- what to do when the cache is almost full

### Prefix caching and reuse
Prefix caching helps when requests share long identical prefixes, such as:

- repeated system prompts
- multi-turn chat histories
- repeated document-question workloads

It improves TTFT only for the reused portion. It does not make decode free.

Practical threshold:
- prefix caching usually needs hit rates in the `~60%+` class before the extra residency and bookkeeping meaningfully pay for themselves on production traffic.

### Eviction and fragmentation
At scale, bad cache behavior looks like:

- rising queue time despite high utilization
- frequent pause/resume behavior
- unstable tail latency after prompt mix changes

Fragmentation and policy mismatches can waste substantial KV capacity even when nominal free memory looks reasonable.

### Utilization policy versus no-evict policy
Aggressive utilization can produce higher throughput by overcommitting closer to the edge. Conservative no-evict policies provide more predictable request residency. This is an SLO tradeoff, not an implementation preference.

A good default operating question is whether cache occupancy is rising because you are productively using HBM or because you are one prompt burst away from forced eviction and unstable tails.

## Operational Relevance
- KV-cache capacity should be planned and monitored like any other shared finite resource.
- Prefix caching is a workload optimization, not a universal speedup.
- Scheduler policy and KV policy are inseparable in production behavior.

## Debugging / Failure Scenarios
### Scenario: queue grows although GPUs are busy
Check whether KV capacity, not raw compute, is the bottleneck.
Look at `vllm:gpu_cache_usage_perc` together with waiting-request metrics such as `vllm:num_requests_waiting`; high cache pressure with rising waiters is a memory-budget problem even if SM utilization looks healthy.

### Scenario: prefix caching is enabled but TTFT barely improves
Check whether prefixes are actually shared and whether decode still dominates total time.

### Scenario: throughput is good but latency becomes erratic
Check for eviction churn, fragmentation, or a scheduler policy that is optimizing utilization too aggressively for the workload.

## Observability
- KV-cache residency and utilization
- cache-eviction rate
- prefix-cache hit rate
- active sequence count
- queued sequence count
- admitted tokens per iteration
- `vllm:gpu_cache_usage_perc`
- `vllm:num_requests_waiting`

## References
- TensorRT-LLM KV cache system: https://nvidia.github.io/TensorRT-LLM/latest/features/kvcache.html
- TensorRT-LLM KV cache management: https://nvidia.github.io/TensorRT-LLM/advanced/kv-cache-management.html
- TensorRT-LLM runtime scheduler policy: https://nvidia.github.io/TensorRT-LLM/performance/performance-tuning-guide/useful-runtime-flags.html
- vLLM automatic prefix caching: https://docs.vllm.ai/features/automatic_prefix_caching.html
- vLLM metrics design: https://docs.vllm.ai/en/latest/design/v1/metrics.html

## Labs
- [vllm-batching-lab.md](labs/vllm-batching-lab.md)
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
