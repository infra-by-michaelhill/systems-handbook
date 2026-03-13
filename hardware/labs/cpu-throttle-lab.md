---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - hardware/power-and-thermal.md
---

# Lab: CPU Frequency Observation Under Load

**Type**: Hands-on Lab
**Section**: hardware/power-and-thermal.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Linux host with `stress-ng`; optional `turbostat`

## Objective

Apply CPU load and observe frequency behavior directly to build intuition for why “100% CPU” does not fully describe delivered compute.

## Setup

```bash
mkdir -p ~/labs/hardware/cpu-throttle
cd ~/labs/hardware/cpu-throttle
stress-ng --version
```

## Exercises

### Exercise 1: Baseline frequency

```bash
grep \"cpu MHz\" /proc/cpuinfo | head
```

### Exercise 2: Apply load

```bash
stress-ng --cpu 4 --timeout 20s
grep \"cpu MHz\" /proc/cpuinfo | head
```

If `turbostat` is available:

```bash
sudo turbostat --Summary --quiet --show Busy%,Bzy_MHz,TSC_MHz sleep 10
```

## Validation
- you should see that frequency is dynamic under load
- the observation should make clear why power and thermal behavior matter for performance reasoning

## Teardown

```bash
rm -rf ~/labs/hardware/cpu-throttle
```

## Discussion
This is not a thermal-stress lab. It is a visibility lab: frequency behavior is part of the performance surface, not hidden implementation detail.
