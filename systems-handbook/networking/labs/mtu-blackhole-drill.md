---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - networking/foundations.md
---

# Incident Drill: MTU Black Hole

**Type**: Incident Drill
**Section**: networking/foundations.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

After a network change, only large HTTPS requests between two services time out. Health checks and small requests still work. The user-visible symptom is application latency, but the root cause is an MTU mismatch and broken PMTUD on one path.

## Setup

```bash
mkdir -p ~/labs/networking/mtu-blackhole
cd ~/labs/networking/mtu-blackhole
cat > evidence.txt <<'EOF'
small GET requests succeed
large POST requests time out
tcp retransmits elevated only for svc-a -> svc-b
ping works
tracepath from svc-a to svc-b stops discovering after 1500-byte hop
recent change: tunnel path introduced with lower effective MTU
ICMP frag-needed filtered on one firewall
EOF
```

## Exercises

### Exercise 1: Explain why health checks pass
Why does this incident survive ordinary “service is up” checks?

### Exercise 2: Name the mechanism
State the likely relationship among:
- larger payloads
- PMTUD
- filtered ICMP

### Exercise 3: Choose the first mitigation
Pick one:
- restart both services
- lower MSS or fix MTU/ICMP handling on the path
- increase app timeout
- scale out the destination service

## Validation
You should conclude this is a path-MTU black hole and the safest first mitigation is correcting MTU/MSS behavior or restoring ICMP fragmentation signaling.

## Discussion
This is the second explicit cross-stack drill: the symptom starts as an application timeout, but the root cause is a transport-path property below the service entirely.
