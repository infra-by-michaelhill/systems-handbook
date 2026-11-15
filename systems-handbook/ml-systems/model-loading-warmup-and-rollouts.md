---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/inference-control-plane.md
  - ml-systems/inference-serving.md
---

# Model Loading, Warmup, and Rollouts

## Key Questions
1. Why do model cold starts often behave like capacity incidents rather than simple startup delays?
2. What is the operational difference between artifact download, weight load, runtime initialization, and warmup?
3. When do warm pools justify their cost?
4. How should a rollout gate on model readiness instead of only process health?
5. Why can a technically successful rollout still collapse latency?
6. What should be warmed: model weights, CUDA graphs, KV cache state, or tokenizer/runtime paths?
7. How do you size rollout steps when model size and request mix change together?
8. When is rollback slow because the old version is no longer truly warm?

## Mental Model
Model startup is usually a multi-stage path:

- artifact availability
- weight load
- memory allocation
- runtime/kernel initialization
- optional warmup traffic

A pod or worker can be "up" while still being operationally cold. Real rollout safety requires capacity that is both reachable and warm enough to absorb traffic without breaking latency SLOs.

## Control Flow / Architecture
### Cold-start path
1. Artifact is fetched or mounted.
2. Runtime loads weights and allocates memory.
3. Kernels, graphs, or engine-specific state are initialized.
4. Warmup requests execute.
5. Instance is marked ready for production traffic.

### Rollout path
1. New capacity is created.
2. Readiness is validated at model-specific gates.
3. Traffic is shifted incrementally.
4. Latency and memory headroom are observed.
5. Old capacity is drained only after the new pool proves stable.

## Internal Mechanics
### Why cold starts hurt
Large models amplify:

- storage read time
- host-to-device transfer
- memory admission failures
- runtime compile or graph-capture cost

If many cold instances start during a burst, the platform is effectively paying startup cost at the same time it needs low latency.

### Warmup
Useful warmup stages include:

- tokenizer and prompt path validation
- one or more realistic prefills
- short decode loops
- engine- or graph-initialization paths

Warmup should resemble real request shapes enough to prove readiness, not just return 200 OK on a trivial prompt.

### Warm pools
Warm pools cost money because memory and GPUs are held idle or semi-idle. They buy:

- faster admission during bursts
- safer rollouts
- lower TTFT during failover

This is a direct latency-versus-idle-capacity tradeoff.

### Rollout and rollback safety
Rollout risk rises when:

- model memory footprint changes
- context-length limits change
- runtime version changes
- scheduler policy changes with the model

Rollback also needs warm old capacity. Otherwise "rollback" means routing traffic back to a cold pool and simply changing the shape of the outage.

## Operational Relevance
- Model startup is a capacity-planning input, not only an implementation detail.
- Warmup policy directly affects rollout safety and burst handling.
- Readiness should be model-aware and latency-aware, not just process-aware.

## Debugging / Failure Scenarios
### Scenario: rollout completed but p99 doubled
Check whether traffic was shifted onto capacity that was technically live but still cold in practice.

### Scenario: autoscaler adds replicas but queue keeps growing
Check whether new replicas are spending most of their time in model load and warmup instead of actually serving traffic.

### Scenario: rollback did not restore latency
Check whether old capacity had already been drained or gone cold.

## Observability
- cold-start duration by phase
- artifact fetch time
- model-load time
- warmup completion time
- ready-but-cold versus truly warmed instance count
- traffic shift rate during rollout

## References
- vLLM disaggregated serving and prefill examples: https://docs.vllm.ai/examples/online_serving/disaggregated_serving.html
- vLLM disaggregated prefill: https://docs.vllm.ai/en/latest/examples/online_serving/disaggregated_prefill/
- TensorRT-LLM performance tuning guide: https://nvidia.github.io/TensorRT-LLM/performance/performance-tuning-guide/index.html

## Labs
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
