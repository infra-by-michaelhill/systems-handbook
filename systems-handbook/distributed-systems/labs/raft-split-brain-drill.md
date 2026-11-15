---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - distributed-systems/consensus.md
---

# Incident Drill: Raft Split-Brain

**Type**: Incident Drill
**Section**: distributed-systems/consensus.md
**Time**: 45–60 min
**Environment**: 5-node etcd cluster on localhost (Docker or native binaries)

## Scenario

A 5-node etcd cluster spanning two racks loses the cross-rack link. The cluster partitions into a 3-node majority group (rack A) and a 2-node minority group (rack B). The current leader is on rack B. Within one election timeout, rack A elects a new leader. Rack B's old leader continues to believe it is the leader for a brief window before stepping down.

You are the on-call engineer. Your objectives:
1. Confirm which side has quorum and which does not
2. Verify majority writes succeed and minority writes are rejected
3. Heal the partition
4. Confirm uncommitted minority-side entries are safely discarded

**Production analog**: cross-zone or cross-datacenter network failures that split etcd clusters backing Kubernetes API servers, distributed locks, or service discovery. Understanding which writes are durable is critical for post-incident data integrity assessment.

## Prerequisites and Setup

### Software

```bash
# Option A: Docker Compose (recommended — easiest setup)
docker --version   # requires Docker
docker compose version

# Option B: etcd binaries directly
# Download from https://github.com/etcd-io/etcd/releases (v3.5.x)
etcd --version
etcdctl version
```

### Build the 5-node cluster

```bash
mkdir -p ~/labs/raft-drill && cd ~/labs/raft-drill

cat > docker-compose.yml << 'EOF'
version: "3.8"

x-etcd-common: &etcd-common
  image: quay.io/coreos/etcd:v3.5.9
  environment:
    ETCDCTL_API: "3"

services:
  etcd1:
    <<: *etcd-common
    hostname: etcd1
    container_name: etcd1
    networks:
      rack_a:
        ipv4_address: 172.20.0.11
      cross_rack:
        ipv4_address: 172.21.0.11
    command: >
      etcd --name etcd1
      --data-dir /etcd-data
      --listen-client-urls http://0.0.0.0:2379
      --advertise-client-urls http://172.20.0.11:2379
      --listen-peer-urls http://0.0.0.0:2380
      --initial-advertise-peer-urls http://172.20.0.11:2380
      --initial-cluster etcd1=http://172.20.0.11:2380,etcd2=http://172.20.0.12:2380,etcd3=http://172.20.0.13:2380,etcd4=http://172.21.0.14:2380,etcd5=http://172.21.0.15:2380
      --initial-cluster-state new
      --election-timeout 1000
      --heartbeat-interval 100

  etcd2:
    <<: *etcd-common
    hostname: etcd2
    container_name: etcd2
    networks:
      rack_a:
        ipv4_address: 172.20.0.12
      cross_rack:
        ipv4_address: 172.21.0.12
    command: >
      etcd --name etcd2
      --data-dir /etcd-data
      --listen-client-urls http://0.0.0.0:2379
      --advertise-client-urls http://172.20.0.12:2379
      --listen-peer-urls http://0.0.0.0:2380
      --initial-advertise-peer-urls http://172.20.0.12:2380
      --initial-cluster etcd1=http://172.20.0.11:2380,etcd2=http://172.20.0.12:2380,etcd3=http://172.20.0.13:2380,etcd4=http://172.21.0.14:2380,etcd5=http://172.21.0.15:2380
      --initial-cluster-state new
      --election-timeout 1000
      --heartbeat-interval 100

  etcd3:
    <<: *etcd-common
    hostname: etcd3
    container_name: etcd3
    networks:
      rack_a:
        ipv4_address: 172.20.0.13
      cross_rack:
        ipv4_address: 172.21.0.13
    command: >
      etcd --name etcd3
      --data-dir /etcd-data
      --listen-client-urls http://0.0.0.0:2379
      --advertise-client-urls http://172.20.0.13:2379
      --listen-peer-urls http://0.0.0.0:2380
      --initial-advertise-peer-urls http://172.20.0.13:2380
      --initial-cluster etcd1=http://172.20.0.11:2380,etcd2=http://172.20.0.12:2380,etcd3=http://172.20.0.13:2380,etcd4=http://172.21.0.14:2380,etcd5=http://172.21.0.15:2380
      --initial-cluster-state new
      --election-timeout 1000
      --heartbeat-interval 100

  etcd4:
    <<: *etcd-common
    hostname: etcd4
    container_name: etcd4
    networks:
      rack_b:
        ipv4_address: 172.22.0.14
      cross_rack:
        ipv4_address: 172.21.0.14
    command: >
      etcd --name etcd4
      --data-dir /etcd-data
      --listen-client-urls http://0.0.0.0:2379
      --advertise-client-urls http://172.22.0.14:2379
      --listen-peer-urls http://0.0.0.0:2380
      --initial-advertise-peer-urls http://172.21.0.14:2380
      --initial-cluster etcd1=http://172.20.0.11:2380,etcd2=http://172.20.0.12:2380,etcd3=http://172.20.0.13:2380,etcd4=http://172.21.0.14:2380,etcd5=http://172.21.0.15:2380
      --initial-cluster-state new
      --election-timeout 1000
      --heartbeat-interval 100

  etcd5:
    <<: *etcd-common
    hostname: etcd5
    container_name: etcd5
    networks:
      rack_b:
        ipv4_address: 172.22.0.15
      cross_rack:
        ipv4_address: 172.21.0.15
    command: >
      etcd --name etcd5
      --data-dir /etcd-data
      --listen-client-urls http://0.0.0.0:2379
      --advertise-client-urls http://172.22.0.15:2379
      --listen-peer-urls http://0.0.0.0:2380
      --initial-advertise-peer-urls http://172.21.0.15:2380
      --initial-cluster etcd1=http://172.20.0.11:2380,etcd2=http://172.20.0.12:2380,etcd3=http://172.20.0.13:2380,etcd4=http://172.21.0.14:2380,etcd5=http://172.21.0.15:2380
      --initial-cluster-state new
      --election-timeout 1000
      --heartbeat-interval 100

networks:
  rack_a:
    driver: bridge
    ipam:
      config:
        - subnet: 172.20.0.0/24
  rack_b:
    driver: bridge
    ipam:
      config:
        - subnet: 172.22.0.0/24
  cross_rack:
    driver: bridge
    ipam:
      config:
        - subnet: 172.21.0.0/24
EOF

docker compose up -d
sleep 5
```

Verify all 5 members are healthy:

```bash
docker exec etcd1 etcdctl \
  --endpoints=http://172.20.0.11:2379,http://172.20.0.12:2379,http://172.20.0.13:2379,http://172.21.0.14:2380,http://172.21.0.15:2380 \
  member list -w table
```

Expected:
```
+------------------+---------+-------+---------------------------+---------------------------+------------+
|        ID        | STATUS  | NAME  |        PEER ADDRS         |       CLIENT ADDRS        | IS LEARNER |
+------------------+---------+-------+---------------------------+---------------------------+------------+
| 1a2b3c4d5e6f7a8b | started | etcd1 | http://172.20.0.11:2380   | http://172.20.0.11:2379   |      false |
| 2b3c4d5e6f7a8b9c | started | etcd2 | http://172.20.0.12:2380   | http://172.20.0.12:2379   |      false |
| 3c4d5e6f7a8b9c0d | started | etcd3 | http://172.20.0.13:2380   | http://172.20.0.13:2379   |      false |
| 4d5e6f7a8b9c0d1e | started | etcd4 | http://172.21.0.14:2380   | http://172.22.0.14:2379   |      false |
| 5e6f7a8b9c0d1e2f | started | etcd5 | http://172.21.0.15:2380   | http://172.22.0.15:2379   |      false |
+------------------+---------+-------+---------------------------+---------------------------+------------+
```

Write baseline data before the partition:

```bash
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  put /before-partition "this was written before the split"

docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  put /counter "0"

echo "Baseline writes complete"
```

## Fault Injection

Inject the network partition by disconnecting the `cross_rack` network from etcd4 and etcd5. This isolates them from etcd1, etcd2, and etcd3.

```bash
# Disconnect etcd4 and etcd5 from the cross-rack network
# They can still talk to each other via rack_b, but not to rack_a
docker network disconnect raft-drill_cross_rack etcd4
docker network disconnect raft-drill_cross_rack etcd5

echo "Partition injected: etcd1/2/3 (rack A) isolated from etcd4/5 (rack B)"
echo "Waiting for election timeout (~2 seconds)..."
sleep 4
```

The cluster is now split:
- **Majority partition** (rack A): etcd1, etcd2, etcd3 — can form quorum (3 of 5)
- **Minority partition** (rack B): etcd4, etcd5 — cannot form quorum (2 of 5)

## Symptoms

### What rack A observes

```bash
# Check rack A endpoint health
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 endpoint health
```

Expected:
```
http://172.20.0.11:2379 is healthy: successfully committed proposal: took = 1.2ms
```

```bash
# Check who the leader is on rack A
docker exec etcd1 etcdctl \
  --endpoints=http://172.20.0.11:2379,http://172.20.0.12:2379,http://172.20.0.13:2379 \
  endpoint status -w table
```

Expected:
```
+---------------------------+------------------+---------+---------+-----------+------------+
|         ENDPOINT          |        ID        | VERSION | DB SIZE | IS LEADER | IS LEARNER |
+---------------------------+------------------+---------+---------+-----------+------------+
| http://172.20.0.11:2379   | 1a2b3c4d5e6f7a8b |  3.5.9  |   25 kB |     true  |      false |
| http://172.20.0.12:2379   | 2b3c4d5e6f7a8b9c |  3.5.9  |   25 kB |    false  |      false |
| http://172.20.0.13:2379   | 3c4d5e6f7a8b9c0d |  3.5.9  |   25 kB |    false  |      false |
+---------------------------+------------------+---------+---------+-----------+------------+
```

etcd1 (or whichever rack-A node won the election) is the new leader. The majority side is healthy.

### What rack B observes

```bash
# Check rack B endpoint — it will not have a leader
docker exec etcd4 etcdctl \
  --endpoints=http://172.22.0.14:2379,http://172.22.0.15:2379 \
  endpoint status -w table 2>&1
```

Expected:
```
+---------------------------+------------------+---------+---------+-----------+------------+
|         ENDPOINT          |        ID        | VERSION | DB SIZE | IS LEADER | IS LEARNER |
+---------------------------+------------------+---------+---------+-----------+------------+
| http://172.22.0.14:2379   | 4d5e6f7a8b9c0d1e |  3.5.9  |   25 kB |    false  |      false |
| http://172.22.0.15:2379   | 5e6f7a8b9c0d1e2f |  3.5.9  |   25 kB |    false  |      false |
+---------------------------+------------------+---------+---------+-----------+------------+
```

Neither rack-B node is the leader. They are both followers with no leader to contact. etcd4 and etcd5 will repeatedly time out trying to elect a leader (they need 3 votes; they can only get 2).

## Investigation

### Step 1: Verify majority writes succeed

```bash
# Write to rack A (majority) — should succeed
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  put /majority-write-1 "written after partition to majority"
echo "Exit code: $?"

docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  put /majority-write-2 "second majority write"
echo "Exit code: $?"
```

Expected: both exit code 0, writes committed immediately.

```bash
# Read back from rack A — confirms quorum is intact
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  get /majority-write-1
```

Expected:
```
/majority-write-1
written after partition to majority
```

### Step 2: Verify minority writes are rejected

```bash
# Attempt to write to rack B (minority) — should fail or hang
docker exec etcd4 etcdctl \
  --endpoints=http://172.22.0.14:2379 \
  --dial-timeout=3s \
  --command-timeout=3s \
  put /minority-write "this should fail"
echo "Exit code: $?"
```

Expected:
```
{"level":"warn","ts":"...","caller":"clientv3/retry_interceptor.go:62","msg":"retrying of unary invoker failed","target":"endpoint://...","attempt":0,"error":"rpc error: code = DeadlineExceeded desc = context deadline exceeded"}
Error: context deadline exceeded
Exit code: 1
```

The minority side cannot commit writes because it cannot achieve quorum. The `put` times out after 3 seconds.

**This is the safety guarantee**: Raft never allows the minority partition to commit entries that could diverge from the majority. Linearizability is preserved.

### Step 3: Attempt a read from the minority side

```bash
# Linearizable read (default) from rack B — also fails (needs quorum)
docker exec etcd4 etcdctl \
  --endpoints=http://172.22.0.14:2379 \
  --dial-timeout=3s \
  --command-timeout=3s \
  get /before-partition
echo "Linearizable read exit: $?"

# Serializable read (stale ok) from rack B — succeeds
docker exec etcd4 etcdctl \
  --endpoints=http://172.22.0.14:2379 \
  --command-timeout=3s \
  get /before-partition --consistency=s
echo "Serializable read exit: $?"
```

Expected:
- Linearizable read: `context deadline exceeded` (needs quorum to confirm no newer write)
- Serializable read: returns `/before-partition: this was written before the split` (reads local state, may be stale)

**Key insight**: etcd's default read mode is linearizable — it requires quorum even for reads. Serializable reads are stale but available during a partition. Applications that can tolerate stale reads survive minority partitions; applications requiring linearizability do not.

### Step 4: Inspect Raft term numbers

```bash
# Rack A: new election means higher term
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 endpoint status -w json \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('Raft term:', d[0]['Status']['header']['raft_term'])"

# Rack B: stuck at old term, no new leader elected
docker exec etcd4 etcdctl --endpoints=http://172.22.0.14:2379 endpoint status -w json \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('Raft term:', d[0]['Status']['header']['raft_term'])"
```

Expected:
```
Raft term: 4    ← rack A completed a new election (term incremented)
Raft term: 2    ← rack B stuck at pre-partition term (or slightly higher from failed elections)
```

Rack B will have attempted elections (incrementing its term with each candidate timeout), but failed to win. Its term may be slightly higher than before the partition but lower than rack A's post-election term.

### Step 5: Check etcd logs for partition evidence

```bash
# Rack A logs: should show leader election
docker logs etcd1 2>&1 | grep -E "became leader|lost leader|election" | tail -5

# Rack B logs: should show repeated election timeouts
docker logs etcd4 2>&1 | grep -E "timed out|election|leader" | tail -10
```

Expected rack B logs:
```
{"level":"warn","ts":"...","caller":"rafthttp/peer.go:...","msg":"dropped internal Raft message since..."}
{"level":"warn","ts":"...","caller":"etcdserver/server.go:...","msg":"failed to send out heartbeat on time"}
{"level":"warn","ts":"...","caller":"raft/raft.go:...","msg":"...is starting a new election at term 3"}
{"level":"warn","ts":"...","caller":"raft/raft.go:...","msg":"...election timeout, sending MsgVote"}
{"level":"warn","ts":"...","caller":"raft/raft.go:...","msg":"...election timeout"}
```

etcd4 and etcd5 are trying to elect a leader, incrementing the term each timeout, but never getting 3 votes.

## Resolution

### Heal the partition

```bash
# Reconnect etcd4 and etcd5 to the cross-rack network
docker network connect raft-drill_cross_rack etcd4 --ip 172.21.0.14
docker network connect raft-drill_cross_rack etcd5 --ip 172.21.0.15

echo "Partition healed. Waiting for cluster to converge..."
sleep 3
```

### Verify cluster convergence

```bash
# All 5 members should now agree on one leader
docker exec etcd1 etcdctl \
  --endpoints=http://172.20.0.11:2379,http://172.20.0.12:2379,http://172.20.0.13:2379,http://172.22.0.14:2379,http://172.22.0.15:2379 \
  endpoint status -w table
```

Expected: exactly one `IS LEADER = true` across all 5 endpoints.

### Verify minority-side entries are discarded

```bash
# The minority write attempt failed (exit code 1), so nothing was committed.
# But verify explicitly: the key should not exist
docker exec etcd1 etcdctl --endpoints=http://172.20.0.11:2379 \
  get /minority-write
```

Expected: empty response — the key does not exist. The minority write never achieved quorum and was never committed.

### Verify majority writes survived

```bash
docker exec etcd4 etcdctl --endpoints=http://172.22.0.14:2379 \
  get /majority-write-1
```

Expected:
```
/majority-write-1
written after partition to majority
```

After healing, etcd4 and etcd5 receive the majority's log entries via the AppendEntries RPC and apply them. Their local state is now identical to the rest of the cluster. Any log entries they had that were not committed (from failed election attempts) are truncated and replaced with the majority's log.

### Verify term alignment

```bash
docker exec etcd1 etcdctl \
  --endpoints=http://172.20.0.11:2379,http://172.20.0.12:2379,http://172.20.0.13:2379,http://172.22.0.14:2379,http://172.22.0.15:2379 \
  endpoint status -w json | python3 -c "
import json, sys
data = json.load(sys.stdin)
for d in data:
    ep = d['Endpoint']
    term = d['Status']['header']['raft_term']
    leader = d['Status']['leader']
    print(f'{ep:30s}  term={term}  leader={leader}')
"
```

Expected: all 5 nodes report the same `leader` ID and same `raft_term`.

## Teardown

```bash
docker compose down -v
cd ~
rm -rf ~/labs/raft-drill
```

## Post-Drill Review

**What monitoring would have caught this earlier?**

1. **etcd cluster health metric**: `etcd_server_has_leader` (Prometheus gauge, 0 = no leader). Alert when any member reports 0 for > 2× the election timeout. This fires within seconds of the minority side losing its leader.

2. **Raft term divergence**: if `etcd_server_current_term` differs across members by more than 1–2, a partition may be in progress or just resolved. Alert on term divergence > 3.

3. **Write latency spike**: majority-side clients see no latency increase, but minority-side clients see all writes time out. If you track write latency per endpoint, minority-side timeouts create a visible spike. Alert on p99 write latency > 2× election timeout.

4. **Network topology monitoring**: if cross-rack links have a dedicated monitor (ping, LLDP, or switch port state), a link failure alert should precede the etcd alert. Network alerts should page on-call before the distributed system alert fires.

**What monitoring gap does this expose?**

The most dangerous gap: **client-side awareness of partition-side affinity**. If a load balancer routes write requests to etcd4 or etcd5 (minority) after the partition, those clients see timeouts without knowing why. A well-instrumented client tracks which etcd endpoint each write goes to and whether it succeeded. Without this, diagnosing the incident requires correlating client errors with etcd member status — a slow process under pressure.

**What runbook entry would you write?**

```
Symptom: etcd write timeouts on subset of nodes; cluster health shows 2 members without leader

1. Run: etcdctl endpoint status -w table (all endpoints)
   → Identify how many members show IS LEADER=false with no reachable leader
   → If minority count < majority count: network partition suspected

2. Identify partition boundary:
   → ping between all member IPs from each node
   → Members that cannot ping the majority are isolated

3. Verify majority is writable:
   → etcdctl put /test-write "$(date)" on majority endpoint
   → If successful: cluster is functioning; only minority clients are affected

4. Remediate: restore network connectivity between partitioned nodes
   → After reconnect: wait 2× election timeout for convergence
   → Verify all members agree on leader: etcdctl endpoint status

5. Audit client errors during partition window:
   → Any writes that returned timeout from minority endpoints did NOT commit
   → Applications must retry these writes after healing
```

**Why is the minority side safe to ignore?**

The temptation in a partition is to treat both sides as functional and merge writes after healing. Raft explicitly prevents this: the minority side will not commit any writes (no quorum). When the partition heals, the minority-side log is truncated to match the majority's committed log. There is no "merge" — there is only one authoritative log. This is the safety guarantee that makes Raft useful for coordination: you never have two diverged committed histories to reconcile.
