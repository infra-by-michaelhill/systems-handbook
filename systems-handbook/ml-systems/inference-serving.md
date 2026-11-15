---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
---

# Inference Serving

## Key Questions
Questions this page equips you to answer:

1. For long-context serving, how do you compute KV cache as the binding memory constraint and derive max concurrency?
2. TTFT spikes while GPU utilization remains high. Is this batching scheduler policy, prefill queueing, or CPU orchestration overhead?
3. Why does speculative decoding accelerate code workloads more than open-ended chat?
4. When does disaggregating prefill and decode improve p99 despite KV transfer overhead?
5. An INT8-quantized model produces visibly degraded outputs on reasoning tasks. What quantization artifact causes this and how do you diagnose it?
6. Continuous batching is enabled but p99 TTFT is 10× p50 TTFT. What scheduling behavior causes this?

## Mental Model

Inference is fundamentally different from training: the compute pattern is **autoregressive** (token by token), the memory constraint is **KV cache** (not weights), and the SLO is **latency** (not throughput).

The two phases have different compute profiles:
- **Prefill**: compute-bound. Process the prompt in one forward pass. GPU utilization is high. Scales with sequence length quadratically.
- **Decode**: memory-bandwidth-bound. Generate one token per forward pass. GPU is underutilized for small batches because each step moves all KV cache through HBM.

Efficient serving requires **batching decode steps** across many concurrent requests to amortize the memory bandwidth cost of loading model weights and KV cache on each token generation step.

## Control Flow / Architecture

### Request lifecycle (vLLM / continuous batching)
1. Request arrives at the serving frontend; tokenized; added to waiting queue.
2. Scheduler selects requests for the next forward pass based on KV cache availability and priority.
3. **Prefill step**: selected prefill requests processed in a single batched forward pass; KV cache for the prompt is materialized and stored in paged KV blocks.
4. **Decode step**: all in-progress requests run one decode step together. Each generates one token; KV blocks grow by one entry per request.
5. Output token checked: if stop condition (EOS, max tokens), request completes; KV blocks freed.
6. New requests promoted from waiting queue as KV cache capacity permits.

## Internal Mechanics

### 1. KV cache memory model

Each token in context requires storing key and value tensors for every layer and head:

```
KV cache per token = 2 × num_layers × num_kv_heads × head_dim × precision_bytes
```

Example: Llama-3 70B (80 layers, 8 KV heads, 128 head_dim, BF16):
```
2 × 80 × 8 × 128 × 2 bytes = 327,680 bytes ≈ 320 KB per token
```

For an H100 with 80 GB HBM, after loading model weights (~140 GB for BF16, requiring 2× H100 for 70B), KV cache capacity per GPU limits maximum context × concurrency:

```
max_concurrent_tokens = available_HBM / bytes_per_token
```

At 320 KB/token with 20 GB available for KV cache: ~62,500 tokens of context capacity. With 4096-token contexts: ~15 concurrent requests.

**KV cache is the binding constraint for long-context serving**, not compute or weight memory.

Operational guidance:
- in practice, running KV utilization in roughly the `70-85%` band is usually where good fleets get most of the concurrency benefit without living permanently on the eviction cliff.
- once effective KV occupancy stays above that band, tail risk rises quickly because small prompt-mix changes or long generations can force reclaim, admission stalls, or cache churn.

### 2. PagedAttention (vLLM)

Standard KV cache pre-allocates memory for the maximum sequence length, wasting HBM for short sequences and causing fragmentation.

PagedAttention allocates KV cache in fixed-size **pages** (blocks of 16 tokens by default):
- Pages are allocated on demand as sequences grow.
- Pages for a sequence need not be contiguous in memory.
- On sequence completion, pages are returned to a free pool.
- Multiple requests can share pages for identical prefixes (prefix caching).

**Utilization**: PagedAttention achieves near-100% KV cache utilization vs 50–70% for pre-allocation schemes. This directly translates to higher maximum concurrency.

### 3. Continuous batching (Orca)

Static batching: wait until batch is full, run prefill for all, then decode until all complete. Problem: short requests are blocked waiting for long requests in the same batch to complete.

Continuous batching (iteration-level scheduling): at every decode step, the scheduler can insert new requests (their prefill happens at the next step) and remove completed requests. No request waits for others to finish.

**Effect on latency distribution**: continuous batching decouples TTFT from other requests' decode length. Latency becomes a function of:
1. Scheduler's queue depth at arrival time (prefill queueing delay).
2. Prefill compute time (proportional to prompt length).
3. Decode steps to generate the response.

**TTFT spikes under load**: when prefill requests queue up because the scheduler is prioritizing decode steps, long prompts accumulate in the waiting queue. This is a scheduler policy decision — some implementations (chunk prefill) limit prefill work per step to prevent blocking decodes.

### 4. Prefill vs decode disaggregation

Prefill and decode have different hardware preferences:
- **Prefill**: compute-bound → benefits from high FLOP/s GPUs; can be batched across long sequences.
- **Decode**: memory-bandwidth-bound → benefits from high HBM bandwidth; benefits from batching many requests.

**Disaggregated serving**: separate prefill nodes (handle all incoming prompts) and decode nodes (handle all ongoing generation). KV cache transferred from prefill node to decode node after prompt processing.

**When disaggregation wins**: high-variance request mix (some very long prompts, many short prompts). Long-prompt prefills on dedicated prefill nodes do not block decode steps on other nodes.

**Transfer overhead**: KV cache transfer is `num_layers × kv_heads × head_dim × 2 × prompt_tokens × 2 bytes`. For a 4096-token prompt on a 70B model: ~1.3 GB over IB. At 200 Gbps: ~52 ms. Must be less than the benefit from isolation.

### 5. Speculative decoding

A draft model generates N tokens speculatively; the target model verifies all N tokens in one forward pass (which processes N tokens in parallel, like prefill).

**Acceptance rate**: proportion of draft tokens accepted by the target model. If acceptance rate is `α`:
- Average tokens generated per target forward pass: `N × α + 1 - (1-α)` (geometric series).
- Effective speedup vs naive decode: `(N × α + 1) / 1` at matched compute cost.

**Why code > open-ended chat**: code has high predictability (variable names, syntax patterns). Draft model acceptance rates on code: 70–85%. On open-ended chat: 40–60%. Speculative decoding is most effective when the output distribution is concentrated.

**Requirements**: draft model must be fast (small) and the target model forward pass must be able to process N tokens efficiently (same as prefill — compute-bound, parallelizable). Typical: 3–5 draft tokens per target step.

### 6. Quantization

Reduce memory and increase throughput by storing weights and/or activations at lower precision:

| Method | Precision | Memory reduction | Accuracy impact | Notes |
|---|---|---|---|---|
| FP8 | 8-bit float | 2× vs BF16 | Minimal with calibration | Requires H100; activation scaling needed |
| INT8 (SmoothQuant) | 8-bit int | 2× vs BF16 | Low for most tasks | SmoothQuant migrates quantization difficulty from activations to weights |
| GPTQ | 4-bit int | 4× vs BF16 | Low-moderate | Post-training; calibrated per-layer |
| AWQ | 4-bit int | 4× vs BF16 | Lower than GPTQ | Activation-aware; protects salient weights |
| INT4 (aggressive) | 4-bit int | 4× vs BF16 | Noticeable on reasoning | Not recommended for sensitive tasks |

**Quantization artifacts on reasoning tasks**: attention heads that process numeric or logical relationships have high-magnitude activations. INT8 quantization with per-tensor scaling may clip these, causing attention softmax to compute near-uniform distributions. Diagnosis: compare per-layer activation histograms between BF16 and INT8 versions; look for layers where max activation exceeds the quantization range.

**FP8 for inference** (H100): TensorRT-LLM and vLLM support FP8 with per-tensor scaling. Weight quantization only (W8A16) has less accuracy impact than weight+activation quantization (W8A8).

### 7. Chunked prefill

Long prompts cause TTFT to spike because prefill of a 32K-token prompt is expensive. Chunked prefill splits the prefill across multiple steps:

- Prefill chunk size: 512 or 1024 tokens per step.
- A 32K prompt takes 32–64 steps to prefill.
- During each prefill step, decode steps for other requests continue.

**Tradeoff**: reduces prefill interference with decode; increases time-to-first-token for the individual long-context request. Net effect: TTFT p99 improves at the cost of slightly higher mean TTFT.

### 8. SLO definitions

| Metric | Definition | Typical target |
|---|---|---|
| TTFT (time to first token) | Time from request receipt to first output token | < 1s for interactive; < 200ms for latency-sensitive |
| TBT (time between tokens) | Inter-token latency during decode | < 50ms for human-readable streaming |
| E2E latency | TTFT + TBT × output_tokens | Depends on use case |
| Throughput | Tokens generated per second across all requests | Maximized subject to TTFT/TBT SLOs |

**TTFT vs TBT tradeoff**: larger batches improve throughput and TBT (amortize weight loading), but increase TTFT (queuing delay). Scheduler policy controls this tradeoff.

## Operational Relevance

- **KV cache is the capacity planning unit**: for a given model and context length, KV cache size determines max concurrent requests. Size this before deployment.
- **Continuous batching is the default**: vLLM, TensorRT-LLM, SGLang all implement it. The key tuning parameter is `max_num_seqs` (max concurrent sequences) and `max_num_batched_tokens` (max tokens per step).
- **Quantization for throughput, not just memory**: FP8 and INT8 double the compute throughput on Tensor Cores vs BF16. At equal accuracy, prefer quantized models for throughput targets.
- **Disaggregation for mixed workloads**: if serving a mix of short-chat and long-document requests, disaggregated prefill/decode prevents long prompts from blocking chat users.
- **Monitor acceptance rate for speculative decoding**: if acceptance rate drops below 40%, speculative decoding is net-negative. Adjust draft model or disable.

## Debugging / Failure Scenarios

### Scenario: TTFT spikes at high load
1. Check scheduler queue depth: is the prefill queue growing? (`vllm_num_waiting_requests` metric).
2. Check if long-prompt requests are dominating prefill compute: log prompt length distribution.
3. Enable chunked prefill with chunk size 512 to limit prefill interference.
4. Check CPU orchestration overhead: if the loop between steps takes >5ms on CPU, that contributes to TTFT.

### Scenario: OOM during serving after stable initial period
1. KV cache fragmentation: many requests at different stages leave partially-filled pages. PagedAttention should handle this; check that eviction policy is active.
2. Memory leak in the serving framework: track `torch.cuda.memory_allocated()` over time.
3. Prefix cache growing unbounded: verify prefix cache has an LRU eviction policy.
4. Check if requests are completing and KV blocks are being freed: look for monotonically growing `vllm_gpu_cache_usage_perc`.
5. If TTFT stays roughly stable while generation p99 or inter-token latency climbs, suspect eviction churn or cache-pressure cascades before blaming raw GPU math throughput.

### Scenario: Output quality degraded after quantization
1. Run a benchmark task (MMLU, HumanEval) on both BF16 and quantized models.
2. If degradation is task-specific (math, code), check per-layer activation ranges at those layer types.
3. Try W8A16 (weights only) instead of W8A8 (weights + activations).
4. For GPTQ/AWQ: verify calibration dataset included samples from the target domain.

## Observability

- **TTFT histogram**: p50, p95, p99 — alert on p99 exceeding SLO.
- **TBT histogram**: decode inter-token latency; alert if p99 > 50ms for interactive use.
- **KV cache utilization**: `vllm_gpu_cache_usage_perc`; alert at 90% (near-full cache causes queuing).
- **Queue depth**: request queue size or `cache_blocks_used/cache_blocks_total` plus waiting requests is often the fastest way to separate memory-bound overload from compute-bound prefill delay.
- **Queue depth**: `vllm_num_waiting_requests`; sustained >0 indicates capacity constraint.
- **Batch size distribution**: average number of requests per forward pass; low values indicate underutilization.
- **Speculative acceptance rate**: tokens accepted per draft batch; alert below 40%.
- **GPU utilization**: should be >70% at load; low utilization with high TTFT indicates CPU bottleneck.

## References
- Kwon et al. "Efficient Memory Management for Large Language Model Serving with PagedAttention". SOSP 2023.
- Yu et al. "Orca: A Distributed Serving System for Transformer-Based Generative Models". OSDI 2022.
- Leviathan et al. "Fast Inference from Transformers via Speculative Decoding". ICML 2023.
- Lin et al. "AWQ: Activation-aware Weight Quantization for LLM Compression and Acceleration". 2023.
- Xiao et al. "SmoothQuant: Accurate and Efficient Post-Training Quantization for Large Language Models". ICML 2023.
- vLLM documentation (docs.vllm.ai).
- NVIDIA TensorRT-LLM documentation.

## Labs
- [vllm-batching-lab.md](labs/vllm-batching-lab.md)
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
