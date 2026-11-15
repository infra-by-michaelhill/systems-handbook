---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/inference-control-plane.md
  - ml-systems/inference-latency-and-tail-control.md
---

# Inference Autoscaling and Admission Control

## Key Questions
1. Why are GPU utilization and replica count usually poor primary autoscaling signals for LLM serving?
2. What signals better predict user-visible latency and imminent overload?
3. When should a service shed work instead of queuing it?
4. How do queue caps, token budgets, and tenant quotas work together?
5. Why can autoscaling destabilize inference fleets during cold-start-heavy bursts?
6. What is the difference between scaling for throughput and scaling for latency SLOs?
7. How do admission policies prevent noisy-neighbor behavior in shared fleets?
8. Which control loops need to be slow and which need to be fast?

## Mental Model
Inference fleets have two coupled control loops:

- autoscaling:
  - changes available capacity
- admission control:
  - decides which work may enter the system now

Autoscaling is usually too slow to protect the service from sudden overload. Admission control is the fast protection boundary. If admission policy is weak, the service converts bursts into long queues and tail collapse while the autoscaler is still warming new capacity.

## Control Flow / Architecture
### Fast-path protection
1. Request arrives.
2. Service checks queue length, token budget, and tenant policy.
3. Request is admitted, delayed, downgraded, or rejected.

### Slow-path capacity control
1. Control plane watches queueing and latency signals.
2. Additional warm or cold capacity is requested.
3. New capacity loads, warms, and joins the fleet.
4. Admission limits are adjusted as available capacity changes.

## Internal Mechanics
### Better autoscaling signals
Useful signals include:

- queued requests
- queued prompt tokens
- p95 or p99 TTFT
- active KV tokens
- admitted versus rejected rate

Raw GPU utilization can stay high in both healthy throughput regimes and unhealthy queue-collapse regimes. It lacks enough context to drive scaling alone.

Operational targets:
- active KV pressure in the `70-85%` range is often a healthier scaling input than raw GPU utilization.
- if request rejection stays above roughly `~5%` outside explicitly degraded modes, treat it as a capacity warning rather than "normal shedding."

### Admission control
Admission decisions commonly use:

- max queue length
- max queued tokens
- max active sequences
- tenant or priority quotas
- request-shape guards for long prompts or huge max-token asks

Good admission protects the fleet from work it cannot serve within policy.

### Autoscaling lag
Autoscaling is often bounded by:

- image start time
- model load time
- warmup time
- scheduler propagation

For large-model fleets this often means `30-120s` before fresh capacity is truly useful, which is why cold-start-heavy bursts need admission protection first.

That lag is why queueing must be bounded independently.

### Multi-tenant isolation
Shared inference fleets need:

- quotas
- priorities
- fair scheduling
- explicit downgrade or rejection paths

Otherwise one tenant's burst becomes another tenant's p99 incident.

## Operational Relevance
- Admission control is the primary overload tool for inference.
- Autoscaling should be guided by latency-correlated signals, not just device activity.
- Shared fleets need policies that make overload behavior predictable rather than accidental.
- Scale-from-zero or cold-capacity recoveries can be `10-100x` slower than routing into warm capacity, so policies that look safe in stateless CPU services are often wrong for LLM serving.

## Debugging / Failure Scenarios
### Scenario: replicas scale up but latency still collapses
Check whether:

- scaling is too slow relative to burst size
- cold-start time dominates
- queue caps are too loose
- long-prompt traffic is consuming token budget faster than expected
- cache-pressure and queue-depth thresholds are so close together that the autoscaler is oscillating instead of adding stable headroom

### Scenario: one tenant causes global p99 regression
Check quota enforcement, token-based admission, and tenant-level queue isolation.

### Scenario: rejection rate rises while GPUs are not full
Check whether memory or KV budget, not compute, is the limiting resource.

### Scenario: fleet oscillates every couple of minutes
If you see a repeated `~2m` rise-and-fall pattern in queue depth or TTFT, suspect scaling thresholds that are too close together relative to model-load and warmup time.

## Observability
- admitted, queued, rejected request rate
- queued token count
- active sequence count
- per-tenant quota utilization
- scaling events and time-to-ready
- TTFT percentiles during scaling
- KV-cache utilization alongside queue depth

## References
- TensorRT-LLM runtime policy flags: https://nvidia.github.io/TensorRT-LLM/performance/performance-tuning-guide/useful-runtime-flags.html
- vLLM metrics design: https://docs.vllm.ai/en/latest/design/v1/metrics.html
- vLLM metrics instrumentator: https://docs.vllm.ai/en/latest/api/vllm/entrypoints/serve/instrumentator/metrics/

## Labs
- [inference-admission-control-lab.md](labs/inference-admission-control-lab.md)
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
