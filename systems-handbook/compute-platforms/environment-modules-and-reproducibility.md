---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - compute-platforms/foundations.md
---

# Environment Modules and Reproducibility

## Key Questions
1. Why does the same job script behave differently on two clusters with the same scheduler?
2. What operational problem do environment modules solve that containers do not fully remove?
3. How do compiler, MPI, CUDA, and fabric library versions become hidden cluster state?
4. When should a platform prefer modules, containers, or both?
5. Why do reproducibility failures often appear first as performance regressions rather than crashes?
6. How do you version user environments without turning the cluster into a dependency graveyard?
7. What metadata must be captured to rerun a job weeks later with confidence?
8. How do you keep login-node shell state from leaking into production jobs?

## Mental Model
Reproducibility in cluster environments is mostly dependency control, not only source control. A job’s behavior depends on compilers, runtime libraries, MPI stack, CUDA or ROCm stack, drivers, environment variables, mount layout, and scheduler-provided metadata. Modules exist because shared clusters need a structured way to expose and switch those dependencies without rebuilding the whole system per workload.

## Control Flow / Architecture
Typical environment resolution path:

1. User logs into a cluster with a default shell environment.
2. Module system exposes named software stacks.
3. Job script loads a module set or activates a container.
4. Runtime library resolution happens through paths and environment variables.
5. Scheduler launches the job with some inherited and some sanitized environment.

Reproducibility boundary:
- source and config
- module collection or container image
- runtime environment variables
- input dataset and version
- node class and topology

## Internal Mechanics
### Module systems
Common patterns:
- Tcl Environment Modules
- Lmod

What they change:
- `PATH`
- `LD_LIBRARY_PATH`
- compiler and MPI wrappers
- include and library paths
- helper environment variables for CUDA, UCX, NCCL, MPI

### Why modules still matter with containers
Containers help package userland, but clusters still have host-coupled components:
- GPU driver
- kernel and cgroups behavior
- fabric libraries and device plugins
- site-local launch wrappers

Modules remain useful for:
- selecting the site-approved MPI or CUDA ABI boundary
- exposing host-level performance libraries
- keeping login and batch tools aligned

### Reproducibility metadata
Minimum useful capture:
- git revision or release artifact
- module list or image digest
- job script and launch command
- environment diff from a known clean baseline
- scheduler allocation details
- node type and accelerator type

### Drift and shadow state
Common reproducibility failures:
- user shell startup file exports unexpected variables
- default module changed cluster-wide
- library path order changed after patching
- job ran on a different CPU, GPU, or fabric generation than before

### Containers versus modules
- Modules:
  - lightweight
  - cluster-native
  - more vulnerable to shared-state drift
- Containers:
  - stronger userland reproducibility
  - require driver and device integration discipline
  - can still hide wrong assumptions about host topology or fabric

The operationally mature path is often: modules define the supported cluster interface, containers define the application stack.

## Operational Relevance
- Reproducibility is essential for incident triage, performance baselining, and scientific credibility.
- Cluster operators need to know whether a regression is code, environment, or hardware class.
- Explicit environment capture reduces "works on one partition only" incidents.
- Stable dependency presentation matters for AI infrastructure too, especially when model-serving or training fleets mix CUDA, NCCL, UCX, and container runtimes.

## Debugging / Failure Scenarios
### Scenario: same script, different result after maintenance window
- Compare:
  - default module set
  - driver/runtime versions
  - scheduler environment policy
  - node classes actually used

### Scenario: binary runs on login node but not compute nodes
- Usually dynamic library resolution drift.
- Inspect:
  - `module list`
  - `ldd`
  - inherited environment in batch shell

### Scenario: performance regressed but outputs are still correct
- Often ABI- or runtime-path drift:
  - wrong MPI transport
  - CUDA fallback path
  - missing fabric library

## Observability
- module usage by job
- image digest by job
- runtime environment fingerprint
- regression reports by node class and software stack
- drift alerts for default module collection changes

High-signal evidence:
- `module list`
- `env | sort`
- `ldd` on critical binaries
- scheduler-exported environment snapshot

## References
- [compute-platforms/slurm.md](slurm.md)
- [compute-platforms/mpi-runtime-and-job-launch.md](mpi-runtime-and-job-launch.md)
- [orchestration/container-runtimes.md](../orchestration/container-runtimes.md)
- [release-engineering/artifact-management.md](../release-engineering/artifact-management.md)
- Site module-system documentation

## Labs
- Design prompt: define the minimum environment manifest you would capture for every production batch or training run so you can rerun or debug it later without guessing.
