---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - distributed-systems/foundations.md
---

# Distributed Transactions

## Key Questions
1. A payment service uses 2PC across payments and inventory; payments committed but coordinator crashed before inventory commit. What exact state is possible and how do you recover safely?
2. Why do participants in 2PC block in an in-doubt state, and which operational signals tell you they are stuck?
3. When does saga orchestration reduce blast radius versus making compensation logic harder?
4. What makes an API operation truly idempotent under retries, and what still breaks even with idempotency keys?
5. Why can distributed locks without fencing tokens still permit stale owners to write?
6. What does Kafka "exactly-once" guarantee, and where does duplication still happen end-to-end?
7. Why is 3PC rarely deployed despite reducing 2PC blocking in theory?
8. What is the tradeoff between using XA/2PC versus outbox + idempotent consumers?
9. How do you prevent retry storms from turning a local transaction failure into a global outage?
10. How do you prove whether a duplicated side effect came from replay, compensation bug, or lock expiry race?

## Mental Model
Distributed transactions are commit-agreement protocols under partial failure. Any solution must answer: who decides, how participants persist intent, what happens if decision messages are lost, and how side effects are made retry-safe. Strong atomicity (2PC-class protocols) pushes complexity into coordination latency and blocking behavior; weakly coordinated patterns (sagas, outbox, idempotent consumers) push complexity into compensation and reconciliation.

## Control Flow / Architecture
Transaction coordination patterns in practice:
1. **2PC/XA path**:
   - Coordinator drives prepare/commit phases across participants.
   - Participants hold locks and durable intent until final decision.
2. **Saga path**:
   - Sequence of local commits with compensating actions on failure.
   - Orchestrated centrally or choreographed via events.
3. **Outbox + CDC path**:
   - Local DB commit includes business row and outbox event atomically.
   - CDC publishes asynchronously; consumers apply idempotently.
4. **Lock/token guard path**:
   - External lock/election chooses active worker.
   - Fencing token protects downstream state from stale lock holders.

Architecture choice is a correctness contract, not a style preference.

## Internal Mechanics
### The Distributed Transaction Problem
Goal:
- Atomicity across nodes/services: all commit or all abort.

Why hard:
- Any participant or coordinator may fail mid-protocol.
- Network can delay/reorder/loss decision messages.
- Coordinator can commit subset before crash, leaving partial external visibility.

Cost floor:
- Classic atomic commit requires at least two network rounds plus durable logging.
- Lock holding and coordination serialization reduce throughput under contention.

### Two-Phase Commit (2PC)
Phase 1 — Prepare:
1. Coordinator sends `PREPARE` to all participants.
2. Participant validates constraints/resources, writes prepare record to WAL, locks needed data.
3. Participant replies `YES` or `NO`.

Phase 2 — Decision:
- If all `YES`: coordinator sends `COMMIT`.
- Otherwise: coordinator sends `ABORT`.
- Participants apply decision and release locks.

Coordinator failure cases:
1. Fails before `PREPARE`:
   - No participant has durable yes-vote; safe to abort on timeout.
2. Fails after `PREPARE`, before decision:
   - Participants that voted `YES` are in uncertain/in-doubt state.
   - Must block, hold locks, and wait for coordinator recovery or cooperative resolution.
3. Fails after sending `COMMIT` to subset:
   - Some participants committed, others uncertain/aborted.
   - Core operational hazard: externally partial commit visibility.

In-doubt transactions:
- Participant has durable prepare but no final decision record.
- Locks/resources may remain held indefinitely until decision is recovered.

Performance profile:
- Two RTTs minimum plus forced log writes at each participant.
- Serializable scope magnifies lock contention and tail latency.

Real implementations:
- XA/JTA (JDBC distributed transactions).
- PostgreSQL prepared transactions / FDW integrations.
- MySQL XA.

### Three-Phase Commit (3PC)
Mechanism:
- Adds pre-commit phase between prepare and commit to reduce blocking behavior.
- Participants can decide abort/commit under some coordinator-failure windows.

Limitation:
- Unsafe under network partitions and timing uncertainty.
- Partitioned groups can make conflicting unilateral decisions.

Operational reality:
- Rare in production.
- Consensus-backed commit (Paxos/Raft commit families) is preferred when stronger fault model coverage is required.

### Saga Pattern
Definition:
- Break global transaction into local transactions plus compensating actions.

Coordination modes:
1. **Choreography**:
   - Services react to events.
   - Lower central coupling, harder global state visibility.
2. **Orchestration**:
   - Central saga controller commands steps and tracks progress.
   - Clear control flow, explicit failure handling point.

Failure handling:
- If step `N` fails, run compensations for `N-1 ... 1` in reverse order.
- Compensations must be idempotent and semantically valid for partial progression.

Use when:
- Long-lived workflows.
- Cross-service ownership with separate databases.
- Eventual consistency acceptable.

Avoid when:
- Immediate strict consistency required.
- Financial/regulatory flows where compensation is not equivalent to non-execution.

### Idempotency
Definition:
- Reapplying operation yields same externally visible effect as single execution.

Why mandatory:
- At-least-once retries without idempotency create duplicates/double side effects.

Idempotency key pattern:
1. Client sends unique operation key.
2. Server atomically records key -> response/result.
3. Retry with same key returns stored result without re-executing side effect.

Database-level tools:
- `INSERT ... ON CONFLICT DO NOTHING/UPDATE`.
- Conditional `UPDATE ... WHERE version = ?`.
- Compare-and-swap primitives.

HTTP semantics:
- `GET`, `PUT`, `DELETE` are idempotent by semantics.
- `POST` is generally non-idempotent unless explicitly keyed.
- `PUT /orders/{id}` can be idempotent; `POST /orders` usually is not.

### Distributed Locks
Use case:
- Ensure one active worker/owner for non-reentrant critical actions.

Redis `SETNX` pattern pitfalls:
1. Crash without TTL -> lock leak.
2. TTL expiry before work completion -> concurrent owners.
3. Slow owner releasing lock after expiry can delete newer owner's lock.

Mitigation:
- Store unique token per acquisition; release only if token matches (compare-and-delete script).
- Extend lease carefully with ownership verification.

Redlock:
- Acquire majority across independent Redis nodes.
- Critique: pause/clock/network timing can still allow dual owners in some failure schedules.

Fencing tokens:
- Lock service returns monotonically increasing token.
- Downstream storage rejects operations with stale token.
- Converts ambiguous lock ownership into enforceable write ordering.

etcd locks:
- Lease-backed key creation on linearizable store.
- First successful create owns lock.
- Lease expiry or delete releases lock; waiters watch deletion events.
- Safety derives from etcd linearizability + lease semantics.

### Exactly-Once Delivery and Processing
Delivery models:
1. **At-most-once**:
   - No retries; drops possible.
2. **At-least-once**:
   - Retries until ack; duplicates possible.
3. **Exactly-once (effective)**:
   - Requires coordinated producer/consumer + idempotent side effects.

Kafka transactions:
- Producer writes atomically across partitions in one transaction.
- Consumer offset commit can be atomically tied to produced outputs.
- Enables exactly-once semantics within Kafka transactional boundary.

End-to-end caveat:
- If consumer writes to non-transactional external store, duplicates can still occur.
- Exactly-once must be enforced across entire pipeline (idempotent sinks, dedupe keys, transactional outbox patterns).

## Operational Relevance
1. 2PC gives strong atomicity but introduces blocking and lock retention failure modes.
2. Sagas reduce lock contention but require explicit compensation correctness proofs.
3. Idempotency keys should be standardized at platform level, not per-service ad hoc.
4. Lock safety in distributed environments requires fencing, not only lease expiry.
5. Exactly-once claims should be audited boundary-by-boundary (broker, app, sink).
6. Outbox + CDC is often the most practical high-throughput alternative to XA across services.
7. Coordinator health and decision-log durability are critical control-plane dependencies.

## Debugging / Failure Scenarios
1. **2PC partial commit after coordinator crash**:
   - Payments participant has `COMMIT` record; inventory has prepared/in-doubt.
   - Recovery:
     - Inspect coordinator decision log/WAL first.
     - Query participant transaction state tables.
     - Drive consistent commit/abort completion tool using authoritative decision record.
     - If decision lost, escalate to reconciliation workflow with business compensations.

2. **In-doubt lock pile-up**:
   - Coordinator outage leaves many prepared transactions blocking rows.
   - Symptom: rising lock wait timeout, throughput collapse.
   - Action: isolate in-doubt XIDs, recover coordinator log, resolve oldest blockers first.

3. **Saga compensation bug**:
   - Step 4 fails; compensation of step 2 is non-idempotent and runs twice.
   - Result: over-refund/negative inventory.
   - Fix: idempotent compensation keys + explicit saga state machine transitions.

4. **Redis lock stale-owner write**:
   - GC pause exceeds TTL; new owner acquires lock; old owner resumes and writes.
   - Prevent with fencing token validation in storage layer.

5. **Kafka EOS misunderstanding**:
   - Consumer transactionally commits offsets but writes to external DB without idempotency.
   - Duplicate external writes after rebalance/retry.

6. **Outbox drift**:
   - App writes business table but skips outbox in some code path.
   - Downstream missing events despite local success.
   - Detect with reconciliation queries between source tables and outbox stream.

7. **Retry storm on coordinator**:
   - Clients retry ambiguous commit status aggressively.
   - Coordinator recovery delayed by overload.
   - Apply jitter/backoff and idempotent status-check endpoint.

## Observability
Transaction safety signals:
1. **2PC health**:
   - Prepare->commit latency distribution.
   - In-doubt transaction count/age.
   - Coordinator decision-log fsync latency.
2. **Lock pressure**:
   - Lock wait time, deadlock counts, prepared transaction locks held.
3. **Saga state**:
   - Step success/failure rates.
   - Compensation execution count and compensation failure rate.
4. **Idempotency layer**:
   - Duplicate-key hit rate.
   - Key-store TTL expiry vs retry window mismatch.
5. **Lock correctness**:
   - Lease renewal failures.
   - Fencing token monotonicity violations/rejections.
6. **Messaging semantics**:
   - Redelivery rate.
   - Consumer offset lag.
   - EOS transaction abort/timeout metrics.
7. **CDC/outbox integrity**:
   - Outbox backlog age.
   - Source commit LSN vs connector position vs sink apply position.

Operational practice:
- Build automated recovery tooling for in-doubt 2PC and partial saga states.
- Continuously run fault-injection drills for coordinator crash, broker duplicate delivery, and lock expiry pause scenarios.

## References
- Gray, J.; Reuter, A. *Transaction Processing: Concepts and Techniques.*
- Gray, J. "Notes on Data Base Operating Systems" (2PC foundational treatment), 1978-era transaction commit literature.
- Garcia-Molina, H.; Salem, K. "Sagas." ACM SIGMOD 1987. https://doi.org/10.1145/38713.38742
- Kleppmann, M. "How to do distributed locking." 2016. https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html
- Kleppmann, M. *Designing Data-Intensive Applications*, Chapter 9.
- Kafka transactions documentation: https://kafka.apache.org/documentation/#transactions
- Redlock algorithm description: https://redis.io/docs/latest/develop/use/patterns/distributed-locks/
- Kleppmann Redlock analysis (same distributed locking article above).

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Distributed Transactions on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Distributed Transactions is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Distributed Transactions is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
