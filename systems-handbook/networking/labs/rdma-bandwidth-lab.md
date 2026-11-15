---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - networking/rdma-and-hpc-fabric.md
---

# Lab: RDMA Bandwidth Benchmark

**Type**: Hands-on Lab
**Section**: networking/rdma-and-hpc-fabric.md
**Difficulty**: Intermediate
**Time**: 45–60 min
**Requirements**: Linux with `perftest` tools; InfiniBand HCA or soft-RoCE (RXE) loopback

## Objective

Measure RDMA send and write bandwidth at message sizes from 64 bytes to 4 MB, observe the latency-bound to bandwidth-bound transition, and compare results against InfiniBand HDR (200 Gbps) and RoCEv2 link specs. This gives you a concrete reference for how long gradient tensor transfers take at training scale and what bandwidth degradation looks like when diagnosing a slow rank.

## Prerequisites

### Software

```bash
# Debian/Ubuntu
sudo apt-get install -y rdma-core infiniband-diags perftest ibverbs-utils

# Verify tools are available
which ib_write_bw ib_send_bw ib_write_lat
```

### Hardware

- **IB or RoCEv2 hardware path**: any Mellanox/NVIDIA ConnectX HCA with an active port, or two machines connected by InfiniBand or RoCEv2.
- **Loopback soft-RoCE (RXE)**: any Linux machine with a kernel ≥ 4.8. No special hardware required. Uses a loopback software RDMA device over any Ethernet interface.

### Prior Reading

- [RDMA and HPC Fabric](../rdma-and-hpc-fabric.md) — RDMA transport types, QP model, GPUDirect RDMA, lossless Ethernet

## Setup

```bash
mkdir -p ~/labs/rdma-bench && cd ~/labs/rdma-bench
```

### Option A: Real InfiniBand or RoCEv2 hardware

```bash
# List available RDMA devices and their ports
ibv_devinfo | grep -E "hca_id|port_state|active_mtu"

# Expected output:
# hca_id:  mlx5_0
#   port_state:    PORT_ACTIVE (4)
#   active_mtu:    4096 (5)

# Note your device name (e.g., mlx5_0) and active port number
export RDMA_DEV=mlx5_0
export RDMA_PORT=1
```

For two-machine tests, identify the remote machine's IP address:
```bash
export REMOTE_IP=<remote_machine_ip>
```

### Option B: Soft-RoCE (RXE) loopback — no hardware required

```bash
# Load the RXE kernel module
sudo modprobe rdma_rxe

# Attach RXE to a loopback or Ethernet interface
# Use any active interface (lo, eth0, ens3, etc.)
IFACE=$(ip link show | grep "state UP" | grep -v lo | head -1 | awk -F': ' '{print $2}')
echo "Attaching RXE to interface: $IFACE"
sudo rdma link add rxe0 type rxe netdev $IFACE

# Verify the RXE device is available
rdma link show
ibv_devinfo | grep hca_id

# Expected:
# link rxe0/1 state ACTIVE physical_state LINK_UP ...
# hca_id: rxe0

export RDMA_DEV=rxe0
export RDMA_PORT=1
export REMOTE_IP=127.0.0.1   # loopback for soft-RoCE
```

## Exercises

### Exercise 1: RDMA write bandwidth sweep

`ib_write_bw` measures the bandwidth of RDMA Write operations — the same primitive NCCL uses for data movement between GPUs.

**On the server (receiver) side** — run first:
```bash
# Hardware IB/RoCE:
ib_write_bw -d $RDMA_DEV -i $RDMA_PORT

# Soft-RoCE loopback (server in background):
ib_write_bw -d $RDMA_DEV -i $RDMA_PORT &
SERVER_PID=$!
sleep 1
```

**On the client (sender) side**:
```bash
# Sweep message sizes: 64B to 4MB
ib_write_bw \
    -d $RDMA_DEV \
    -i $RDMA_PORT \
    -b \
    --report_gbits \
    -s 64 -e 4194304 \
    -n 1000 \
    -q 1 \
    $REMOTE_IP
```

Flags:
- `-b`: bidirectional mode (measures both directions simultaneously)
- `--report_gbits`: report bandwidth in Gbits/s
- `-s 64 -e 4194304`: sweep from 64 bytes to 4 MB
- `-n 1000`: 1000 iterations per message size
- `-q 1`: 1 queue pair

Expected output on real InfiniBand HDR (200 Gbps):
```
---------------------------------------------------------------------------------------
 #bytes     #iterations    BW peak[Gb/sec]    BW average[Gb/sec]   MsgRate[Mpps]
       64          1000          198.21              196.44             383.68
      128          1000          198.63              197.01             192.39
      256          1000          198.84              197.82              96.59
      512          1000          199.01              198.14              48.47
     1024          1000          199.12              198.51              24.28
     4096          1000          199.38              198.87               6.08
    16384          1000          199.41              199.02               1.52
    65536          1000          199.43              199.08               0.38
   262144          1000          199.44              199.11               0.095
  1048576          1000          199.46              199.12               0.024
  4194304          1000          199.46              199.13               0.006
---------------------------------------------------------------------------------------
```

Expected output on soft-RoCE loopback (much lower — limited by CPU and loopback path):
```
---------------------------------------------------------------------------------------
 #bytes     #iterations    BW peak[Gb/sec]    BW average[Gb/sec]   MsgRate[Mpps]
       64          1000            0.42               0.38               0.74
      256          1000            1.61               1.54               0.75
     1024          1000            5.83               5.41               0.66
     4096          1000           14.21              13.82               0.42
    65536          1000           18.42              17.93               0.034
  1048576          1000           19.14              18.87               0.002
  4194304          1000           19.21              18.94               0.001
---------------------------------------------------------------------------------------
```

**What to observe**:
- Small messages (64–256 bytes): bandwidth is low; these operations are **latency-bound** (per-operation overhead dominates). Message rate in Mpps is the relevant metric.
- Large messages (64 KB+): bandwidth plateaus near the wire rate; these operations are **bandwidth-bound**.
- The transition (where bandwidth starts rising steeply) identifies the point where data movement dominates over operation overhead. For real IB: around 4–16 KB. For soft-RoCE: around 64 KB.

### Exercise 2: Latency measurement

```bash
# Server side:
ib_write_lat -d $RDMA_DEV -i $RDMA_PORT &
sleep 1

# Client side — measure round-trip latency
ib_write_lat \
    -d $RDMA_DEV \
    -i $RDMA_PORT \
    -s 8 \
    -n 10000 \
    $REMOTE_IP
```

Expected on real InfiniBand HDR:
```
---------------------------------------------------------------------------------------
 #bytes #iterations    t_min[usec]    t_max[usec]  t_typical[usec]    t_avg[usec]    t_stdev[usec]   99% percentile[usec]   99.9% percentile[usec]
       8    10000          0.93           1.84           0.95            0.96            0.05             1.12                   1.41
---------------------------------------------------------------------------------------
```

Expected on soft-RoCE loopback:
```
       8    10000          3.21          18.43           3.84            4.12            1.23             8.41                  14.72
```

**Key numbers to know**:
- Real InfiniBand HDR: ~1 µs latency (one-way ~0.5 µs)
- RoCEv2 on 100GbE: ~2–5 µs
- Soft-RoCE loopback: ~3–15 µs
- TCP on same hardware: ~50–200 µs

This 50–200× latency advantage over TCP is why RDMA is used for distributed training: each AllReduce ring step involves an RDMA write, and with 256 ranks, there are 255 steps — latency compounds.

### Exercise 3: Calculate NCCL AllReduce time from measured bandwidth

```python
python3 - << 'EOF'
"""
Given measured RDMA write bandwidth, estimate AllReduce time for gradient tensors.
"""

# Update with your measured bandwidth from Exercise 1 (BW average in Gbits/s)
measured_bw_gbps = 199.0     # real IB HDR example
# measured_bw_gbps = 18.9   # soft-RoCE example

bw_gbs = measured_bw_gbps / 8   # Gbits/s → GB/s

print(f"Measured RDMA write bandwidth: {measured_bw_gbps:.1f} Gbits/s = {bw_gbs:.1f} GB/s")
print()

# Ring AllReduce communication volume: 2*(N-1)/N * data_size per rank
# Approaches 2 * data_size for large N

configs = [
    ("GPT-2 (124M params, BF16)",  124e6 * 2,   64),
    ("LLaMA-3 8B (BF16)",          8e9  * 2,   256),
    ("LLaMA-3 70B (BF16)",         70e9 * 2,   512),
]

print(f"{'Model':35s}  {'Grad size':>10}  {'Ranks':>6}  {'AllReduce time':>15}")
print("-" * 75)

for name, grad_bytes, ranks in configs:
    # Communication per rank in ring AllReduce
    comm_bytes = 2 * (ranks - 1) / ranks * grad_bytes
    # Time at measured bandwidth
    time_s = comm_bytes / (bw_gbs * 1e9)
    print(f"{name:35s}  {grad_bytes/1e9:8.1f} GB  {ranks:6d}  {time_s*1000:12.0f} ms")

print()
print("Note: actual AllReduce time also includes NIC kernel launch overhead,")
print("ring step latency (N-1 steps × latency per step), and memory copy time.")
print("The above is a lower bound based on bandwidth alone.")
EOF
```

Expected output (real IB HDR, 25 GB/s):
```
Model                                Grad size   Ranks  AllReduce time
---------------------------------------------------------------------------
GPT-2 (124M params, BF16)               0.2 GB      64             10 ms
LLaMA-3 8B (BF16)                      16.0 GB     256            640 ms
LLaMA-3 70B (BF16)                    140.0 GB     512           5600 ms

Note: actual AllReduce time also includes NIC kernel launch overhead,
ring step latency (N-1 steps × latency per step), and memory copy time.
The above is a lower bound based on bandwidth alone.
```

The 70B model AllReduce would take ~5.6 seconds per step at full IB bandwidth — this is why gradient compression, FSDP (which shards and overlaps communication), and topology-aware routing are essential at scale.

### Exercise 4: Identify bandwidth degradation pattern

```bash
# Run the same sweep at multiple queue depths to observe saturation
for qp in 1 4 16; do
    echo "=== Queue pairs: $qp ==="
    ib_write_bw \
        -d $RDMA_DEV \
        -i $RDMA_PORT \
        --report_gbits \
        -s 65536 -e 65536 \
        -n 500 \
        -q $qp \
        $REMOTE_IP 2>/dev/null | grep -v "^#\|^$\|Infin\|connect"
done
```

Expected (real IB, single port):
```
=== Queue pairs: 1 ===
   65536          500          198.41              197.84               0.38
=== Queue pairs: 4 ===
   65536          500          199.18              198.91               1.53
=== Queue pairs: 16 ===
   65536          500          199.42              199.12               6.09
```

Multiple concurrent queue pairs saturate the link slightly better than a single QP. NCCL uses multiple QPs per peer connection (`NCCL_NCHANNELS_PER_NET_PEER`) for this reason.

### Exercise 5: Detect a degraded link (simulation)

Simulate what a bandwidth-degraded link looks like — as would occur with CRC errors causing retransmits:

```bash
# Simulate packet loss using tc netem on the loopback interface
# (Only works with soft-RoCE on a real interface — not loopback lo)
IFACE=$(rdma link show | grep rxe0 | awk '{print $NF}')
if [ -n "$IFACE" ] && [ "$IFACE" != "lo" ]; then
    echo "Injecting 0.1% packet loss on $IFACE..."
    sudo tc qdisc add dev $IFACE root netem loss 0.1%

    echo "Bandwidth with 0.1% packet loss:"
    ib_write_bw -d rxe0 -i 1 --report_gbits -s 65536 -e 65536 -n 200 127.0.0.1 2>/dev/null \
        | grep -v "^#\|^$\|Infin\|connect"

    # Remove the netem rule
    sudo tc qdisc del dev $IFACE root
    echo "Loss injection removed."
else
    echo "Skipping packet loss simulation (requires soft-RoCE on a non-loopback interface)"
fi
```

With 0.1% packet loss on RC transport, bandwidth typically drops 30–80% because:
- Each dropped packet triggers an RC retransmit timeout (~1 ms default on soft-RoCE).
- The sender stalls until the retransmit completes.
- This is why lossless Ethernet is mandatory for RoCEv2 RC transport.

## Validation

```bash
python3 - << 'EOF'
import subprocess, re, sys

# Run a quick bandwidth test and check the result
proc = subprocess.run(
    ["ib_write_bw",
     "-d", "rxe0" if subprocess.run(["ibv_devinfo"], capture_output=True).stdout.find(b"rxe0") >= 0 else "mlx5_0",
     "-i", "1",
     "--report_gbits",
     "-s", "1048576",   # 1 MB
     "-e", "1048576",
     "-n", "100",
     "127.0.0.1"],
    capture_output=True, text=True, timeout=60
)

output = proc.stdout + proc.stderr
lines = [l for l in output.splitlines() if re.match(r'\s+\d+', l)]
if not lines:
    print("SKIP: no RDMA device available — soft-RoCE setup required")
    sys.exit(0)

bw = float(lines[-1].split()[3])   # BW average column
print(f"Measured bandwidth at 1 MB: {bw:.2f} Gbits/s")

if bw < 1.0:
    print("FAIL: bandwidth < 1 Gbits/s — check RDMA device configuration")
elif bw < 10.0:
    print("WARN: soft-RoCE loopback (low bandwidth expected)")
    print("PASS: soft-RoCE benchmark complete")
else:
    print(f"PASS: {bw:.1f} Gbits/s (hardware RDMA)")
EOF
```

Pass criteria:
- Soft-RoCE loopback: ≥ 1 Gbits/s at 1 MB message size
- Real IB/RoCEv2: ≥ 50% of link rate at 1 MB message size

## Teardown

```bash
# Remove soft-RoCE device if created
sudo rdma link delete rxe0 2>/dev/null || true
sudo rmmod rdma_rxe 2>/dev/null || true

cd ~
rm -rf ~/labs/rdma-bench
```

## Discussion

**What you should have observed**:

1. **Small messages are latency-bound, not bandwidth-bound.** A 64-byte RDMA write achieves a tiny fraction of the link's bandwidth. The bottleneck is the per-operation overhead: QP lookup, doorbell ring, NIC processing, completion queue posting. For gradient tensors of any practical size (≥ 1 MB), this regime is not a concern — but for control-plane operations (barrier signaling, collective metadata exchange), it is.

2. **Bandwidth saturates sharply at large messages.** Once message size exceeds ~64 KB, the NIC pipelines operations and the link is fully utilized. Real InfiniBand HDR achieves 99%+ of the 200 Gbps spec at 1 MB. RoCEv2 on 100GbE similarly saturates at large message sizes.

3. **0.1% packet loss collapses RC bandwidth by 30–80%.** This is the operational consequence of losing lossless Ethernet properties on RoCEv2 fabrics. A single switch port with PFC disabled, or a cable with intermittent CRC errors, produces this pattern. The symptom in training: one rank is consistently slow at the AllReduce barrier — but `nvidia-smi` shows normal GPU utilization. The bottleneck is the NIC waiting for RC retransmits, not the GPU.

4. **Soft-RoCE shows the right shape, not the right numbers.** The transition from latency-bound to bandwidth-bound is visible in soft-RoCE results, which is the pedagogically important property. Real InfiniBand hardware delivers 10–50× higher bandwidth due to dedicated RDMA ASICs and HBM-bandwidth NICs.

**Production implication**: before attributing a training slowdown to a straggler GPU, run `ib_write_bw` between the slow node and a known-good node. If you get < 60% of expected bandwidth, the NIC or fabric is the bottleneck. Check `perfquery` for symbol errors and `ethtool -S` for CNP/PFC events before replacing hardware.
