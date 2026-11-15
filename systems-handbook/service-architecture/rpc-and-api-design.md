---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - service-architecture/foundations.md
---

# RPC and API Design

## Key Questions
1. When should a boundary be unary RPC, streaming RPC, queue submission, or bulk batch?
2. How do schema evolution mistakes become production outages instead of compile errors?
3. What makes an API operationally debuggable instead of only developer-friendly?
4. When should an endpoint expose partial success, pagination, or asynchronous completion?
5. How do error models and status codes affect retries, paging, and user-visible behavior?
6. Why do "thin" APIs still create large operational blast radii?
7. What compatibility guarantees are actually required for mixed-version rollouts?
8. How do you keep request shape from growing until one endpoint becomes impossible to scale?

## Mental Model
An API is an operational contract, not just a code interface. It defines request shape, response shape, timing expectations, failure semantics, compatibility boundaries, and the observability needed to debug live traffic. Good API design reduces ambiguity under failure. Bad API design forces operators to infer meaning from logs, timeouts, and accidental client behavior.

## Control Flow / Architecture
Choose the interaction pattern based on work shape:

- **Unary RPC**:
  - best for fast bounded work
  - simplest deadline and error handling
- **Streaming RPC**:
  - best for progressive results or long-lived transfers
  - requires flow control and cancellation discipline
- **Async submission + polling/callback**:
  - best for long-running jobs
  - decouples client latency from job completion
- **Batch API**:
  - reduces per-call overhead
  - must still describe partial success and per-item failure

Contract elements every service should make explicit:
- request identity
- timeout or deadline behavior
- idempotency guarantees
- versioning or schema compatibility rules
- pagination or chunking behavior
- error taxonomy and retryability

## Internal Mechanics
### Compatibility
Mixed-version fleets are normal during deployments. Compatibility must tolerate:
- older clients against newer servers
- newer clients against older servers
- background workers replaying older payloads

Breaking changes usually arrive through:
- deleting required fields
- changing enum meaning
- switching default behavior without version guard
- silently truncating or ignoring unknown data

### Error model
Useful error categories:
- caller bug or invalid input
- transient dependency or transport failure
- overloaded or rate-limited
- resource missing or already exists
- permission or auth failure

Operationally, the most important question is whether a client should retry, stop, or degrade. If status codes or error payloads do not answer that, clients will invent their own behavior.

### Streaming versus unary
Streaming helps when:
- results are large
- production of data and consumption of data can overlap
- cancellation should stop wasted work early

Streaming hurts when:
- clients or intermediaries do not handle backpressure
- observability only measures request start/end and loses per-message context
- partial delivery semantics are undefined

### Pagination and boundedness
Endpoints should bound:
- maximum response size
- maximum server-side scan time
- maximum fan-out

Unbounded list APIs create incidents through slow scans, huge payloads, and client retry loops. Pagination is not just a UI concern; it is a resource-control primitive.

### Contract observability
Each API should make these visible:
- route or method name
- status/result category
- dependency count or fan-out class
- payload size bucket
- caller identity or priority class
- server-side deadline or cancellation reason

Without that data, a route can be "slow" for months while the real issue is one payload class or one caller population.

## Operational Relevance
- Versioning mistakes turn routine rollouts into fleet-wide compatibility incidents.
- Ambiguous error semantics create retry storms and user-visible flapping.
- Bounded APIs are easier to protect with admission control and capacity math.
- Async completion patterns are often required for AI and HPC workflows where work exceeds human-interactive latency budgets.
- Route-level observability is usually more valuable than language-level type elegance once traffic is live.

## Debugging / Failure Scenarios
### Scenario: new client release breaks only part of the fleet
- Usually mixed-version incompatibility.
- Inspect:
  - which fields were added or made required
  - whether older servers reject unknown values
  - whether default semantics changed

### Scenario: endpoint p99 explodes only for large tenants
- Often payload-size or fan-out boundedness failure.
- Check:
  - response size histogram
  - downstream call count per request
  - pagination usage versus full scans

### Scenario: clients keep retrying bad requests
- Error taxonomy is wrong or undocumented.
- Validate:
  - status codes for invalid input
  - client library default retry behavior
  - presence of machine-readable retryability hints

## Observability
- request count, latency, and error rate by route and method
- payload size distributions
- pagination depth and page count
- fan-out count per request
- streaming cancellation count and stream duration
- mixed-version request volume during rollout
- retryability category counts

Use traces to separate:
- local serialization/deserialization time
- downstream time
- client cancellation
- queueing before handler execution

## References
- [service-architecture/foundations.md](foundations.md)
- [networking/tcp-internals.md](../networking/tcp-internals.md)
- [observability/distributed-tracing.md](../observability/distributed-tracing.md)
- [release-engineering/progressive-delivery.md](../release-engineering/progressive-delivery.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)

## Labs
- Hands-on extension: adapt [deadline-budget-lab.md](labs/deadline-budget-lab.md) so one endpoint streams partial progress and cancels work correctly when the client disconnects.
- Incident drill: [retry-storm-incident-drill.md](labs/retry-storm-incident-drill.md)
- Design prompt: take one real endpoint and write down its request boundedness, retryability, compatibility guarantees, and partial-failure semantics.
