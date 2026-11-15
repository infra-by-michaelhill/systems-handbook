---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
  - ml-systems/training-at-scale.md
---

# Training Failure Modes

## Key Questions
1. How do you distinguish numerical divergence from infrastructure failure in the first ten minutes of an incident?
2. Why do distributed training jobs often fail by hanging instead of exiting?
3. Which failures should trigger restart from checkpoint, and which indicate the run itself is invalid?
4. How do data pipeline, checkpoint store, and collective fabric failures present differently?
5. Why can a single flaky node waste days of aggregate compute across repeated restarts?
6. What is the operational meaning of NaNs, XID errors, stragglers, and checkpoint corruption?
7. How do you decide whether to continue, rollback, or abandon a run after partial failure?
8. Which signals best predict expensive late-stage training failures?

## Mental Model
Training failures split into four classes: numerical, infrastructure, orchestration, and state-management failures. The hard part is that they can look similar at the surface: stalled steps, rising latency, or bad loss curves. The goal is to classify the failure quickly enough to avoid wasting more compute on a run that cannot recover cleanly.

Fleet anchor:

- at `1000+` GPU scale, hardware incidents are routine rather than exceptional
- at `4096` GPUs, mean time between job interruptions can fall below a few hours unless the platform aggressively quarantines bad nodes

## Control Flow / Architecture
Training control loop:

1. load data
2. execute forward and backward
3. synchronize gradients or parameters
4. update optimizer state
5. checkpoint periodically
6. repeat under scheduler and cluster supervision

Failure can enter at:
- runtime or kernel
- fabric and collective layer
- storage/checkpoint path
- scheduler or controller
- model numerics and optimizer

## Internal Mechanics
### Numerical failures
Signals:
- NaN or Inf loss
- exploding gradient norm
- repeated overflow or scale collapse
- loss spike with no recovery

High-signal threshold:

- gradient norm above `~10x` the rolling average is often an early-warning signal that divergence is developing before the loss fully explodes

These usually indicate:
- unstable hyperparameters
- precision or scaling issue
- bad batch or corrupted data
- model implementation bug

### Infrastructure failures
Signals:
- XID or GPU reset
- ECC or memory errors
- IB or Ethernet error counters
- node reboot or kernel panic
- device disappearing mid-step

First checks:

```bash
nvidia-smi -q
dmesg | grep -i xid
```

These usually warrant restart or node quarantine, not tuning.

### Collective and straggler failures
Signals:
- one rank consistently late
- NCCL timeout or communicator abort
- steps hanging at synchronization barrier

Likely branches:
- fabric degradation
- topology mismatch
- CPU or I/O jitter on one rank
- dead rank hidden by poor timeout settings

### State-management failures
Signals:
- checkpoint write stalls
- restore mismatch
- optimizer state corruption
- resumed run diverges immediately

These are especially expensive because they often appear late in a run after many hours of compute.

### Recovery strategy
- Restart from last good checkpoint:
  - hardware or transient infrastructure issue
- Retry on same checkpoint with mitigations:
  - scheduler or queue interruption
- Roll back code or config:
  - rollout-induced regression
- Abandon run and investigate:
  - irrecoverable numerical corruption or invalid data

## Operational Relevance
- Failure classification determines whether to save or stop spending compute.
- Checkpoint validation is as important as checkpoint existence.
- Repeated restarts on marginal nodes are hidden capacity loss and should be treated like an ongoing incident.
- AI platform teams need common language for “recoverable failure” versus “invalid run” or they waste time in loops that never converge.

## Debugging / Failure Scenarios
### Scenario: run hangs with no obvious error
- Check:
  - last completed step
  - per-rank barrier timing
  - communicator state or timeout
  - whether any rank exited or stalled in data loading

### Scenario: NaNs appear after thousands of stable steps
- More likely numerical overflow, bad data, or a late precision issue than an immediate hardware crash.
- Check:
  - recent gradient norm trend
  - activation statistics around the first bad layer
  - whether the same checkpoint reproduces the failure deterministically

### Scenario: resume from checkpoint produces worse-than-random loss
- Likely state mismatch:
  - wrong checkpoint
  - missing optimizer or RNG state
  - data-order mismatch

### Scenario: repeated node-local failures across different jobs
- Quarantine node and inspect hardware or topology, not just the application.

### Scenario: loss plateaus while validation stops improving
- Suspect silent data corruption, bad gradients from one rank, or data-quality drift rather than healthy convergence.
- Check:
  - validation metrics against training loss
  - ECC/XID history on suspect nodes
  - per-rank gradient norm or loss contribution outliers

## Observability
- step time distribution
- per-rank barrier skew
- gradient norm and loss anomaly rate
- checkpoint duration and failure count
- restart count by root-cause class
- XID, ECC, and fabric error counters
- node failure recurrence

High-signal evidence:
- last successful checkpoint and restore test result
- per-rank timeline around failure
- hardware and fabric counters on suspect nodes

## References
- [ml-systems/training-at-scale.md](training-at-scale.md)
- [hardware/hardware-observability.md](../hardware/hardware-observability.md)
- [networking/rdma-and-hpc-fabric.md](../networking/rdma-and-hpc-fabric.md)
- [compute-platforms/cluster-observability.md](../compute-platforms/cluster-observability.md)
- [debugging/gpu-training-degradation.md](../debugging/gpu-training-degradation.md)

## Labs
- Design prompt: define the recovery policy for one training platform you operate, including which failure classes auto-restart, which quarantine hardware, and which invalidate the run entirely.
