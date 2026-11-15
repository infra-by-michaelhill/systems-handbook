---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - networking/rdma-and-hpc-fabric.md
---

# InfiniBand and RoCE Operations

## Key Questions
1. What operational difference matters most between InfiniBand and RoCE in production clusters?
2. Why do congestion, pause behavior, and loss semantics dominate RDMA outcomes?
3. Which counters are the fastest way to decide whether the fabric is healthy?
4. How do CNP, ECN, and PFC fit together in RoCE troubleshooting?
5. Why can one bad port or one bad path degrade many jobs at once?
6. What does queue-pair scale imply for connection setup and failure behavior?
7. When is the issue in the host, the HCA, or the fabric?
8. Which commands should operators reach for first during a fabric incident?

## Mental Model
InfiniBand and RoCE both provide RDMA semantics, but they differ in how much the fabric does for you by default.

- InfiniBand gives you a fabric-native RDMA environment with its own control-plane assumptions.
- RoCE gives you RDMA over Ethernet, which means congestion control, QoS, and "lossless enough" behavior become active operational responsibilities.

The common operational truth is simple: RDMA performance depends on the fabric behaving predictably under pressure. Once that breaks, the application symptoms often look like slow GPUs or stuck collectives instead of obvious network failure.

## Control Flow / Architecture
### Main moving parts
- host channel adapter or NIC
- queue pairs and completion queues
- switch fabric
- congestion signals and flow control
- control-plane elements such as subnet management or Ethernet QoS policy

### Failure-path view
1. Application posts work to the transport.
2. NIC or HCA moves data onto the wire.
3. Fabric forwards under current congestion state.
4. Receiver completes or stalls the operation.
5. Application sees success, delay, or no forward progress.

## Internal Mechanics
### InfiniBand versus RoCE
InfiniBand has its own fabric model and control plane. RoCE depends on the Ethernet fabric being configured correctly enough for RDMA traffic to behave well.

That means RoCE operators must care more about:

- priority mapping
- ECN
- CNP
- PFC
- QoS isolation

InfiniBand usually fails more "explicitly" through link state, subnet, or port health signals. RoCE often fails more ambiguously through congestion, pause behavior, or QoS drift that leaves all interfaces technically up while application throughput collapses.

### Congestion and flow control
RoCE congestion control is not one knob. It is the interaction of:

- ECN marks
- CNP feedback
- sender reaction logic
- PFC thresholds and behavior

If PFC becomes the dominant mechanism too often, the fabric is already operating in a dangerous regime.

Operationally, the right question is not "is PFC enabled?" It is "is the fabric staying in an ECN-controlled regime, or is it repeatedly falling over into pause-driven survival mode?"

### Counters that matter
High-signal counters include:

- InfiniBand symbol and link-recovery errors
- port receive/transmit errors
- RoCE CNP counters
- pause-frame or PFC activity
- per-port discards and congestion indicators

The point is not to memorize every counter. The point is to know which family of symptoms each counter represents.

Fast commands worth knowing:

- `ibstat`
- `ibv_devinfo`
- `perfquery`
- `ibdiagnet`
- `saquery`
- `ethtool -S <iface>`
- `mlxlink`

### Queue pairs and scale
At larger cluster sizes, QP count and connection behavior stop being theoretical. They affect:

- startup time
- failure amplification
- memory and bookkeeping overhead
- recovery after path or rank loss

### Queue pairs and completion behavior
Queue pairs and completion queues matter because they shape failure signatures:

- receive-side starvation looks like missing progress
- completion backlog looks like transport delay
- path flaps can force reconnect churn or timeout storms

For operators, the lesson is simple: a healthy link light does not prove healthy RDMA progress.

### Common fabric failure signatures
Patterns worth recognizing quickly:

- rising symbol or link-recovery errors:
  - physical link or optics/cable suspicion
- high CNP with modest throughput:
  - congestion-control instability
- high pause counters:
  - PFC dominating instead of ECN regulating
- one-node-only degradation:
  - host HCA, firmware, PCIe locality, or ToR path issue
- multi-job collapse at once:
  - shared switch or fabric policy issue

## Operational Relevance
- Fabric incidents often surface first as training or collective regressions, not as obvious network tickets.
- RoCE requires more active congestion and QoS discipline than teams often admit.
- A small set of counters and baseline bandwidth tests usually tells you more than generic interface utilization.
- RDMA operators need a repeatable workflow that moves from host checks to path checks to switch-level checks without guessing.

## Debugging / Failure Scenarios
### Scenario: bandwidth is far below expectation on RoCE
Check:

- ECN/CNP activity
- PFC or pause behavior
- wrong priority or QoS mapping
- path-local congestion or one bad port

If CNP rises but ECN policy looks correct, compare host pairs. The problem may be one switch path, not the entire cluster.

### Scenario: one host becomes the slow rank repeatedly
Check the host NIC/HCA counters and its fabric path before blaming the GPU.

### Scenario: throughput collapsed across multiple jobs at once
Suspect a shared fabric or switch-level issue before assuming application regressions.

### Scenario: RDMA setup fails only on some hosts
Check:

- subnet or GID state
- MTU and priority policy consistency
- firmware skew across HCAs
- port state and active width/speed
- whether the affected hosts share one rack or leaf switch

## Observability
- per-port error counters
- congestion and discard counters
- CNP and pause activity
- point-to-point bandwidth test baselines
- all-reduce or fabric-wide benchmark baselines
- active speed and width by port
- firmware version by HCA cohort
- path-local versus cluster-wide degradation view

## References
- RoCE overview (NVIDIA DOCA): https://docs.nvidia.com/doca/sdk/rdma-over-converged-ethernet/index.html
- NVIDIA Onyx RoCE docs: https://docs.nvidia.com/networking/display/Onyxv3104206/RDMA%2BOver%2BConverged%2BEthernet%2B%28RoCE%29
- UCX FAQ for device and transport inspection: https://openucx.readthedocs.io/en/master/faq.html

## Labs
- [rdma-bandwidth-lab.md](./labs/rdma-bandwidth-lab.md)
- [mtu-blackhole-drill.md](./labs/mtu-blackhole-drill.md)
- [tcp-retransmit-lab.md](./labs/tcp-retransmit-lab.md)
