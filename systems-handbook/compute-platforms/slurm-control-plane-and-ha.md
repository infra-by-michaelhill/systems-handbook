---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/slurm.md
---

# Slurm Control Plane and High Availability

## Key Questions
1. What actually breaks when `slurmctld` fails, and what keeps running?
2. Why is `StateSaveLocation` one of the highest-risk HA details?
3. How do `slurmctld`, `slurmdbd`, Munge, and shared state interact during failover?
4. What failure signatures point to controller overload versus database overload?
5. Why can controller recovery preserve running jobs but still lose recent scheduling decisions?
6. What should operators verify before promoting or relocating a backup controller?
7. How do configless clients and login nodes change the blast radius of controller incidents?
8. Which control-plane signals should page humans before users notice queue paralysis?

## Mental Model
Slurm control-plane HA is mostly about protecting three things:

- controller reachability
- controller state
- trust and configuration consistency

`slurmctld` is the scheduling brain. `slurmd` on the nodes keeps running work alive. `slurmdbd` persists accounting and association data, but its outage is usually less immediately destructive than controller loss. HA is therefore not "keep everything perfect." It is "keep the controller authoritative enough that running jobs survive and new decisions can resume quickly."

## Control Flow / Architecture
### Main control-plane path
1. Client command reaches `slurmctld`.
2. `slurmctld` authenticates the request and reads current cluster state.
3. Scheduler plugins compute placement and priority decisions.
4. State is saved to `StateSaveLocation` and propagated to node daemons.
5. `slurmd` and `slurmstepd` execute work on nodes.
6. Accounting data is sent to `slurmdbd` and the backing database.

### HA path
1. Primary `slurmctld` becomes unavailable.
2. Backup controller detects loss and assumes control.
3. Backup reads shared controller state and resumes scheduling.
4. Recovered primary returns, state is reconciled, and roles can switch back.

## Internal Mechanics
### `slurmctld` versus `slurmdbd`
- `slurmctld` is on the hot path for submissions, scheduling, and most state changes.
- `slurmdbd` is on the hot path for accounting persistence, associations, and fairshare freshness, but running jobs do not instantly die if it is absent.

This distinction matters during incidents. A controller outage blocks new allocations. A database outage usually degrades visibility, limits freshness, and some policy behavior first.

### State preservation and `StateSaveLocation`
Slurm controller HA is only as good as state durability and controller access to that state. The primary and backup need consistent access to saved state, and the saved state has to be fresh enough to reconstruct recent job and node changes.

Operational implications:

- slow or unreliable shared storage stretches failover time
- stale or missing state can cause destructive reconciliation
- two controllers believing they are primary is a severe split-brain risk

### Backup controller behavior
SchedMD’s current guidance is to configure multiple `SlurmctldHost` entries, with backup controllers on different nodes and shared access to controller state. The backup should take over with only a brief period of non-responsiveness if state and configuration are correct.

The dangerous case is not simple failover. It is backup takeover with bad or absent state. Then the cluster can come back "alive" but reconcile jobs incorrectly.

### Config and trust dependencies
Control-plane continuity depends on more than one daemon:

- shared `slurm.conf` truth
- Munge key consistency
- DNS or configless discovery behavior
- firewall and port reachability
- matching plugin and version expectations

Many failovers fail for surrounding reasons, not for controller election itself.

### Control-plane overload
Large clusters can push `slurmctld` into a latency problem before it becomes a hard availability problem. Common causes:

- extremely high submission rates
- chatty clients or dashboards
- expensive scheduling passes
- lock contention from repeated queries
- slow state saves

Users experience this as "Slurm is up but everything is slow."

## Operational Relevance
- Controller HA quality directly determines queue continuity during maintenance and outages.
- Shared state storage deserves the same rigor as any other critical control-plane dependency.
- Backup controllers are only useful if failover is rehearsed and clients can actually reach the surviving control plane.
- For AI and HPC fleets, a partial controller outage can waste large windows of expensive GPU time without killing a single running job.

## Debugging / Failure Scenarios
### Scenario: running jobs survive but no new jobs start
Check:

- which `slurmctld` is active
- whether the backup actually assumed control
- client reachability to the active controller
- scheduler loop health and controller logs

### Scenario: failover happened but queue state looks wrong
Check:

- `StateSaveLocation` freshness and shared access
- whether both controllers saw the same configuration
- whether the recovered backup had stale local assumptions

### Scenario: submissions are slow, not failed
Check:

- controller RPC latency
- scheduler cycle duration
- lock contention from external tools
- state-save latency
- `slurmdbd` responsiveness

### Scenario: nodes start re-registering and jobs begin getting killed after takeover
Suspect bad or incomplete controller state on the backup before blaming the nodes.

## Observability
- active controller identity and failover events
- scheduler loop latency and queue-depth growth
- controller RPC latency
- state-save latency and errors
- node heartbeat freshness
- `slurmdbd` backlog or write failure rate
- query rate from dashboards, exporters, and API clients

## References
- Slurm overview: https://slurm.schedmd.com/overview.html
- Slurm quick start administrator guide and HA notes: https://slurm.schedmd.com/quickstart_admin.html
- `slurmctld` daemon documentation: https://slurm.schedmd.com/slurmctld.html
- `slurmdbd` daemon documentation: https://slurm.schedmd.com/slurmdbd.html
- `slurm.conf` reference: https://slurm.schedmd.com/slurm.conf.html

## Labs
- [slurm-pending-job-lab.md](./labs/slurm-pending-job-lab.md)
- [slurm-controller-failover-drill.md](./labs/slurm-controller-failover-drill.md)
