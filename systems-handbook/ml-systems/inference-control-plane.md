---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
  - service-architecture/foundations.md
---

# Inference Control Plane

## Key Questions
1. What is the operational difference between routing a request and assigning it to model capacity?
2. How do model registry, rollout, scheduler, and admission policy interact during inference changes?
3. Why do inference incidents often look like data-plane latency problems when the root cause is control-plane churn?
4. How should model versions, hardware classes, and tenancy be represented in routing policy?
5. What metadata must be consistent before a new model can receive production traffic?
6. When should capacity be reserved, overbooked, or dynamically assigned?
7. How do you roll back a bad model or runtime version without causing capacity collapse?
8. Which signals show the control plane is unstable even when serving pods are individually healthy?

## Mental Model
The inference data plane generates tokens or predictions. The inference control plane decides which model version runs where, on which hardware, for which tenants, with what limits, and under what rollout policy. Most large inference systems fail not because a single server crashes, but because the control plane causes bad placement, uneven routing, stale metadata, or unstable rollouts faster than operators can correct them.

## Control Flow / Architecture
Typical control-plane loop:

1. Model artifact is registered with versioned metadata.
2. Placement policy decides eligible hardware, regions, and runtime.
3. Capacity manager allocates or scales serving pools.
4. Router or gateway sends traffic by model, tenant, and priority.
5. Health and SLO feedback adjust admission or rollback decisions.

Major control-plane components:
- model registry
- deployment controller
- capacity allocator
- routing policy engine
- admission and quota service
- metrics and rollback guardrails

## Internal Mechanics
### Metadata that must agree
- model version
- tokenizer and pre/post-processing version
- runtime or engine version
- hardware compatibility
- memory and KV-cache requirements
- rollout weight or traffic class

Partial convergence across those fields creates silent badness:
- wrong tokenizer with right model
- right model on wrong memory class
- new runtime with old kernel or driver assumptions

### Routing dimensions
Useful routing keys:
- model name and version
- tenant or project
- latency class
- context length or request size
- region and hardware class

Routing should not only choose a host. It should preserve fit between request shape and serving capacity.

### Capacity assignment
Control-plane policies commonly choose among:
- fixed reserved pools
- warm spare pools
- autoscaled shared pools
- dedicated tenant pools

The wrong policy appears as either high idle cost or constant cold-start and eviction churn.

Operational timing anchors:
- model load and engine warmup commonly land in the `30-120s` range for large models, depending on artifact size, storage path, and compile/warmup behavior.
- health probes in the `5-10s` cadence range are common, but liveness and readiness must not mean the same thing for large-model serving.
- drain windows in the `30-60s` range are typical when you need in-flight requests to finish and KV-backed sessions to clear safely.

### Rollout mechanics
Inference rollout usually needs multiple gates:
- artifact loads successfully
- model health checks pass
- latency and quality guardrails hold
- memory headroom remains acceptable

For risky model or runtime changes, a small canary such as `~10%` of traffic for `~5m` is often enough to catch rollout-induced control-plane mistakes before the entire fleet reloads or churns.

A rollback must unwind both traffic weight and capacity placement. Otherwise the system can “roll back” to a version that no longer has enough warm capacity.

## Operational Relevance
- Inference control planes are production schedulers with model-specific constraints.
- Metadata consistency is as important as host health.
- Rollout and rollback need to reason about warm capacity, tokenizer compatibility, and request-shape fit, not just binary version.
- Stable control planes reduce p99 latency and capacity waste simultaneously because they avoid needless churn.

## Debugging / Failure Scenarios
### Scenario: p99 rises after model rollout, but serving pods look healthy
- Often control-plane mismatch:
  - requests routed to wrong hardware class
  - cold pools received too much traffic
  - KV-cache sizing mismatch after version change
  - liveness passing while readiness is functionally false because model load, prefix cache warmup, or engine compile is still incomplete

### Scenario: rollback executed, but errors continue
- Check:
  - router weights
  - warm capacity on old version
  - tokenizer/runtime sidecar version
  - config propagation lag
  - `ready` versus `desired` replica counts during the rollback window

### Scenario: one tenant starves others during burst
- Usually missing quota or priority isolation in control plane, not only data-plane overload.

## Observability
- routing weight and applied config version
- model version by host and pool
- admission rejects by tenant and model
- cold-start rate and warm-pool availability
- placement failures by hardware incompatibility
- rollout progress and rollback latency
- control-plane write rate versus convergence lag
- `model_load_duration_seconds`
- ready replicas versus desired replicas
- canary error rate and latency delta versus baseline

High-signal views:
- intended versus applied serving topology
- per-model pool saturation
- config propagation lag during incidents

## References
- [ml-systems/inference-serving.md](inference-serving.md)
- [service-architecture/sharding-discovery-and-config.md](../service-architecture/sharding-discovery-and-config.md)
- [orchestration/kubernetes-scheduling.md](../orchestration/kubernetes-scheduling.md)
- [cloud-infrastructure/kubernetes-at-scale.md](../cloud-infrastructure/kubernetes-at-scale.md)
- [sre/change-management.md](../sre/change-management.md)

## Labs
- Design prompt: draw the control plane for one model-serving path in your environment and identify the exact metadata fields that must converge before traffic shifts safely.
