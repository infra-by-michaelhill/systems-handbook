---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/data-pipelines.md
  - ml-systems/training-performance-engineering.md
---

# Data Loading and Input-Pipeline Bottlenecks

## Key Questions
1. How do you prove a training job is input-starved instead of compute- or communication-limited?
2. Why do pinned memory, prefetch depth, and worker count matter operationally?
3. What is the difference between dataset throughput, batch assembly throughput, and host-to-device feed throughput?
4. When should tokenization or packing move offline?
5. Why do input-pipeline bugs often show up as low GPU utilization with no obvious errors?
6. How do worker hangs and shared-memory pressure appear in real incidents?
7. What bottlenecks occur between object storage, CPU RAM, PCIe, and GPU?
8. Which observability signals catch input starvation early?

## Mental Model
The input pipeline is a supply chain:

- storage read
- decode and parse
- tokenize and transform
- batch assembly
- host-to-device transfer

The training loop only moves as fast as the slowest stage that is currently on the critical path. Low GPU utilization with healthy hardware often means the GPUs are waiting for this supply chain.

Bandwidth anchors to remember:

- PCIe Gen4 x16 host-to-device bandwidth is on the order of `~32 GB/s`
- local NVMe is often `~3-7 GB/s` sequential throughput and far lower for random small reads
- network-attached storage usually adds `~1-5 ms` of per-read latency where local NVMe is often `~50-200 us`

## Control Flow / Architecture
### Input path
1. Dataset shards are read from storage.
2. Samples are parsed and transformed by workers.
3. Batches are assembled and prefetched.
4. Host memory hands data to the device.
5. The training loop consumes the batch.

### Main control knobs
- `num_workers`
- `prefetch_factor`
- `pin_memory`
- persistent workers
- on-the-fly versus offline tokenization

## Internal Mechanics
### Worker parallelism
More workers help only if:

- CPU and storage can keep up
- shared memory is sufficient
- per-sample work is actually parallelizable

Blindly increasing workers can just increase contention and memory use.

Capacity math matters:

- if `8` GPUs each need `~1 GB/s` of prepared input, the pipeline needs to sustain roughly `~8 GB/s` end to end
- if storage tops out below that, adding workers only moves the bottleneck around

### Pinned memory and prefetch
Pinned memory helps host-to-device transfers overlap more efficiently with compute. Prefetch depth smooths variability in sample preparation. Both are useful only if the rest of the pipeline is healthy enough to feed them.

### Offline versus online transforms
Online tokenization and packing buy flexibility. Offline preprocessing buys predictable latency. For long or expensive runs, moving heavy transforms offline is often the correct operational choice.

Decision boundary:

- local NVMe gives the best latency and most predictable throughput but limited capacity
- shared filesystems are a good middle ground when many hosts need the same dataset
- object-storage streaming is cheapest operationally, but it only works well when prefetch depth and buffering hide its higher latency

### Failure surfaces
Common real issues:

- worker deadlocks
- shared-memory exhaustion
- one slow shard or corrupted file
- tokenization hot spots
- PCIe feed limits after CPU work is already optimized

Operational signatures:

- GPU idle time above roughly `~20%` with healthy hardware usually means input starvation, not a GPU fault
- CPU pinned at `100%` on worker processes while GPUs wait means preprocessing is the bottleneck, not storage bandwidth

## Operational Relevance
- Input starvation wastes expensive GPU time silently.
- Input-pipeline observability is part of training reliability, not just performance tuning.
- Storage, CPU, and PCIe all belong in training-capacity planning.

## Debugging / Failure Scenarios
### Scenario: GPU utilization drops but no hardware error appears
Check whether `DataLoader.__next__()` time or batch-ready time increased. Use PyTorch Profiler to compare CPU-side dataloader gaps against CUDA kernel timelines.

### Scenario: increasing workers made the job worse
Check CPU saturation, shared-memory pressure, and storage contention.

### Scenario: training slows only on some shards
Check for corrupted, compressed, or badly imbalanced input shards.

## Observability
- dataloader wait time per step
- batch-ready latency
- worker health and restart count
- host-to-device copy time
- tokens/sec from storage through to GPU
- shared-memory or worker-timeout errors

First checks:

```bash
iostat -x 1
```

and a profiler trace that separates:

- `DataLoader.__next__()` wait
- CPU preprocessing time
- host-to-device copy time
- actual GPU kernel time

## References
- PyTorch data loading docs: https://docs.pytorch.org/docs/stable/data.html
- TorchData StatefulDataLoader docs: https://docs.pytorch.org/data/beta/torchdata.stateful_dataloader.html
- TorchTNT CUDA prefetcher docs: https://docs.pytorch.org/tnt/stable/utils/generated/torchtnt.utils.data.CudaDataPrefetcher.html

## Labs
- [data-loader-starvation-drill.md](labs/data-loader-starvation-drill.md)
- [mfu-roofline-lab.md](labs/mfu-roofline-lab.md)
