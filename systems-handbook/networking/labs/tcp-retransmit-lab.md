---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - networking/tcp-internals.md
---

# Lab: TCP Retransmit Observation

**Type**: Hands-on Lab
**Section**: networking/tcp-internals.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Linux host with `ss` and `tc`

## Objective

Introduce packet loss on loopback or a test interface and observe TCP retransmits directly with `ss`.

## Setup

```bash
mkdir -p ~/labs/networking/tcp-retransmit
cd ~/labs/networking/tcp-retransmit
python3 -m http.server 18080 >/tmp/tcp-retransmit-server.log 2>&1 &
SERVER_PID=$!
```

## Exercises

### Exercise 1: Baseline

```bash
curl -s http://127.0.0.1:18080 >/dev/null
ss -tin '( dport = :18080 or sport = :18080 )'
```

### Exercise 2: Add packet loss

```bash
sudo tc qdisc add dev lo root netem loss 20%
for i in $(seq 1 5); do curl -s http://127.0.0.1:18080 >/dev/null || true; done
ss -tin '( dport = :18080 or sport = :18080 )'
```

Look for retransmit-related fields increasing.

### Exercise 3: Remove impairment

```bash
sudo tc qdisc del dev lo root
```

## Validation
- baseline should show clean TCP state
- impaired run should show retransmit evidence or failed requests under induced loss

## Teardown

```bash
kill "$SERVER_PID"
rm -rf ~/labs/networking/tcp-retransmit
```

## Discussion
This lab keeps the mechanism visible: retransmits are not abstract counters, they are the protocol’s direct response to missing delivery.
