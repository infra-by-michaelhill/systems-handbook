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

# Consensus

## Key Questions
1. An etcd cluster has 5 members; 2 are partitioned away. What happens to writes, linearizable reads, and watch progress on the remaining 3?
2. A new Raft leader is elected and then overwrites entries from the old leader. Why is this safe?
3. Why does Raft's commit rule require majority replication in the *current term* to mark entries committed?
4. How do randomized election timeouts reduce split votes, and what happens when timeout ranges overlap badly?
5. A follower is down for hours. How does Raft catch it up, and when is snapshot install used instead of log replay?
6. Why can an old leader in a minority partition return stale reads, and how do ReadIndex/lease reads prevent linearizability violations?
7. Why is naive multi-node membership reconfiguration unsafe, and how does joint consensus prevent dual-majority split brain?
8. etcd is healthy but write latency jumps. Which Raft-path metrics isolate leader CPU saturation vs follower RTT vs fsync bottlenecks?
9. When should you prefer Union of Raft+state machine semantics over external distributed locks for coordination?
10. Paxos and Raft have similar fault tolerance. Why did Raft dominate operator-facing infrastructure systems?

## Mental Model
Consensus is replicated log agreement under uncertainty: a cluster must produce one authoritative command order despite crashes, partitions, and delayed messages. Safety means never diverging on committed history; liveness means making progress when timing eventually stabilizes. Raft achieves this with a single active leader per term, majority quorum intersection, and strict log/term rules that make rollback of uncommitted history safe and expected.

## Control Flow / Architecture
Consensus-backed control plane architecture (etcd/Consul/TiKV-like):
1. Client sends command to current leader endpoint.
2. Leader assigns next log index in current term and appends locally.
3. Leader replicates via AppendEntries to followers.
4. Once majority acknowledges (with term constraints), entry is committed.
5. All members apply committed entries to deterministic state machine in index order.
6. Read path chooses consistency mode:
   - Linearizable read: leader validates leadership/quorum (ReadIndex or equivalent).
   - Lease/local read: lower latency, depends on bounded clock assumptions.
7. Membership and snapshot subsystems maintain quorum safety and bounded log growth.

This architecture yields replicated state machines, distributed lock services, election primitives, and atomic broadcast semantics.

## Internal Mechanics
### Consensus Problem
Given multiple processes:
- **Validity**: chosen value must be proposed by some process.
- **Safety (agreement)**: no two processes decide different values.
- **Liveness**: processes eventually decide (under practical timing assumptions).

Why hard:
- FLP: in pure asynchrony with one crash fault, deterministic consensus cannot guarantee termination.
- Practical systems assume partial synchrony: timeouts may be wrong temporarily, but eventually become informative enough for progress.

What consensus enables:
- Replicated state machines.
- Leader election with safety.
- Distributed lock/service-coordination primitives.
- Total-order broadcast.

### Raft Mechanics
Roles:
- Follower: passive, responds to leader/candidate RPCs.
- Candidate: requests votes after election timeout.
- Leader: handles client writes and replication.

Terms:
- Monotonic logical epochs.
- At most one leader per term (if protocol obeyed with majority voting).

Leader election:
1. Follower timeout expires without heartbeat.
2. Follower increments term, becomes candidate, votes for itself.
3. Sends `RequestVote(lastLogIndex, lastLogTerm)`.
4. Majority vote elects leader.
5. Split vote: candidates timeout again and retry (randomized timeout reduces repeated collisions).

Operational calibration:
- etcd-class control planes commonly use heartbeat intervals around `50-100 ms` and election timeouts around `150-300 ms`.
- Those numbers are environment-scoped heuristics, not copy-paste defaults: election timeout needs to sit comfortably above your p99 heartbeat RTT, fsync variance, and pause profile or false elections become routine.

Log replication:
1. Leader appends client command to local log.
2. Sends `AppendEntries(prevLogIndex, prevLogTerm, entries, leaderCommit)` to followers.
3. Followers reject if log does not match at `prevLog*`.
4. Leader backtracks and retries until follower log matches, then streams missing entries.
5. Entry becomes committed when replicated on majority and commit rule satisfied.
6. Committed entries applied to state machine in log order.

Log matching property:
- If two logs contain entry `(index, term)` equal, all preceding entries are identical.

Leader completeness:
- Committed entries must appear in future leaders.
- Voting rule ("up-to-date log" constraint) ensures candidates lacking committed suffix cannot win majority.

Critical commit rule:
- Do **not** mark older-term entry committed solely because it's on majority in a new term.
- Raft commits safely by requiring a current-term entry majority then inferring prefix commitment.
- Prevents cross-term subtle safety bug where leaders could incorrectly expose unstable history.

### Raft Failure Handling
Follower crash:
- Leader continues with remaining quorum.
- Recovered follower catches up via AppendEntries replay or snapshot install.

Leader crash:
- Followers timeout and elect new leader.
- Uncommitted old-leader entries can be overwritten by new leader's log reconciliation.
- Safe because those entries were never committed.

Network partition:
- Majority side can elect/retain leader and continue.
- Minority side cannot form quorum; writes stall.
- Old minority leader eventually steps down after observing higher term or failing leadership checks.

Split-brain read risk:
- Minority leader may still have local state.
- Linearizable reads require leadership validation round-trip (ReadIndex/quorum check) or valid lease assumptions.

### Raft Membership Changes
Why dangerous:
- Changing config naively can create disjoint majorities that each believe they are authoritative.

Joint consensus (original Raft):
- Transition config from `C_old` to joint `C_old,new`.
- Entry commitment requires overlapping majority conditions preserving quorum intersection.
- Final transition to `C_new` after joint state committed.

Single-server step changes:
- Add/remove one member at a time.
- Safe in many operator workflows because adjacent configs share majority overlap.
- Still requires disciplined sequencing and health checks.

### Raft Performance Characteristics
Latency:
- Write commit floor: one replication RTT to majority plus local/remote fsync costs.
- Linearizable read often adds leader validation step (ReadIndex round trip) unless lease optimization used.

Throughput bottlenecks:
- Single-leader serialization.
- Disk fsync on leader/followers.
- Network RTT to slowest quorum member.

Mitigations:
- Batching/pipelined AppendEntries.
- Faster storage path.
- Topology-aware placement to reduce quorum RTT.

Leader leases:
- Allow local reads without per-read quorum check during valid lease interval.
- Depend on bounded clock drift assumptions; misconfigured clocks can violate guarantees.

Log compaction and snapshots:
- Prevent unbounded log growth.
- Snapshot captures applied state at index/term.
- Lagging follower may receive snapshot if missing range predates retained logs.

### etcd Operational Mechanics
Architecture:
- etcd cluster is one Raft group over MVCC key-value state machine.

Watch API:
- Watches stream committed revision-ordered events.
- Client can watch from specific revision.

MVCC:
- Each write creates revision.
- Historical revisions retained until compaction.
- Compaction removes old history; watchers too far behind receive compaction error and must resync.

Leases:
- TTL-bound lease IDs attach to keys.
- Lease expiration deletes attached keys (service discovery and lock lifetimes).

Election/lock pattern:
- Client writes lock key with lease (often transactionally with "if absent" semantics).
- Winner holds key while renewing lease; others watch deletion events and retry.

Cluster health:
- `etcdctl endpoint health`.
- `etcdctl endpoint status` for term/index/leader insight.
- Quorum math: 3-node tolerates 1 failure, 5-node tolerates 2.
- Healthy in-region etcd writes often land in the low-single-digit millisecond to roughly `~10 ms` range; sustained writes above `~50 ms` or rising WAL fsync latency usually indicate disk or quorum-path trouble.
- A 5-member cluster buys one extra tolerated failure over 3 members, but it also increases the chance that one slow peer or AZ path lands inside your write-critical majority. Use 5 only when you actually need that extra failure tolerance.

### Paxos Context
Basic Paxos:
- Phase 1: Prepare/Promise.
- Phase 2: Accept/Accepted.
- Single-decree agreement for one value.

Multi-Paxos:
- Stable leader amortizes Phase 1, then proposes many values.
- Practical systems add membership changes, log compaction, and operational machinery beyond minimal algorithm text.

Why Raft adoption grew:
- Designed for understandability and complete operational specification.
- Explicit handling for elections, log replication, membership reconfiguration, snapshots.
- Fit operator workflows in etcd/Consul/CockroachDB ecosystems.

Paxos-family in production:
- Chubby: Paxos-based lock service.
- Spanner: Paxos per-shard replication groups.
- ZooKeeper: ZAB (not Paxos but leader-based atomic broadcast with similar goals).

### ZooKeeper / ZAB Brief
ZAB:
- Leader-based total-order broadcast.
- Ensures ordered state updates for coordination metadata.

ZooKeeper model:
- Hierarchical znodes.
- Ephemeral znodes tied to session lifecycle.
- One-shot watches for change notification.

Use cases:
- Configuration distribution.
- Leader election and membership markers.
- Service coordination; cloud-native control planes now often use etcd for Kubernetes alignment.

## Operational Relevance
1. Election timeout tuning controls failover speed vs false leader churn.
2. Read mode must be explicit (`linearizable` vs `serializable`/local) in client libraries.
3. Quorum placement across zones determines both fault tolerance and steady-state write latency.
4. Snapshot cadence and compaction policy affect recovery time for lagging nodes.
5. etcd lease TTL and keepalive cadence shape lock safety and failover responsiveness.
6. Membership changes are high-risk operations; one-step-at-a-time is safest for most production runbooks.
7. Monitoring term/index progression is as important as endpoint health checks.
8. Avoid even-sized production clusters for quorum services; 4 members do not tolerate more failures than 3, but they do add more coordination surface and more confusing operator expectations.

## Debugging / Failure Scenarios
1. 5-node etcd, 2 nodes partitioned:
   - Remaining 3 keep quorum; writes continue.
   - Linearizable reads continue on majority leader.
   - Minority cannot commit writes; local stale reads may still appear if client chooses non-linearizable path.
   - On heal, minority uncommitted entries are rolled back and reconciled to committed majority log.

2. Leader flapping every few seconds:
   - Likely timeout too low for RTT/GC profile, or packet loss spikes.
   - If you are operating near the common `50-100 ms` heartbeat / `150-300 ms` election window, repeated elections mean the environment is violating those assumptions rather than "normal Raft churn."
   - Symptom: term churn, elevated write latency, watch stalls.

3. Slow follower causes commit delay:
   - If follower is part of needed quorum path due to topology, leader commit latency rises.
   - Check per-follower append lag and fsync timings.

4. Watcher falls behind compaction:
   - Watch request from old revision fails with compaction error.
   - Client must resync via fresh range read and restart watch from current revision.

5. Membership change during instability:
   - Reconfiguration while cluster unhealthy can risk quorum loss.
   - Pause changes until stable leader and follower catch-up confirmed.

6. Stale linearizable-read expectation:
   - Client accidentally uses local/serializable mode.
   - Add explicit read consistency flags and audit call paths.

7. Snapshot install storms:
   - Frequent large snapshots to slow nodes indicate compaction too aggressive or chronic follower lag.

8. Even-sized cluster surprise:
   - Team expands from 3 members to 4 expecting more resilience.
   - In practice the cluster still only tolerates 1 failure while write coordination and operator confusion both increase.
   - Fix by using 3 or 5 members, not 4, unless there is an unusually specific reason.

## Observability
Consensus-critical telemetry:
1. Leadership:
   - Leader changes per minute.
   - Current term.
2. Log progress:
   - Commit index vs applied index gap.
   - Per-follower match index lag.
3. Replication latency:
   - AppendEntries RTT distribution by peer.
   - fsync latency on leader and followers.
4. Read path quality:
   - ReadIndex latency.
   - Linearizable vs local-read ratio.
5. etcd health:
   - Endpoint health/status output.
   - Backend DB size, compaction metrics, defragmentation pressure.
   - `etcd_disk_wal_fsync_duration_seconds` and proposal latency.
6. Leases/watches:
   - Lease keepalive failures.
   - Watch cancel/compaction error rates.

Operational practice:
- Alert on leader churn and sustained apply lag before outright outages.
- During incidents, correlate network RTT, disk latency, and term changes to localize root cause.

## References
- Ongaro, D.; Ousterhout, J. "In Search of an Understandable Consensus Algorithm (Raft)." USENIX ATC 2014. https://raft.github.io/raft.pdf
- Ongaro, D. "Consensus: Bridging Theory and Practice" (Raft dissertation / extended report context). https://github.com/ongardie/dissertation
- etcd documentation: https://etcd.io/docs/
- Hunt, P., et al. "ZooKeeper: Wait-free Coordination for Internet-scale Systems." USENIX ATC 2010. https://www.usenix.org/legacy/event/atc10/tech/full_papers/Hunt.pdf
- Lamport, L. "Paxos Made Simple." SIGACT News 2001. https://lamport.azurewebsites.net/pubs/paxos-simple.pdf
- Chandra, T., et al. "Paxos Made Live: An Engineering Perspective." PODC 2007. https://research.google/pubs/pub33002/
- Burrows, M. "The Chubby lock service for loosely-coupled distributed systems." OSDI 2006. https://research.google/pubs/pub27897/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Consensus on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Consensus is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Consensus is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
