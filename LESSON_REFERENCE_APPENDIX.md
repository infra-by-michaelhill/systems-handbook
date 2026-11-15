# Lesson Upgrade Reference Appendix

**Purpose:** Preserve the high-value audit findings from the old lesson-only rewrite plan, but use them correctly inside the new handbook-first model.

This appendix is **not** a second source of truth. Every number, threshold, command, failure signature, and decision rule below is a **candidate canonical addition**. If it survives review, it belongs in the handbook page first. Only after that should it appear in lessons, audio, practice, or tutor grounding.

Use this appendix together with [LESSONS.md](/Users/michaelhill/src/systems-handbook/LESSONS.md).

---

## Usage Rules

1. Treat every entry below as candidate input, not already-approved truth.
2. Promote accepted hard facts into the corresponding handbook page before rewriting the lesson.
3. Rewrite environment-specific claims as scoped heuristics or ranges when needed.
4. Drop any item that adds trivia without improving design, debugging, or operations.
5. Keep index, reading-guide, and meta pages compact even if the old plan tried to deepen them.

Each topic section below refers to the same slug in both:

- `systems-handbook/<topic>/<slug>.md`
- `systems-gym/data/lessons/<topic>/<slug>.json`

Unless noted otherwise, the default class is `deep operational`.

---

## Scope And Effort

- Total paired pages and lessons: `191`
- Wave 1 paired pages and lessons: `84`
- Wave 2 paired pages and lessons: `48`
- Wave 3 paired pages and lessons: `59`

Recommended batch size:

- Wave 1: `4-6` pages per batch
- Wave 2: `4-6` pages per batch
- Wave 3: `5-8` pages per batch, except `foundational-texts`

The goal is not to process the most files fastest. The goal is to establish a repeatable handbook-first quality pattern that can survive manual review and tutor alignment checks.

---

## Wave 1

### `ml-systems`

Default treatment: mostly `deep operational`.

Recommended batch order:

1. inference stack
2. training stack
3. data, fleet, and foundations

`Compact conceptual`: none by default.

#### Batch 1: Inference Stack

- `inference-serving`: Treat KV cache residency as the primary capacity constraint, not raw FLOPS; preserve the 70B-on-8xH100 framing from the old audit as candidate canonical grounding; likely additions include ~140 GB FP16 weights, ~320 GB remaining HBM budget for KV, resident-token capacity planning, and cache-utilization heuristics around `70-85%` with eviction risk above that. Diagnostics: cache block utilization, request queue size, TTFT histogram. Failure: stable TTFT with rising generation p99 suggests eviction cascades.
- `inference-control-plane`: Focus on load, readiness, draining, and rollout safety; candidate numbers include `30-120s` model load time, `5-10s` health-check cadence, `30-60s` drain timeout, and `10%` canary for `5m`. Diagnostics: `model_load_duration_seconds`, ready vs desired replicas, canary error rate. Failure: rollout-induced cascading unavailability and liveness passing while readiness is functionally broken.
- `continuous-batching-and-kv-cache`: Preserve the existing strong mental model and only anchor it; candidate details include paged-attention block size around `16` tokens, H100 80 GB cache capacity heuristics for large models, and prefix-cache hit-rate guidance around `60%+` before memory overhead pays off. Diagnostics: `vllm:gpu_cache_usage_perc`, `vllm:num_requests_waiting`.
- `inference-autoscaling-and-admission-control`: Add the scale-latency and cache-pressure decision boundary; candidate heuristics include `30-120s` scale-up latency, cache pressure target `70-85%`, rejection rates above ~`5%` as a warning sign, and warm vs cold-start penalties of `10-100x`. Diagnostics: cache utilization and queue depth together. Failure: `~2m` oscillation from thresholds that are too close.
- `inference-latency-and-tail-control`: Candidate additions include prefill cost growing with context length, decode cost around `1-2 ms/token` on H100-class hardware for some serving stacks, and p99/p50 or p99/p50-like divergence thresholds around `3x` as a head-of-line warning. Diagnostics: TTFT histogram, per-token latency histogram, prefill vs decode breakdown. Failure: bimodal TTFT and stable TTFT with falling generation throughput.

#### Batch 2: Training Stack

- `training-at-scale`: Anchor the communication budget; candidate canonical additions include `1024`-GPU training as a common large-job scale, `1 GB` gradient sync examples, `~2 ms` intra-node vs `~20 ms` inter-node sync orders of magnitude, and global batch sizes in the low millions of tokens for large pretraining jobs. Diagnostics: per-rank step-time histogram, `NCCL_DEBUG=INFO`. Failure: step time doubling with no code change and restart-induced loss spikes.
- `training-performance-engineering`: Preserve the strong existing structure and add calibration; candidate heuristics include `40-60%` MFU as strong large-LLM training, a healthy step-time decomposition such as `65/20/10/5`, and one `10%` slower rank wasting the rest of the fleet. Diagnostics: PyTorch Profiler, Nsight Systems, `torch.cuda.Event`.
- `model-parallelism`: This is a prime handbook-first upgrade target; candidate additions include `NVLink 4 ~900 GB/s` vs `PCIe Gen5 x16 ~64 GB/s`, PP bubble fraction guidance like `1/num_microbatches`, and optimizer-state sharding examples such as `~280 GB` optimizer state reduced to `~35 GB/GPU` with FSDP-8. Diagnostics: profiler time in AllReduce, Nsight idle gaps. Decision: TP inside the NVLink domain, PP across nodes only when needed, FSDP/DP as outer dimension.
- `training-failure-modes`: Candidate canonical additions include cluster-scale hardware failure rates around `2-5%` of nodes per week in very large fleets, MTBI collapsing at `4096` GPUs, and gradient-norm spikes `>10x` rolling average as an early divergence signal. Diagnostics: per-rank gradient norms, `nvidia-smi -q`, `dmesg | grep -i xid`. Failure: NaNs after long stable runs and silent corruption patterns that only show in validation.
- `checkpointing-at-scale`: Preserve the current lesson’s shape and add scale anchors; candidate additions include `~140 GB` full checkpoints for a 70B FP16 model, `2-5 GB/s` object-store writes per node, `30m` intervals with `~60s` checkpoint cost as an explicit tradeoff example, and async checkpoint pause costs in the `5-10s` range. Diagnostics: distributed checkpoint throughput and pause breakdown. Decision: distributed checkpoint APIs vs naive monolithic `torch.save`.

#### Batch 3: Data, Fleet, And Foundations

- `data-pipelines`: Candidate additions include `1T` tokens at `2 bytes/token` -> `~2 TB`, streaming CPU overhead in the `5-15%` range, and worker-count heuristics like `4-8` DataLoader workers per GPU depending on preprocessing cost. Diagnostics: DataLoader `next()` time vs CUDA time. Failure: periodic GPU-utilization dips and throughput regressions after pipeline changes.
- `data-loading-and-input-pipeline-bottlenecks`: Candidate additions include `PCIe Gen4 x16 ~32 GB/s`, NVMe sequential throughput `~3-7 GB/s`, network storage read-latency orders of magnitude (`50-200 us` local NVMe vs `1-5 ms` remote), and multi-GPU feed-rate calculations. Diagnostics: GPU idle time vs DataLoader CPU saturation. Decision: local NVMe vs shared filesystem vs object-storage streaming.
- `fleet-management-and-capacity`: Candidate additions include target utilization bands like `80-90%`, spot/preemption savings around `60-70%`, and GPU procurement lead times of `3-9 months`. Diagnostics: pool-level utilization and quarantine reasons. Failure: `>95%` utilization with rising queue time and quarantine growth outpacing repair.
- `model-loading-warmup-and-rollouts`: Candidate additions include `~140 GB` weight loads, storage-bandwidth examples that turn into `~45s` or `~140s` total load time, warmup windows around `10-30s`, and `2x` capacity cost during blue-green. Diagnostics: deployment latency after route cutover and replica load metrics. Failure: p99 spikes for the first minute after deploy and cascades during simultaneous loads.
- `foundations`: Use this page to establish the permanent top-level anchors: H100-class compute vs memory bandwidth, NVLink vs InfiniBand/PCIe as the parallelism boundary, MFU reality vs peak FLOPS, and model-growth vs hardware-refresh cadence.

### `hardware`

Default treatment: mostly `deep operational`.

Recommended batch order:

1. accelerators and interconnects
2. CPU, storage, and platform
3. foundation and compact pages

`Compact conceptual`: `index`.

#### Batch 1: Accelerators And Interconnects

- `gpu-architecture`: Candidate anchors include H100 SXM `132` SMs, `989 TFLOPS` FP16 peak, `3.35 TB/s` HBM3 bandwidth, L2 cache around `50 MB`, shared memory around `228 KB/SM`, and occupancy below `~50%` as a first hint of register or shared-memory pressure. Diagnostics: `nvidia-smi -q -d PERFORMANCE`, `ncu`. Failure: high reported utilization with poor throughput and clock throttling.
- `cuda-execution-and-memory-model`: Candidate additions include `5-10 us` kernel-launch overhead, `~25 GB/s` practical host-to-device PCIe Gen4 transfers, and the warning that a single `cudaStreamSynchronize` can serialize a long async pipeline. Diagnostics: `nsys profile` timeline analysis for gaps, copies, and sync bars.
- `memory-architecture`: Candidate additions include DDR5 per-channel and socket bandwidth examples, cache-line size `64 B`, cache and DRAM latency ladders from `~1 ns` to `~100 ns`, and cross-NUMA penalties beyond local DRAM. Diagnostics: `perf stat` cache events, `numastat -p`. Failure: LLC miss rates over workload-specific thresholds and remote allocations.
- `numa-and-topology`: Candidate additions include local vs remote DRAM access (`~80 ns` vs `~140-200 ns`), intra-socket remote effects on EPYC-class systems, and GPU-to-NIC affinity penalties. Diagnostics: `numactl --hardware`, `lstopo`, `nvidia-smi topo -m`. Failure: `>30%` remote allocations or unexplained `~15%` training slowdowns from bad affinity.
- `pcie-and-interconnects`: Candidate anchors include PCIe Gen4/Gen5 x16 (`32` vs `64 GB/s`), NVLink 4 (`~900 GB/s` bidirectional), PCIe-switch latency per hop, and AER correctable-error rates as an early degradation signal. Diagnostics: `lspci -vv`, `nvidia-smi nvlink -s`, CUDA bandwidth tests. Failure: x8 downtraining and unexpectedly slow GPU-to-GPU transfers.
- `power-and-thermal`: Candidate additions include H100 SXM `700 W` TDP, throttle onset around `83 C`, and the non-linear tradeoff where dropping from `700 W` to `600 W` costs `~5-10%` throughput but saves more power than that. Diagnostics: `nvidia-smi -q -d POWER,TEMPERATURE`, `ipmitool sensor`, `dcgmi diag`. Failure: uneven node throughput from cooling variance.
- `gpu-reliability-and-failure-modes`: Candidate canonical additions include correctable ECC background rates, uncorrectable DRAM ECC as a quarantine trigger, and XID code anchors such as `31`, `48`, `74`, and `79`. Diagnostics: `nvidia-smi -q -d ECC`, `dmesg | grep -i xid`, `dcgmi health -c`. Failure: rising correctable ECC on one GPU and PCIe/NVLink bus-loss events.

#### Batch 2: CPU, Storage, And Platform

- `cpu-architecture`: Candidate additions include `64-96` cores/socket for current servers, IPC bands around `2-5`, branch-mispredict penalties around `15-20` cycles, and single-core vs socket memory-bandwidth orders of magnitude. Diagnostics: `perf stat`. Failure: IPC below `1` on compute code and very high context-switch rates with under-filled CPUs.
- `storage-hardware`: Candidate additions include NVMe sequential `3-7 GB/s`, random `500K-1M IOPS`, enterprise SSD read latency around `80-100 us`, p99 garbage-collection spikes into low milliseconds, and HDD reference numbers for contrast. Diagnostics: `smartctl -a`, `fio`, `iostat -x 1`. Failure: periodic p99 spikes and SMART degradation.
- `network-hardware`: Candidate additions include 25/100/400 GbE-class links, `200 Gbps` RDMA-capable NIC examples, and switch-latency order-of-magnitude anchors. Diagnostics: `ethtool -S`, `ethtool`, vendor tuning tools where justified. Failure: CRC errors and link flaps as physical-layer problems, not congestion.
- `firmware-and-platform`: Candidate additions include POST times of `30-120s`, BMC response of `1-5s`, firmware window durations around `5-15m`, and BIOS settings such as NUMA interleave and C-state tradeoffs. Diagnostics: `dmidecode`, `ipmitool mc info`, `turbostat`. Failure: same hardware running `~20%` slower because firmware settings drifted.
- `hardware-observability`: Candidate additions include metric-collection cadences, expected dashboard guardrails for temp, power, and fans, and PCIe AER/DCGM signal placement. Diagnostics: `ipmitool sdr`, `nvidia-smi dmon`, `mcelog`. Failure: slow thermal creep and degraded memory bandwidth after DIMM speed downshift.

#### Batch 3: Foundation And Compact Pages

- `foundations`: Use this page to fix the hierarchy once: compute is rarely the only bottleneck; memory bandwidth, latency, and interconnect dominate. Preserve the `register -> cache -> DRAM -> NVMe -> network -> HDD` ladder and the `10-1000x` jumps between layers.
- `units-and-measurements`: Keep useful and compact but not shallow; candidate anchors include `400 Gbps = 50 GB/s`, latency-unit mapping from `ns` to `ms`, and bandwidth-delay-product examples. This page can stay deep enough to be reusable without turning into a survey.
- `index`: Keep compact. It should classify the topic and route readers, not absorb detailed diagnostic content.

### `compute-platforms`

Default treatment: mostly `deep operational`.

Recommended batch order:

1. collectives and cluster substrate
2. Slurm
3. scheduling, storage, and remaining cluster mechanics

`Compact conceptual`: none by default.

#### Batch 1: Collectives And Cluster Substrate

- `nccl-topology-and-failure-modes`: Preserve the strong mental model and add timing anchors like `~1.5 ms` intra-node vs `~15-25 ms` inter-node AllReduce on `1 GB`; explicitly call out `NCCL_DEBUG=INFO` transport selection and `NET/Socket` vs `NET/IB`. Diagnostics: `NCCL_DEBUG=INFO NCCL_DEBUG_SUBSYS=INIT,GRAPH`, `all_reduce_perf`.
- `collective-communication`: Candidate additions include ring vs tree message-size boundaries, latency formulas in words, and the `10x` intra-node vs cross-node penalty that determines TP placement. Diagnostics: `all_reduce_perf`, `NCCL_DEBUG=INFO`. Failure: collective timeouts and half-bandwidth runs from a wrong transport.
- `gpu-clusters`: Candidate additions include DGX/HGX-like node ingredients, oversubscription ratios such as `1:1` vs `2:1`, and cluster scale bands like `32-256` nodes. Diagnostics: `ibstat`, `perfquery`, fabric-manager logs. Failure: 64-node runs slowing while 32-node runs stay fine points at fabric oversubscription or a bad rack uplink.
- `gpu-node-bringup-and-health`: Candidate additions include `5-15m` health-check windows and quarantine heuristics such as sub-`80%` NVLink or PCIe bandwidth. Diagnostics: `dcgmi diag -r 3`, `nvidia-smi nvlink -s`, `ibstat`. Failure: one weak GPU link creating stragglers that only appear in multi-GPU jobs.
- `ucx-gpudirect-and-userspace-comms`: Candidate additions include `~2-5 us` GPUDirect RDMA latency, fallback-path penalties without peer memory, and the need for `nvidia_peermem`. Diagnostics: `ucx_info -d`, `ucx_perftest`, `lsmod | grep nvidia_peermem`. Failure: silent TCP fallback and `30-50%` slowdowns with no application error.
- `cluster-observability`: Candidate additions include `1-10s` per-GPU metric cadences, healthy-node targets such as `>97%`, and alert thresholds for ECC, NVLink, and temperature. Diagnostics: `dcgmi dmon`, Prometheus/DCGM exporter, job-accounting views. Failure: periodic fleet-wide dips from checkpoints and slow multi-day regressions from cooling or firmware drift.
- `cluster-lifecycle-and-provisioning`: Candidate additions include `30-90m` bare-metal provisioning, `15-30m` driver updates per node, and `5-10m` image-based reprovisioning. Diagnostics: `ipmi`, serial console, config-drift tooling. Failure: PXE failures, health-check failures, and provisioning mismatches after BIOS changes.

#### Batch 2: Slurm

- `slurm`: Candidate additions include cluster-size and scheduling-cycle anchors, pending-reason examples, and the distinction between `Priority` vs `Resources` causes. Diagnostics: `squeue`, `scontrol show node`, `sprio -l`. Failure: jobs stuck pending despite idle nodes because of GRES or partition mismatch.
- `slurm-control-plane-and-ha`: Candidate additions include controller-state save cadence, `10-30s` failover time, and memory or request-rate scaling anchors. Diagnostics: `scontrol ping`, `systemctl status slurmctld`, `sdiag`. Failure: `squeue` hanging because `slurmctld` blocks on accounting or HA state access.
- `slurm-job-launch-and-runtime`: Candidate additions include `1-5s` small `srun` launch overhead growing to `30-60s` at high task counts, Munge cost, and prologue timeout defaults. Diagnostics: `srun --mpi=list`, `SLURM_DEBUG=3 srun`, `sacct`. Failure: PMI hangs, clock skew, and prologue timeouts.
- `slurm-partitions-qos-and-preemption`: Candidate additions include partition archetypes, `30-120s` preemption grace windows, and `PreemptExemptTime` as an anti-domino control. Diagnostics: `sacctmgr show qos`, `scontrol show partition`, `sreport`. Failure: cascading preemption and fairshare gaming.
- `slurm-accounting-fairshare-and-governance`: Candidate additions include fairshare half-life (`7-14d`), factor range `0.0-1.0`, and explicit priority-weight examples. Diagnostics: `sshare -l`, `sprio -w`, `sacctmgr show tres`. Failure: one group effectively starved by fairshare decay or unbounded accounting growth.
- `slurm-command-model-and-daily-usage`: Candidate additions include sane `squeue` polling intervals (`>10s`), `salloc` hold-time expectations, and the `job array` vs `1000` independent launches controller-load contrast. Diagnostics: config checks and `sacct` postmortems. Failure: controller slowness from over-polling and silent output-path mistakes.

#### Batch 3: Scheduling, Isolation, Storage, And Foundations

- `resource-scheduling`: Candidate additions include backfill complexity intuition, topology-aware scheduling benefits (`2-5x` lower inter-node latency), and fragmentation examples. Diagnostics: `sdiag`, pending-reason summaries. Decision: backfill vs FIFO vs gang scheduling.
- `workload-isolation`: Candidate additions include `cgroup v2` controls, `cpu.weight`, MIG partition counts, and the warning that time-slicing does not give memory isolation. Diagnostics: cgroup filesystem views, `systemd-cgls`, `nvidia-smi mig -lgi`. Failure: one job OOMing another on a shared GPU or limits not biting because the wrong cgroup model is in use.
- `hpc-storage`: Candidate additions include parallel-filesystem throughput bands (`100+ GB/s` aggregate, `5-15 GB/s` single client), checkpoint throughput math, and metadata-rate anchors. Diagnostics: `lfs df`, `lctl`, IOR. Failure: OST degradation slowing everyone or checkpoints timing out.
- `mpi-runtime-and-job-launch`: Candidate additions include `MPI_Init` scaling, small-message latency (`~1-2 us` over IB), and collective-latency intuition. Diagnostics: binding reports, IMB benchmarks, runtime verbosity. Failure: hangs at `MPI_Init` or at collectives because one rank died or bootstrap broke.
- `environment-modules-and-reproducibility`: Candidate additions include `100-500` modules per site, module-load latency, env-var count, and container-size anchors. Diagnostics: `module list`, `module spider`, env-size checks. Failure: cache-stale module trees and silent CUDA-version drift.
- `foundations`: Use this page to fix the utilization-vs-isolation tension, the cost model for GPU-hours, and the idea that scheduler decisions operate on much shorter timescales than hardware failure or procurement.

### `linux`

Default treatment: mostly `deep operational`.

Recommended batch order:

1. memory, scheduler, and processes
2. I/O, filesystems, and networking internals
3. namespaces, boot, tracing, and observability
4. remaining compact pages

`Compact conceptual`: `index`.

#### Batch 1: Memory, Scheduler, And Processes

- `memory-management`: Candidate additions include page sizes (`4 KB`, `2 MB`, `1 GB`), minor vs major page-fault orders of magnitude (`us` vs `ms`), TLB-reach examples, and reclaim-watermark language. Diagnostics: `/proc/vmstat`, `/proc/meminfo`, cgroup `memory.stat`. Failure: `pgscan_direct`, pressure metrics, and OOM kills tied to reclaim in the request path.
- `scheduler`: Candidate additions include CFS granularity around `0.75 ms`, context-switch cost in low `us`, real-time priorities `1-99`, and cgroup `cpu.max` examples. Diagnostics: `/proc/schedstat`, `perf sched`, `taskset`, `chrt`. Failure: deep run queues with mediocre utilization and schedule-in delay spikes.
- `processes-and-threads`: Candidate additions include `fork` page-table cost vs COW behavior, thread-creation time, `/proc/<pid>/status` field interpretation, and PID-namespace zombie reaping. Diagnostics: `ps`, `/proc/<pid>/fd`, `/proc/<pid>/status`. Failure: zombies, FD exhaustion, and involuntary context-switch surges.
- `synchronization`: Candidate additions include uncontended futex cost (`~25 ns`), contended cost (`~1-5 us`), and lock-vs-lockless tradeoffs. Diagnostics: `perf lock`, `strace -e futex`, `perf trace`. Failure: scaling collapse from a hot lock and deadlocks from order violations.
- `foundations`: Use this page to establish Linux as a resource multiplexer, not just a syscall provider; preserve the syscall-cost anchor, interrupt-rate order of magnitude, and the `/proc`/`/sys` mental model.

#### Batch 2: I/O, Filesystems, And Networking Internals

- `io-subsystem`: Candidate additions include page-cache hit vs miss orders of magnitude, `io_uring` vs traditional submission overhead, blk-mq queueing, and `ionice` scope. Diagnostics: `iostat -x 1`, `blktrace`, `/proc/<pid>/io`. Failure: high `iowait` with low device utilization and NVMe `await` above expected sub-millisecond norms.
- `filesystem-internals`: Candidate additions include ext4/XFS geometry anchors, journal commit interval `5s`, inode size, and readahead defaults. Diagnostics: `df -i`, `tune2fs -l`, `xfs_info`, `filefrag`. Failure: inode exhaustion, read-only remounts, and fsync spikes every journal interval.
- `network-stack-internals`: Candidate additions include ring-buffer sizes, NAPI and netdev budgets, default socket-buffer sizes, and RSS as a flow-to-CPU distributor. Diagnostics: `/proc/net/softnet_stat`, `ethtool -g`, `ethtool -l`, `ss -tnmp`. Failure: budget exhaustion, ring overflow, and receive-queue pruning.
- `interrupts-and-nic-tuning`: Candidate additions include MSI-X scale, interrupt-coalescing tradeoffs, queue-per-core heuristics, and busy-polling latency gains. Diagnostics: `/proc/interrupts`, `ethtool -c`, `ethtool -x`, `mpstat -P ALL 1`. Failure: one CPU burning in softirq and latency spikes from overly aggressive coalescing.
- `syscalls`: Candidate additions include syscall overhead (`~100-200 ns`), vDSO exceptions, `epoll` scaling, and tracing-tool overhead comparisons. Diagnostics: `strace -c`, `perf trace -s`, syscall maps. Failure: repeated failing syscalls and pathological chatty I/O patterns.

#### Batch 3: Namespaces, Boot, Tracing, And Observability

- `namespaces-cgroups`: Candidate additions include the `8` namespace types, `cgroup v2` controls like `memory.max`, `memory.high`, and `pids.max`, and quota examples. Diagnostics: `nsenter`, cgroup `memory.events`, `lsns`. Failure: container OOMs despite free host RAM and network namespaces that exist without a connected veth.
- `boot-process`: Candidate additions include UEFI/GRUB/kernel/init timings, initramfs size bands, and systemd boot windows. Diagnostics: `systemd-analyze blame`, `critical-chain`, `journalctl -b`, `dmesg`. Failure: stuck initramfs boots and one slow unit dominating boot.
- `ebpf-and-perf`: Candidate additions include verifier instruction limits, map-size bands, probe overhead, and `perf` sample-rate anchors. Diagnostics: `bpftrace -l`, `perf stat`, `perf record`. Decision: `perf` vs `bpftrace` vs BCC. Failure: verifier rejection, unresolved symbols, and tracing overhead on hot paths.
- `debugging`: Candidate additions include a first-response ladder from metrics to logs to tracing to debugging, coredump size caveats, and exit-code interpretation. Diagnostics: `coredumpctl`, `dmesg`, `/proc/<pid>/maps`, `/proc/<pid>/stack`. Failure: SIGSEGV/SIGABRT/SIGKILL pattern interpretation.
- `monitoring`: Candidate additions include update cadences, `vmstat` signal interpretation, node-exporter metric-count anchors, and historical telemetry windows. Diagnostics: `vmstat 1`, `free -h`, `sar`, `top`. Failure: high steal, D-state load, and diffuse I/O wait.

#### Batch 4: Remaining Compact Pages

- `signals-and-ipc`: Candidate additions include signal-count basics, SIGTERM vs SIGKILL, shared-memory vs socket throughput orders of magnitude, and message-queue limits. Diagnostics: `kill -l`, `strace -e signal`, `ipcs`, `/proc/<pid>/status`. Failure: ignored SIGTERM and orphaned shared-memory segments.
- `file-descriptors`: Candidate additions include soft-limit defaults (`1024`), common production limits (`65536`), per-fd kernel-memory cost, and epoll scale. Diagnostics: `/proc/<pid>/fd`, `lsof`, `/proc/sys/fs/file-nr`. Failure: `EMFILE`, `ENFILE`, and monotonically growing fd counts.
- `disk-encryption`: Candidate additions include dm-crypt performance overhead with and without AES-NI, LUKS header sizes, and slow unlock as a feature, not a bug. Diagnostics: `cryptsetup benchmark`, `luksDump`, `dmsetup table`. Failure: severe throughput loss when hardware crypto is not in play.
- `permissions`: Candidate additions include permission-bit and capability counts plus SELinux-overhead caution. Diagnostics: `getfacl`, `getcap`, `id`, `ausearch -m avc`. Failure: capability gaps, ACL misunderstandings, and SELinux denials.
- `timekeeping-and-clocks`: Candidate additions include vDSO `clock_gettime` cost, NTP vs PTP accuracy bands, and skew implications for auth and distributed systems. Diagnostics: `chronyc tracking`, `timedatectl`, `hwclock`. Failure: clocks jumping backward or drifting across nodes.
- `systemd-and-service-lifecycle`: Candidate additions include `Type=notify` vs `Type=simple`, restart-burst settings, and readiness semantics. Diagnostics: `systemctl status`, `journalctl -u`, `systemd-analyze verify`. Failure: services marked active before they are ready and crash loops hitting start limits.
- `index`: Keep compact and navigational.

### `networking`

Default treatment: mostly `deep operational`.

Recommended batch order:

1. core protocols
2. HPC fabric and low-latency networking

`Compact conceptual`: none by default.

#### Batch 1: Core Protocols

- `tcp-internals`: Candidate additions include `IW10`, bandwidth-delay-product math, `TIME_WAIT` durations, and retransmission rate as a leading throughput signal. Diagnostics: `ss -tnip`, `nstat -s`, `tcpdump`. Failure: `CLOSE_WAIT` leaks, slow-start-limited short connections, and retransmit-driven collapse.
- `dns`: Candidate additions include TTL bands, UDP size limits, recursive-lookup latency, and negative-cache behavior. Diagnostics: `dig +trace`, targeted `dig`, `resolvectl status`, `tcpdump port 53`. Failure: TTL-driven latency spikes and single-server resolver fragility.
- `tls-and-certificates`: Candidate additions include TLS 1.3 `1-RTT`, 0-RTT caveats, cert lifetime norms such as `90d`, and the benefit of OCSP stapling. Diagnostics: `openssl s_client`, `openssl x509 -enddate`, `curl -vI`. Failure: expired certs, missing intermediates, and no-shared-cipher handshakes.
- `load-balancing`: Candidate additions include L4 vs L7 connection and latency bands, consistent-hash remap intuition, and connection-draining windows. Diagnostics: `ipvsadm`, Envoy admin, `ss`. Failure: one hot backend, CPU burn from connection pileup, and `502` as an upstream health symptom.
- `routing`: Candidate additions include BGP/OSPF timer anchors, ECMP next-hop scale, and MTU defaults (`1500`, `9000`, `1280`). Diagnostics: `ip route get`, `traceroute -n`, route-cache inspection. Failure: asymmetric routing, PMTUD blackholes, and route flaps.
- `udp-and-quic`: Candidate additions include UDP buffer defaults, packet-rate math, and QUIC stream and handshake properties. Diagnostics: `netstat -su`, `ss -unp`, `ethtool -S`. Failure: receive-buffer errors, RSS imbalance, and application-level congestion-control mistakes.
- `foundations`: Use this page to lock in the speed-of-light and intra-DC vs WAN latency ladder, plus the point that bandwidth has improved much faster than latency.

#### Batch 2: HPC Fabric And Reliability

- `rdma-and-hpc-fabric`: Candidate additions include `1-2 us` one-sided latency, NDR/HDR bandwidth anchors, queue-pair scaling cost, and memory-registration implications. Diagnostics: `ibstat`, `perfquery`, `ib_write_bw`, `ib_read_lat`. Failure: latency jumps from microseconds to tens of microseconds, registration failures, and hangs from a dead HCA.
- `infiniband-and-roce-operations`: Preserve the strong existing shape and add explicit PFC/ECN/adaptive-routing guardrails. Diagnostics: `perfquery -x`, `mlnx_qos`. Failure: RoCE collapse after switch-policy drift and credit discard growth.
- `kernel-bypass-and-userspace-networking`: Candidate additions include kernel-stack vs DPDK vs AF_XDP latency bands, CPU dedication costs, and SPDK tail-latency implications. Decision: kernel stack vs DPDK vs AF_XDP vs `io_uring`.
- `network-reliability`: Candidate additions include availability math (`99.99% = 52.6m/year`), BFD detection times, and retransmission-rate consequences. Diagnostics: `mtr`, `nstat`. Failure: time-of-day correlated loss and path asymmetry.
- `network-observability`: Candidate additions include sFlow rates, packet-capture scale limits, and relative detection times for synthetic monitoring vs flow analysis. Diagnostics: `tcpdump`, `ss`, `conntrack`, `iftop`.
- `time-synchronization`: Candidate additions include NTP vs PTP accuracy bands, `10-100 ppm` drift without sync, and TrueTime-style uncertainty framing. Diagnostics: `chronyc tracking`, `chronyc sources -v`, `timedatectl`. Failure: clock-skew alerts and backward-moving timestamps.

## Wave 2

### `data-systems`

Default treatment: mixed, but mostly `deep operational`.

Recommended batch order:

1. databases and log systems
2. processing engines and workflow
3. foundations and operational patterns

`Compact conceptual`: none by default.

#### Batch 1: Databases And Log Systems

- `postgresql`: Candidate additions include autovacuum at `20%` dead tuples, xid wraparound at `~2 billion`, `shared_buffers ~25%` RAM, and connection-memory overhead in the `5-10 MB` range. Diagnostics: `pg_stat_user_tables`, `pg_stat_activity`, `EXPLAIN (ANALYZE, BUFFERS)`, `pg_stat_bgwriter`. Failure: stale stats, wraparound pressure, and connection exhaustion.
- `kafka`: Candidate additions include partition-as-parallelism-unit, `acks=all` plus `min.insync.replicas=2` on RF3, `5-30s` rebalance windows, and broker-throughput math. Diagnostics: `kafka-consumer-groups.sh --describe`, `kafka-topics.sh --describe`, JMX lag and ISR metrics. Failure: monotonic lag, ISR shrink, and hot partitions.
- `redis`: Candidate additions include sub-millisecond GET/SET expectations, blocking cost of `KEYS *`, AOF fsync modes, fork/COW behavior, and `maxmemory-policy` tradeoffs. Diagnostics: `INFO`, `SLOWLOG GET`, `CLIENT LIST`, `redis-cli --latency`, `MEMORY DOCTOR`. Failure: long-running command spikes, OOM-on-write, and hot shards.
- `object-storage`: Candidate additions include first-byte latency bands, per-prefix request-rate guidance, multipart-upload thresholds, and cold-storage retrieval windows. Diagnostics: cloud metrics and access logs, `gsutil perfdiag`. Failure: `503 SlowDown`, checkpoint timeouts from prefix concentration, and list-consistency surprises where relevant.
- `coordination-and-metadata`: Candidate additions include ZooKeeper/etcd value-size limits, session timeouts, and write-throughput scale bands. Diagnostics: ZooKeeper `mntr` and `ruok`, `etcdctl member list`, `etcdctl endpoint health`. Failure: session expiry, learner mismanagement, and coordination-service-induced blast radius.

#### Batch 2: Processing Engines And Workflow

- `batch-and-stream-processing`: Candidate additions include latency windows from `10 ms` to hours, checkpoint intervals like `10-60s`, and watermark/late-data framing. Diagnostics: Flink checkpoint dashboards, Kafka lag, Spark UI. Failure: lag growth, skewed batch tasks, and checkpoint timeouts.
- `spark-and-cluster-execution`: Candidate additions include shuffle file explosion, executor memory composition, `10 MB` broadcast-join defaults, and skew examples (`100x` larger partition). Diagnostics: Spark UI stages, storage tab, event logs. Failure: one task stuck at `99%`, shuffle OOM, and resize-induced slowdown.
- `data-lakes-and-table-formats`: Candidate additions include snapshot-retention windows, small-file targets like `256 MB-1 GB`, and optimistic-concurrency tradeoffs. Diagnostics: Iceberg metadata tables, file-size distributions, compaction history. Failure: query decay from small files and snapshot-expiry surprises.
- `workflow-orchestration-and-backfills`: Candidate additions include Airflow scheduler-loop intervals, DAG-parse cost, task-slot defaults, and backfill explosion math. Diagnostics: Airflow UI, CLI run history, pool checks. Failure: scheduler lag, queue starvation, and backfills stealing prod capacity.

#### Batch 3: Foundations And Operational Patterns

- `operational-patterns`: Candidate additions include PgBouncer connection-multiplexing scale, read-replica lag thresholds, WAL durability framing, and `1-4h` online-migration windows for `100 GB` class tables. Diagnostics: `SHOW POOLS`, `pg_stat_replication`, migration dry-runs. Failure: pool exhaustion from leaks, replica staleness, and migration lock behavior.
- `foundations`: Use this page to harden the write/read/space tradeoff, local vs distributed latency tax, and B-tree vs LSM framing.

### `observability`

Default treatment: mixed.

Recommended batch order:

1. metrics, logs, traces
2. alerting and SLOs
3. profiling, GPU signals, and foundations

`Compact conceptual`: none by default.

#### Batch 1: Metrics, Logs, And Traces

- `metrics`: Candidate additions include `15-30s` scrape intervals, `1M` series using `~3-4 GB` RAM, histogram bucket multiplication, and cardinality-bomb examples. Diagnostics: `prometheus_tsdb_head_series`, top-cardinality queries, `promtool check rules`. Failure: OOM from cardinality explosion and slow dashboards from high-fanout queries.
- `logging`: Candidate additions include structured-logging CPU cost, log-volume math (`1 KB/request * 10K RPS = 864 GB/day`), shard-size heuristics, and hot/cold retention bands. Diagnostics: `_cat/indices`, `_cat/shards`, correlation by `trace_id`. Failure: red clusters from disk watermarks and ingest lag beyond useful incident windows.
- `distributed-tracing`: Candidate additions include trace-header size, collector ingestion scale, `1-10%` head sampling, tail-sampling tradeoffs, and span-storage math. Diagnostics: trace search, dependency graphs, span p99 views. Failure: missing spans across service or async boundaries.

#### Batch 2: Alerting And SLOs

- `alerting`: Candidate additions include fast/slow burn-rate anchors (`14.4x`, `6x`), `30-60s` evaluation intervals, and routing expectations for pages vs warnings. Diagnostics: Alertmanager API, `amtool`, `ALERTS` metric history. Failure: alert fatigue, missed incidents from `for()` misuse, and uninhibited alert storms.
- `slo-and-error-budgets`: Candidate additions include downtime math for `99.9%`, explicit burn-rate math, `28d` windows, and deploy-governance thresholds based on remaining budget. Diagnostics: SLI recording rules, Grafana burn-rate dashboards.

#### Batch 3: Profiling, GPU Signals, And Foundations

- `continuous-profiling`: Candidate additions include sampling overhead (`<1%` CPU at `100 Hz`), memory-profile overhead, and collection cadences. Diagnostics: `pprof`, `py-spy`, async-profiler, `perf record`. Failure: CPU regressions that only show in differential profiles and memory growth hidden from coarse metrics.
- `gpu-health-and-failure-signals`: Candidate additions include DCGM scrape windows, healthy training signs, ECC/XID code anchors, and the signal that one degraded GPU often announces future failure. Diagnostics: `nvidia-smi -q`, `dcgmi diag`, `dmesg`, DCGM metrics.
- `foundations`: Use this page to lock in the what/why/where split across metrics, logs, and traces, plus the idea that observability has a bounded but worthwhile resource tax.

### `orchestration`

Default treatment: mixed.

Recommended batch order:

1. core Kubernetes control paths
2. GPU and storage/runtime details
3. foundations

`Compact conceptual`: none by default.

#### Batch 1: Core Kubernetes Control Paths

- `kubernetes-control-plane`: Candidate additions include API-server throughput bands, etcd write-latency targets, watch-count scale, and APF framing. Diagnostics: `/metrics`, `etcdctl endpoint status`, API/etcd histograms. Failure: request timeouts from slow WAL fsync and admission webhooks blocking the cluster.
- `kubernetes-scheduling`: Candidate additions include scheduler throughput, integer GPU allocation, and topology-spread semantics such as `maxSkew=1`. Diagnostics: `kubectl describe pod`, node resource views, verbose scheduler logs. Failure: pending pods from GPU scarcity or wrong placement from missing affinity.
- `kubernetes-networking`: Candidate additions include iptables vs IPVS complexity, eBPF/Cilium latency and scale benefits, and ClusterIP data-path framing. Diagnostics: `kubectl exec -- nslookup`, endpoints, rules inspection, `cilium status`. Failure: stale endpoints, broken DNS, or missing SNAT/policy.
- `kubernetes-reliability`: Candidate additions include PDB math, `terminationGracePeriodSeconds` defaults, liveness-probe timing, and requests-vs-limits semantics. Diagnostics: `kubectl get pdb`, `kubectl describe pod`, `kubectl top pod`. Failure: drains hanging on impossible PDBs and OOMs where the limit was working exactly as configured.
- `kubernetes-security`: Candidate additions include Role vs ClusterRole, bound SA token lifetime, Pod Security Standards, and seccomp-profile scope. Diagnostics: `kubectl auth can-i`, SA impersonation checks, pod-security-context inspection. Failure: RBAC misses, unenforced policy, and unnecessary token-mount blast radius.

#### Batch 2: GPU, Storage, Runtime, And Upgrades

- `gpu-operator-and-device-plugins`: Candidate additions include MIG instance counts, time-slicing caveats, plugin re-registration delays, and specific resource names. Diagnostics: node resource status, `nvidia-smi`, operator logs, `nvidia-smi mig -lgi`. Failure: zero visible GPUs, Pending pods after reboot, and resource-name mismatch between MIG and full-GPU requests.
- `kubernetes-storage`: Candidate additions include access modes, CSI timeout windows, dynamic provisioning, and reclaim policy semantics. Diagnostics: `kubectl describe pvc`, pod events, `volumeattachments`, driver logs. Failure: `ContainerCreating` on attach timeout, `PVC Pending`, and multi-attach after failover.
- `container-runtimes`: Candidate additions include containerd as default CRI, startup cost decomposition, OCI model basics, and `runc` vs Kata overhead tradeoffs. Diagnostics: `crictl`, `ctr`, `runc list`. Failure: task-create errors, image pull slowness, and wrong-architecture images.
- `cluster-upgrades-and-node-lifecycle`: Candidate additions include N-2 version skew, component upgrade windows, drain semantics, and blue-green node-pool cost. Diagnostics: node version views, drain dry-runs, deprecation scans. Failure: kubelet version skew, drains blocked by PDBs or naked pods, and removed APIs after upgrade.

#### Batch 3: Foundations

- `foundations`: Use this page to make the reconciliation-loop model explicit, including end-to-end convergence windows in the low seconds and the shift from command thinking to convergence debugging.

### `distributed-systems`

Default treatment: mixed, mostly `deep operational`.

Recommended batch order:

1. consensus and consistency
2. replication and transactions
3. failures and foundations

`Compact conceptual`: none by default.

#### Batch 1: Consensus And Consistency

- `consensus`: Candidate additions include Raft election (`150-300 ms`) and heartbeat (`50-100 ms`) windows, etcd write latency bands, and the 3-node vs 5-node quorum tradeoff. Diagnostics: `etcdctl endpoint health/status`, WAL fsync metrics. Failure: leader-change spikes, `too many requests`, and even-sized-cluster mistakes.
- `consistency-models`: Candidate additions include extra-RTT cost for linearizable reads, follower-staleness bands, TrueTime uncertainty, and strong vs eventual latency contrasts. Decision: strong vs eventual vs causal based on correctness needs and conflict budget. Failure: stale follower reads after a confirmed write.

#### Batch 2: Replication And Transactions

- `replication`: Candidate additions include synchronous replication adding `1 RTT`, quorum ack counts, replica-lag expectations, and replication-slot WAL retention hazards. Diagnostics: `pg_stat_replication`, `SHOW SLAVE STATUS`, `etcdctl endpoint status`. Failure: monotonically growing lag and WAL blow-up from an inactive slot.
- `distributed-transactions`: Candidate additions include `2PC` adding `2 RTTs`, coordinator-failure lock holds in the `30-60s` range, and the additive latency of saga compensation. Diagnostics: `pg_stat_activity`, `pg_locks`. Failure: connection-pool exhaustion from long-held locks and compensation paths that still need human repair.

#### Batch 3: Failures And Foundations

- `distributed-failures`: Candidate additions include plausible detection windows from `5s * 3`, cascading-load math, and metastable-failure framing. Diagnostics: circuit-breaker state, dependency error rate, health-check latency. Failure: retries turning one fault into system-wide collapse.
- `foundations`: Use this page to keep impossibility results in their correct role and emphasize the practical tradeoffs among partitions, latency, and correctness.

### `service-architecture`

Default treatment: mixed, mostly `deep operational`.

Recommended batch order:

1. call behavior and overload control
2. caches, queues, and API shape
3. sharding and foundations

`Compact conceptual`: none by default.

#### Batch 1: Call Behavior And Overload Control

- `timeouts-retries-idempotency`: Candidate additions include retry amplification math (`3 layers * 3 retries = 27x`), timeout-budget decomposition, jitter windows, and idempotency-key retention norms. Diagnostics: per-hop traces, retry counters, circuit-breaker trips. Failure: retry storms and p99 matching the configured timeout exactly.
- `rate-limiting-and-overload`: Candidate additions include token-bucket rate/burst framing, AIMD adaptation, prioritized load shedding, and `Retry-After` behavior. Diagnostics: hit rate by client and endpoint, queue depth, utilization during shed events. Failure: wrong traffic getting rejected and oscillation during recovery.

#### Batch 2: Caches, Queues, And API Shape

- `caching-queues-and-backpressure`: Candidate additions include cache hit targets like `>95%`, hit/miss latency contrast, and queue-growth math tied to backpressure propagation delay. Diagnostics: cache hit ratio, queue depth and age, consumer lag. Failure: stampedes and unbounded producer queues.
- `rpc-and-api-design`: Candidate additions include gRPC stream concurrency, protobuf vs JSON cost and size, flow-control windows, and health-check protocol expectations. Diagnostics: `grpcurl`, gRPC code-labeled metrics, method-level p99. Failure: `UNAVAILABLE`, `DEADLINE_EXCEEDED`, and weak error models that hide failures inside HTTP `200`.

#### Batch 3: Sharding And Foundations

- `sharding-discovery-and-config`: Candidate additions include virtual-node counts, key-remap intuition on node changes, DNS TTL bands, and config-propagation timing. Diagnostics: per-shard traffic and size, propagation delay views. Failure: hot shards and split-induced latency spikes.
- `foundations`: Use this page to lock in the boundary-cost ladder from function call to cross-region RPC and the idea that every service boundary is also a failure boundary.

### `sre`

Default treatment: mixed.

Recommended batch order:

1. incident response and capacity
2. readiness, postmortems, and on-call
3. change management and foundations

`Compact conceptual`: none by default.

#### Batch 1: Incident Response And Capacity

- `incident-management`: Candidate additions include MTTD/MTTR targets, status-update cadence, and an explicit incident timeline from alert to mitigation. Decision: rollback now vs investigate first. Failure: no IC, no hypothesis discipline, and reopened incidents that were only symptom-mitigated.
- `capacity-planning`: Candidate additions include headroom bands for stateless vs stateful systems, cloud vs on-prem lead times, and the need to test at `~120%` projected peak. Diagnostics: 30/90-day utilization trends, cost per request, projected exhaustion date. Failure: plans built on average instead of peak or without correlated-failure modeling.

#### Batch 2: Readiness, Postmortems, And On-Call

- `production-readiness`: Candidate additions include the minimum PRR contents and review-window expectations. Failure: missing ownership, SLOs, runbooks, or rollback paths only discovered in the first incident.
- `postmortems`: Candidate additions include delivery windows (`3-5` business days), action-item completion targets, and the rule that a few strong actions beat `15` weak ones. Failure: repeated root causes because action items are not done.
- `on-call-design`: Candidate additions include page-volume targets, ack-time expectations, sustainable rotation size, and escalation windows. Diagnostics: page count per shift, noise ratio, ack-time distribution. Failure: burnout and non-actionable weekend paging.

#### Batch 3: Change Management And Foundations

- `change-management`: Candidate additions include incident-causation percentages for change, rollout ladders like `1% -> 5% -> 25% -> 100%`, and rollback-time targets. Failure: config-change blind spots, non-reversible schema changes, and no canary.
- `foundations`: Use this page to tighten the error-budget framing and the cost curve for each additional nine of availability.

## Wave 3

### `release-engineering`

Default treatment: mixed.

Recommended batch order:

1. CI and deploy mechanics
2. artifact, GitOps, and migration mechanics
3. foundations

`Compact conceptual`: none by default.

#### Batch 1: CI And Deploy Mechanics

- `ci-pipelines`: Candidate additions include PR/full-pipeline target durations, flake-rate thresholds, build-cache hit-rate targets, and parallel-test skew. Diagnostics: CI duration, flake rate, cache-hit rate. Failure: engineers merging without waiting or ignoring red because CI is too noisy.
- `deployment-strategies`: Candidate additions include max-surge/max-unavailable examples, blue-green `2x` capacity cost, `1-5%` canaries with `15-60m` bake windows, and feature-flag rollback speed. Decision: rolling vs blue-green vs canary vs flag-based rollout.
- `progressive-delivery`: Candidate additions include analysis windows, rollback speed targets, and delta thresholds for errors and latency. Failure: a canary that passes because traffic is unrepresentative or rollback thresholds that are too tight.

#### Batch 2: Artifact, GitOps, And Migration Mechanics

- `artifact-management`: Candidate additions include image-size bands, pull-time math, scan and SBOM generation cost, and signing latency. Failure: pull timeouts, unsigned artifacts, and unenforced scan results.
- `gitops`: Candidate additions include sync-interval defaults, end-to-end sync time, and multi-cluster scale. Failure: permanent `OutOfSync`, blocked syncs, and secret-in-git mistakes.
- `schema-and-data-migrations`: Candidate additions include expand-contract as a `3+` deploy-cycle pattern, online-migration time for `100 GB` class tables, and ghost-table behavior. Failure: peak-time locks, irreversible contract steps, and oversized migration batches.

#### Batch 3: Foundations

- `foundations`: Use this page to anchor DORA metrics, reproducibility, auditability, and reversibility as the three properties that matter most.

### `security`

Default treatment: mixed.

Recommended batch order:

1. identity and secrets
2. network, isolation, and supply chain
3. ML security and foundations

`Compact conceptual`: none by default.

#### Batch 1: Identity And Secrets

- `identity-and-access`: Candidate additions include OIDC token lifetimes, refresh windows, SPIFFE/SPIRE cert rotation bands, and scope minimization. Diagnostics: auth checks and skew verification. Failure: expired tokens, over-broad RBAC, and inconsistent token caching.
- `secrets-management`: Candidate additions include Vault auto-unseal, dynamic secret TTLs, static rotation cadence like `90d`, and audit-log expectations. Failure: sealed Vault after restart, app boot failures when Vault is down, and secret sprawl.

#### Batch 2: Network, Isolation, And Supply Chain

- `network-security`: Candidate additions include NetworkPolicy default behavior, mTLS overhead, and WAF latency. Failure: effectively flat pod-to-pod reachability, expired mesh certs, and DNS-based exfiltration paths. Diagnostics: policy checks, mesh status, DNS egress review.
- `isolation-and-sandboxing`: Candidate additions include gVisor/Kata overhead bands, seccomp scope, and microVM startup cost. Decision: `runc` vs gVisor vs Kata vs Firecracker. Failure: shared-kernel blast radius bigger than intended.
- `supply-chain-security`: Candidate additions include SBOM size bands, CVE volume expectations, cosign/Sigstore flow, and SLSA levels. Failure: unscanned images, unenforced admission, and unsigned or unattested builds.

#### Batch 3: ML Security And Foundations

- `ml-security`: Candidate additions include pickle/safetensors execution risk, low-percentage poisoning impact, prompt-injection defense limits, and model-exfiltration scale. Failure: post-fine-tune behavior drift from poisoned data and abuse patterns that look like extraction.
- `foundations`: Use this page to lock in blast-radius reduction and mean-time-to-detect framing, not generic security slogans.

### `cloud-infrastructure`

Default treatment: mixed.

Recommended batch order:

1. AWS/core cloud cost and IaC
2. Kubernetes and hybrid infrastructure
3. foundations

`Compact conceptual`: none by default.

#### Batch 1: AWS, Cost, And IaC

- `aws-core`: Candidate additions include EC2 launch times, EBS gp3 baseline performance, S3 request pricing, IAM evaluation order, and subnet/AZ mapping. Diagnostics: CloudWatch, `aws ec2 describe-instances`, CloudTrail, VPC Flow Logs. Failure: capacity errors, prefix throttling, and volume-performance surprises.
- `cost-engineering`: Candidate additions include reserved/spot savings bands, H100-class hourly prices, and typical right-sizing waste. Diagnostics: Cost Explorer, Trusted Advisor, interruption-frequency views. Failure: bills doubling from on-demand spillover or untagged costs.
- `iac-and-terraform`: Candidate additions include plan/apply timing, state-file scale, DynamoDB locking, and drift-detection semantics. Diagnostics: `terraform plan`, `state list`, `state show`, `import`. Failure: lock timeout, unmanaged existing resources, and cyclical dependencies.

#### Batch 2: Kubernetes And Hybrid Infrastructure

- `kubernetes-at-scale`: Candidate additions include managed control-plane scale, autoscaler timing (`2-5m`) vs Karpenter (`~60s`), and node-group segmentation. Diagnostics: autoscaler logs, node labels, provisioner status. Failure: long Pending windows from AZ or instance-type scarcity.
- `hybrid-and-bare-metal`: Candidate additions include dedicated interconnect bandwidth and latency, on-prem vs cloud GPU-hour cost, VPN vs direct-connect scale, and bare-metal provisioning windows. Decision: cloud vs bare metal vs hybrid. Failure: internet path leakage and provisioning drift.

#### Batch 3: Foundations

- `foundations`: Use this page to fix the shift from hardware operations to API, billing, and quota operations, plus the cost of egress and the trap of treating managed services as automatically reliable.

### `systems-programming`

Default treatment: mixed.

Recommended batch order:

1. concurrency and runtime model
2. memory and performance
3. benchmarking, tooling, and foundations

`Compact conceptual`: none by default.

#### Batch 1: Concurrency And Runtime Model

- `concurrency-primitives`: Candidate additions include uncontended mutex/CAS/channel costs, spinlock cutoff intuition, and false-sharing anchors tied to `64 B` cache lines. Diagnostics: `go tool trace`, `perf c2c`, TSAN. Failure: 100% CPU with no progress, super-linear slowdown, and deadlock.
- `threading-models`: Candidate additions include OS-thread stack defaults, goroutine initial stack size, creation-time contrasts, and connection-scale guidance for thread-per-connection vs event loop. Diagnostics: goroutine profiles, thread counts, scheduler traces. Failure: pool exhaustion and goroutine leaks.

#### Batch 2: Memory And Performance

- `memory-patterns`: Candidate additions include stack vs heap allocation cost, cache-line locality, object-pool and arena allocation tradeoffs, and fragmentation vs leak framing. Diagnostics: allocation profiles, massif, `/proc/<pid>/smaps`. Failure: GC pauses, allocator fragmentation, and persistent memory growth.
- `performance-engineering`: Candidate additions include Amdahl’s Law, roofline framing, and Little’s Law with simple worked examples. Diagnostics: `perf stat`, `perf record`, language-level profilers. Decision: CPU vs memory vs I/O bottleneck classification before optimizing.

#### Batch 3: Benchmarking, Tooling, And Foundations

- `benchmarking-and-latency-measurement`: Candidate additions include clock-source costs, warmup iteration needs, percentile interpretation, and coordinated-omission warnings. Diagnostics: criterion/JMH/`go test -bench`, HDR histograms, HTTP load tools. Failure: compiler-elided benchmarks and noisy-environment variance.
- `systems-tooling`: Candidate additions include tracing-tool overhead comparisons and when to use `strace`, `ltrace`, `perf`, `bpftrace`, or `gdb`. Diagnostics: tool-specific summary modes and symbol inspection. Failure: using the wrong tool for the latency/overhead budget.
- `foundations`: Use this page to lock in the latency hierarchy and the three rules: minimize allocations, maximize locality, avoid blocking the fast path.

### `software-engineering`

Default treatment: mixed.

Recommended batch order:

1. data structures and algorithms
2. concurrency, CLIs, and subprocesses
3. design, testing, and foundations

`Compact conceptual`: none by default.

#### Batch 1: Data Structures And Algorithms

- `arrays-hashing`: Keep focus on complexity, load factor, and adversarial hash behavior. Add bug patterns like sliding-window off-by-one and mutating maps during iteration.
- `linked-lists-and-pointer-patterns`: Preserve O-notation, cache-locality contrast, and pointer-safety bug patterns such as losing the next pointer or mishandling empty lists.
- `heaps-stacks`: Add the complexity and use-case split among heaps, stacks, and monotonic stacks; keep focus on selection, not theory.
- `trees-graphs`: Preserve O(V+E) traversal cost, BST/Union-Find anchors, and the BFS vs DFS vs Dijkstra vs Union-Find decision boundary.
- `sorting-intervals-and-greedy`: Use Timsort and interval-ordering decisions as the numeric anchors; keep overlap-boundary bugs front and center.
- `recursion-search`: Preserve binary-search complexity, recursion-depth limits, and backtracking pruning as the teaching anchors.
- `dynamic-programming`: Use exponential-to-polynomial reduction and space optimization as the anchors; emphasize recurrence and base-case bug patterns.
- `runtime-analysis-and-complexity`: Preserve operation-count intuition at `10^8`, `n log n` scaling, and where `O(2^n)` breaks down in practice.

#### Batch 2: Concurrency, CLIs, And Subprocesses

- `concurrency-and-parallelism`: Preserve the GIL, `10K+`-connection async framing, and lock-contention limits at higher thread counts. Bug patterns: races, deadlocks, blocking the event loop.
- `cli-scripting`: Keep the dependency, timeout, exit-code, and shell-quoting anchors. Bug patterns: injection, `shell=True`, and weak signal handling.
- `subprocesses-streams-and-supervision`: Preserve pipe-buffer size, signal-propagation behavior, and zombie-process mechanics. Bug patterns: pipe deadlock and un-reaped children.
- `failure-aware-python`: Preserve exception cost, cleanup guarantees, and jittered retry guidance. Bug patterns: bare `except`, swallowed exceptions, and synchronized retries.
- `queues-ring-buffers-and-batching`: Preserve O(1) queue mechanics, bounded-queue backpressure, and batching amortization. Bug patterns: unbounded growth and no batch timeout.

#### Batch 3: Design, Testing, And Foundations

- `object-oriented-design`: Keep the guardrail-level numbers and the focus on composition, dataclasses, Protocols, and bug patterns like deep hierarchies and god classes.
- `testing-and-tooling`: Preserve the `70/20/10` test pyramid, per-test duration target, and coverage diminishing returns. Bug patterns: testing implementation details, flake, and over-mocking.
- `foundations`: Use the cost-of-defect curve and code-review effectiveness as anchors while keeping the page practical, not managerial.

### `debugging`

Default treatment: mixed, with many pages still landing as `deep operational` but shorter than Wave 1 substrate pages.

Recommended batch order:

1. generic methodology and common bottlenecks
2. Kubernetes and node/GPU specifics

`Compact conceptual`: none by default, but keep scripts tight.

#### Batch 1: Method And Common Bottlenecks

- `methodology`: Candidate additions include the five common root-cause buckets, a `~5m` hypothesis-disproval target, and the first three triage questions. Keep this page operational, not philosophical.
- `high-latency`: Candidate additions include latency-source ladders from microseconds to milliseconds and p99/p50 interpretation bands (`<2x`, `2-5x`, `>10x`). Diagnostics: traces, `ss -tnip`, CPU profiles. Failure: periodic tail spikes and connection-rate-correlated latency.
- `cpu-saturation`: Candidate additions include saturation thresholds like `>85%`, runqueue-to-core ratio, and spin-lock symptom patterns. Diagnostics: `mpstat`, `pidstat`, `perf top`, `perf stat`. Failure: high `%sys` and load average far above CPU count with low actual usage.
- `oom-and-memory`: Preserve the already-strong base and add RSS/PSS/USS distinctions, cgroup OOM behavior, and `oom_score_adj` range. Diagnostics: `smaps_rollup`, `dmesg`, `slabtop`.
- `io-bottleneck`: Candidate additions include NVMe expected latencies and the warning that `%util` lies on parallel devices. Diagnostics: `iostat -x`, `biosnoop`, `fio`. Failure: high `await` plus low `%util` or periodic journal spikes.
- `network-failure`: Candidate additions include SYN timeout ladders, conntrack defaults, and MTU mismatch impact. Diagnostics: `ss`, `conntrack -C`, `tcpdump`, `mtr`. Failure: conntrack-full intermittency and PMTUD blackholes.

#### Batch 2: Kubernetes, Node, And GPU Cases

- `node-unhealthy`: Candidate additions include kubelet heartbeat and NotReady windows plus common resource thresholds. Diagnostics: `kubectl describe node`, `journalctl -u kubelet`, `ipmitool`, `dmesg`. Failure: `NotReady` with or without SSH and pressure conditions on otherwise Ready nodes.
- `gpu-training-degradation`: Preserve the current base and add healthy step-variance (`<2%`), straggler threshold (`>10%`), and intra-node vs inter-node AllReduce timings. Diagnostics: `nvidia-smi dmon`, `all_reduce_perf`, `torch.cuda.Event`.
- `kubernetes-pod-stuck`: Candidate additions include image-pull timeout, readiness/liveness defaults, and CrashLoopBackOff backoff ceilings. Diagnostics: `kubectl describe pod`, `kubectl logs --previous`, event review. Failure: `Pending`, `ImagePullBackOff`, and liveness-driven restart loops.

### `foundational-texts`

Default treatment: `compact conceptual`.

Recommended batch order:

1. reading guide and books
2. papers
3. essays and talks

Every page in this topic should stay compact. The goal is to distill the ideas that should permanently change how an engineer thinks, not to fake operator runbooks for books and papers.

#### Batch 1: Reading Guide And Books

- `reading-guide`: Preserve sequencing guidance such as “read one paper deeply, not ten shallowly,” and map the first books to the right growth stage.
- `books-systems`: Candidate takeaways include OSTEP as virtualization/concurrency/persistence, Systems Performance as USE-method operational thinking, and CSAPP as the bits-to-abstractions ladder.
- `books-distributed-systems`: Candidate takeaways include DDIA as a tradeoff book, Tannenbaum as transparency-vs-failure framing, and Jepsen as skepticism toward marketing claims.

#### Batch 2: Papers

- `papers-distributed-systems`: Candidate takeaways include Raft’s understandable consensus model, Dynamo’s operational eventual consistency, Paxos as a conceptual ancestor, and Lamport clocks as ordering without synchronized clocks.
- `papers-storage`: Candidate takeaways include LSM vs B-tree tradeoffs, log-structured storage, and the GFS/Colossus chunked-storage mental model.
- `papers-systems-performance`: Candidate takeaways include USE, Jeff Dean latency numbers, and “Tail at Scale” compounding effects.

#### Batch 3: Essays And Talks

- `essays-and-talks`: Candidate takeaways include “How Complex Systems Fail,” Hamilton’s internet-scale service guidance, and Hyrum’s Law as an API behavior warning.

---

## Maintenance Guidance

- When a topic batch is completed, keep this appendix as the audit trail but update any obviously wrong or superseded candidate items.
- If a candidate number or threshold proved too environment-specific to make the handbook, annotate it here before the next batch instead of re-litigating it from memory.
- If a topic repeatedly needs the same style correction, feed that back into [LESSONS.md](/Users/michaelhill/src/systems-handbook/LESSONS.md), not just this appendix.
