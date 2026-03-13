---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - distributed-systems/consistency-models.md
---

# Lab: Quorum Reads and Writes

**Type**: Hands-on Lab
**Section**: distributed-systems/consistency-models.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Python 3.10+

## Objective

Run a tiny Python model of a replicated key-value system and observe how different `R` and `W` quorum settings affect stale reads under replica lag.

## Setup

```bash
mkdir -p ~/labs/distributed-systems/quorum
cd ~/labs/distributed-systems/quorum
cat > quorum_demo.py <<'EOF'
replicas = [
    {"value": "v0", "version": 0},
    {"value": "v0", "version": 0},
    {"value": "v0", "version": 0},
]


def write(value: str, w: int, lag_replica: int | None = None) -> None:
    new_version = max(r["version"] for r in replicas) + 1
    acks = 0
    for idx, replica in enumerate(replicas):
        if idx == lag_replica:
            continue
        replica["value"] = value
        replica["version"] = new_version
        acks += 1
        if acks == w:
            break


def read(r: int):
    seen = sorted(replicas, key=lambda x: x["version"], reverse=True)[:r]
    return seen[0]


write("v1", w=2, lag_replica=2)
print("replicas:", replicas)
print("R=1:", read(1))
print("R=2:", read(2))
EOF
python3 quorum_demo.py
```

## Exercises

### Exercise 1: Observe stale versus fresh reads
Run the script as written.

Expected shape:
- one replica remains stale
- `R=1` can return stale state depending on which replica is hit
- `R=2` returns the highest observed version from the read set

### Exercise 2: Change quorum choices
Edit the script and try:
- `write("v2", w=1, lag_replica=1)`
- `read(1)`
- `read(2)`

Observe how weaker write quorum increases stale-read risk.

### Exercise 3: Explain overlap
Write down why `R + W > N` matters for seeing at least one up-to-date replica.

## Validation
- weaker `W` should increase divergence
- stronger `R` should reduce stale-read risk at higher cost
- the lab should make quorum overlap concrete rather than abstract

## Teardown

```bash
rm -rf ~/labs/distributed-systems/quorum
```

## Discussion
This is intentionally small. The goal is to make quorum overlap operationally intuitive before those tradeoffs show up as real stale-read incidents.
