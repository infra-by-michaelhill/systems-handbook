---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - distributed-systems/replication.md
---

# Incident Drill: Replica Staleness Under Partial Failure

**Type**: Incident Drill
**Section**: distributed-systems/replication.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

Users report reading old state after a primary failover. Writes appear durable, and the service is up. You need to determine whether the system is serving a stale replica, replaying from an old leader, or violating fencing.

## Setup

```bash
mkdir -p ~/labs/distributed-systems/replica-staleness
cd ~/labs/distributed-systems/replica-staleness
cat > evidence.txt <<'EOF'
primary failed over at 12:04
read traffic shifted to replicas at 12:05
replica lag on one zone peaked at 47s
old leader briefly remained reachable from one app tier
some users saw old values for ~30s
write audit log shows no duplicate commits
EOF
```

## Exercises

### Exercise 1: Narrow the strongest branch
State whether the best first branch is:
- duplicate committed writes
- stale reads from lagging replica set
- total data loss

### Exercise 2: Explain the decisive evidence
Why do replica lag and absence of duplicate commits matter together?

### Exercise 3: Choose the first mitigation
Pick one:
- force all reads to the most up-to-date source until lag clears
- widen load balancing across all replicas
- increase retry count
- delete the old leader immediately without checking fencing state

## Validation
You should conclude this is primarily a stale-read exposure during failover, not evidence of duplicate committed writes.

## Discussion
This complements the Raft split-brain drill by focusing on the user-visible effect of lag and read routing after failover.
