---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - linux/foundations.md
---

# systemd and Service Lifecycle

## Key Questions
1. What does systemd actually control during service startup, runtime, and shutdown?
2. Why do services that look healthy under `systemctl status` still fail operationally?
3. How do unit dependencies, restart policy, and readiness signaling interact?
4. When should a service use `Type=simple`, `notify`, or another mode?
5. How do cgroups and slices make service resource behavior visible and enforceable?
6. Why do shutdown and restart races often show up only during incident response?
7. What makes one unit file easy to operate and another a source of constant surprises?
8. How do you confirm a service actually became ready, not merely started a process?

## Mental Model
systemd is a service lifecycle manager and cgroup owner. It decides when units start, what they depend on, how they signal readiness, how they restart, and how they are grouped for resource control. The main operational mistake is confusing process existence with service readiness. A PID can exist long before the service is useful, and systemd needs explicit signals or well-designed startup behavior to manage that correctly.

## Control Flow / Architecture
Lifecycle path:

1. systemd resolves unit dependencies
2. service process starts under a cgroup
3. readiness or completion semantics determine when the unit becomes active
4. restart policy handles failure or exit
5. shutdown path sends signals and enforces timeouts

Important concepts:
- unit ordering versus requirement
- readiness versus liveness
- cgroup ownership
- restart and backoff behavior

## Internal Mechanics
### Unit types
- `simple`:
  - process starts and is considered active immediately
- `notify`:
  - service signals readiness explicitly
- `oneshot`:
  - command runs to completion
- `forking`:
  - legacy daemonization pattern

For modern long-running services, `notify` is often the operationally safest because it separates startup from actual readiness.

### Dependency semantics
- `After=` controls ordering
- `Requires=` controls hard dependency
- `Wants=` expresses softer linkage

Confusing ordering with dependency creates boot and restart surprises.

### Restart behavior
Restart policies should account for:
- crash loops
- configuration failure
- dependency unavailability
- graceful exit that should or should not restart

Blind `Restart=always` can hide configuration problems or create churn during incidents.

### cgroups and resource control
systemd units live in cgroups, which means operators can:
- inspect resource usage by service
- apply memory and CPU limits
- separate critical services into slices

This makes service lifecycle and resource lifecycle part of one system, which is useful during incident triage.

## Operational Relevance
- Good systemd design improves boot reliability, shutdown cleanliness, and incident containment.
- Readiness signaling matters for service meshes, schedulers, and automation that depend on “service is up” meaning something real.
- Many hard-to-debug startup incidents are unit-design bugs rather than application bugs.
- systemd is also relevant in cluster nodes because core agents, networking, storage, and telemetry often depend on each other through unit semantics.

## Debugging / Failure Scenarios
### Scenario: unit is active, but service is not ready
- Usually wrong unit type or missing readiness signaling.

### Scenario: restart loop during dependency outage
- Check:
  - restart policy
  - timeout settings
  - dependency ordering and requirement semantics

### Scenario: shutdown takes too long and blocks maintenance
- Likely stop-timeout or signal-handling mismatch between systemd and the process.

## Observability
- unit state changes and restart count
- readiness latency
- cgroup CPU and memory usage by unit
- start and stop timeout events
- dependency failure propagation

High-signal evidence:
- journal lines around readiness and stop handling
- actual unit type and restart policy
- cgroup-level resource view for the service

## References
- [linux/foundations.md](foundations.md)
- [linux/namespaces-cgroups.md](namespaces-cgroups.md)
- [sre/production-readiness.md](../sre/production-readiness.md)
- [release-engineering/deployment-strategies.md](../release-engineering/deployment-strategies.md)
- systemd unit and service documentation

## Labs
- Design prompt: pick one important systemd unit you rely on and document its readiness signal, restart policy, dependency graph, and shutdown guarantees.
