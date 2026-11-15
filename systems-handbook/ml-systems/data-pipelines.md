---
type: handbook
tier: advanced
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - ml-systems/foundations.md
---

# Data Pipelines for Training

## Key Questions
Questions this page equips you to answer:

1. How do you prove GPUs are input-starved (pipeline bottleneck) rather than compute/communication-limited?
2. A loss spike appears around step 50k. How do you trace it to a potentially corrupted sample and quarantine safely?
3. What tokenizer nondeterminism sources can break reproducibility across runs and clusters?
4. How large should shuffle buffers be in streaming datasets to avoid harmful ordering bias?
5. A DataLoader worker hangs silently after 10,000 steps. What are the causes and how do you detect it before training dies?
6. You are mixing data from five domains in a training run. Batch N has 80% of tokens from domain A. What sampling strategy prevents this?

## Mental Model

The data pipeline is the supply chain for training: its job is to deliver preprocessed, shuffled, correctly-formatted token batches to the GPU faster than the GPU consumes them.

When the pipeline is fast enough, GPUs are compute-bound. When it is too slow, GPUs block on `DataLoader.__next__()` — the training loop idles waiting for data. **Input starvation is invisible in GPU utilization metrics** because the GPU reports zero compute activity rather than "waiting," making it look idle rather than bottlenecked.

Key principle: **pipeline correctness is a training quality concern, not just a performance concern**. Data ordering bias, tokenizer bugs, and incorrect attention masking for packed sequences affect model quality in ways that may not be visible until evaluation.

Scale anchor:

- `1T` tokens stored as `2 bytes/token` is already about `~2 TB` of token data before metadata, indexes, or multiple derived formats
- pipeline decisions that duplicate or re-materialize that dataset are storage decisions, not just preprocessing decisions

## Control Flow / Architecture

### Pipeline stages
1. **Raw data access**: sharded files on distributed storage (S3, Lustre, HDFS). Each rank reads its assigned shards.
2. **Decoding**: bytes → text (UTF-8 decode, format parsing for JSONL/Parquet/Arrow).
3. **Tokenization**: text → token IDs using a trained tokenizer (BPE, SentencePiece, tiktoken).
4. **Filtering**: remove samples below quality threshold (length, perplexity filter, dedup hash check).
5. **Shuffling**: randomize order to prevent ordering artifacts.
6. **Packing**: concatenate token sequences up to context length to minimize padding waste.
7. **Batch assembly**: collate packed sequences into tensors with correct attention masks.
8. **Transfer**: pin memory → GPU via PCIe/NVLink.

### DataLoader multiprocessing model
PyTorch `DataLoader` with `num_workers=N` spawns N worker processes. Each worker:
1. Receives an index from the main process via a shared queue.
2. Executes `Dataset.__getitem__(index)` (tokenize, filter, pack).
3. Puts the result in an output queue.
4. Main process assembles the output into a batch and yields it.

The main training loop blocks on the output queue. If workers are slower than the training step, the queue is empty and training stalls.

Worker-count heuristic:

- `4-8` DataLoader workers per GPU is a common starting band when tokenization or parsing is still on the hot path
- too few workers leave GPUs waiting
- too many workers create context-switch, shm, and storage contention

## Internal Mechanics

### 1. Detecting GPU input starvation

The GPU is input-starved if it is waiting for data rather than computing. Indicators:

**PyTorch Profiler**: in the trace, look for `DataLoader.__next__` appearing on the CPU timeline while the GPU timeline shows idle. The gap between GPU kernel end and next kernel start is the data-fetch time.

**MFU vs theoretical MFU**: if measured MFU < 40% for a model that should achieve 50%+, and communication overhead is low, data pipeline is a candidate.

**Direct measurement**:
```python
import time
t0 = time.time()
batch = next(dataloader_iter)
t1 = time.time()
# If t1 - t0 > step_time * 0.05, the pipeline is the bottleneck
```

**Fix**: increase `num_workers`, use prefetch with `prefetch_factor`, move tokenization offline (pretokenize and store as `.bin` files), or switch to a streaming format with faster decoding (Parquet, Arrow, WebDataset tar).

### 2. Shuffle buffer sizing

Streaming datasets cannot load the full dataset into memory for a global shuffle. Instead, a shuffle buffer holds K examples; items are sampled from the buffer and replaced with new items from the stream.

**Statistical effect of buffer size**: with buffer size K and a dataset where domain A occupies fraction p:
- Consecutive run length from domain A ≈ `1 / (1 - p)` with random sampling.
- With K << N (total dataset size), local correlations persist in the window.

**Practical guidance**:
- For well-mixed data: buffer size ≥ 10,000 samples is usually sufficient.
- For data with long correlated runs (e.g., Wikipedia sorted by article, books sorted by author): buffer size ≥ 100,000.
- Pre-shuffle shards offline before streaming to reduce required buffer size.

**Hugging Face datasets**: `dataset.shuffle(buffer_size=K)` on `IterableDataset`. WebDataset: shuffle tar file order + `wds.shuffle(K)` within-tar.

Streaming tradeoff:

- streaming avoids duplicating multi-terabyte datasets to local disk
- but it commonly adds `~5-15%` CPU overhead in parsing, decoding, and data-motion work relative to pre-materialized local binary formats

### 3. Sequence packing and attention masking

**Packing**: concatenate multiple documents up to context length `L` to eliminate padding:
```
[doc_1_tokens][doc_2_tokens][doc_3_tokens...] → padded to L if needed
```

This is critical for throughput: padding wastes compute; packed sequences achieve near-100% token efficiency.

**Cross-document attention masking**: without masking, attention can attend across document boundaries. This leaks future document content into the representation of earlier documents and creates spurious dependencies. A packed sequence of 3 documents should use a block-diagonal attention mask:
```
Document 1 tokens: attend only to other document 1 tokens
Document 2 tokens: attend only to other document 2 tokens
Document 3 tokens: attend only to other document 3 tokens
```

**Implementation**: pass `attention_mask` as a 2D or 4D mask tensor, or use the `position_ids` trick (reset position IDs to 0 at each document boundary — FlashAttention uses this to implement document-local attention efficiently).

**Loss masking**: set labels to `-100` for padding tokens and for all tokens in earlier packed documents when training with causal language modeling loss. Only the last document in a packed sequence should contribute to loss if using left-pad packing.

### 4. Domain mixing

Training on multiple data sources (code, web, books, scientific papers) requires controlling the mixture ratio per batch.

**Interleaved sampling**: maintain one iterator per domain; sample from domain i with probability p_i at each step. Guarantees exact batch-level mixing. Requires all domain iterators to be alive simultaneously.

**Weighted shard sampling**: assign sampling probability to shards by domain; randomly select shards proportional to domain weight before shuffling. Approximate mixing; variance in short windows.

**Signs of domain imbalance**:
- Loss drops faster on one domain than others.
- Evaluation on minority-domain tasks degrades over training.
- Batch entropy (token diversity) is low if one domain dominates.

**Over-sampling small domains**: repeat data from small high-quality domains. Typical repetition rates: 2–5× for high-quality domains (books, curated web), 1× for large noisy domains.

### 5. Tokenizer correctness and nondeterminism

**Sources of tokenizer nondeterminism**:
- **BPE with dropout** (training-time augmentation): intentionally nondeterministic. Must be disabled for reproducibility.
- **SentencePiece with sampling**: `sample_encode` is stochastic; use `encode` for deterministic output.
- **Unicode normalization order**: ensure all text is NFC-normalized before tokenization; different normalization paths produce different token sequences.
- **Version mismatch**: tokenizer library updates may change the BPE merge ordering. Pin the tokenizer library version.
- **Special token handling**: inconsistent prepending of BOS or EOS tokens between training and inference causes length mismatches and performance degradation.

**Tokenizer validation**: tokenize a fixed test set, hash the output, compare across runs and machines. Any hash mismatch indicates nondeterminism.

### 6. Data quality signals

**Perplexity filtering**: score documents with a small reference model; discard high-perplexity outliers (garbled text, binary content, foreign language in wrong-language corpus).

**Length filtering**: discard sequences below minimum length (typically 64 tokens) and above maximum length (> context window before packing).

**Deduplication**: exact deduplication (hash of normalized content) and near-deduplication (MinHash LSH). Near-duplicate removal is critical — web-crawled data contains many copies of identical documents. Training on duplicates causes memorization and degrades generalization.

**Toxic content filtering**: rule-based or classifier-based; required for safety-critical training runs.

### 7. DataLoader reliability

**Silent DataLoader hangs**: worker processes can deadlock on Python file handles, CUDA context initialization in workers, or shared memory exhaustion.

Detection:
```python
# Set DataLoader timeout
loader = DataLoader(dataset, num_workers=N, timeout=120)
# Timeout will raise RuntimeError instead of hanging indefinitely
```

**SIGKILL of worker processes**: if a worker is killed by OOM killer, the main process receives `RuntimeError: DataLoader worker exited unexpectedly`. This often surfaces as an intermittent error after many hours. Root cause: workers leaking memory. Fix: reduce `num_workers` or enable `persistent_workers=False`.

**Shared memory (shm) exhaustion**: DataLoader uses `/dev/shm` for tensor transfer between workers and main process. Default `/dev/shm` size is often 64 MB; for large batches with many workers this exhausts quickly. Fix: increase shm size (`--shm-size` in Docker) or use `pin_memory=False`.

### 8. I/O throughput requirements

Required read throughput to feed a training run without starvation:

```
throughput_GB/s = (batch_size × seq_len × 2 bytes) / step_time_seconds
```

Example: batch=4M tokens, step_time=1s, tokens stored as uint16:
```
4e6 × 2 bytes / 1s = 8 MB/s
```

At this scale, even NFS can keep up. For large batch sizes with very short step times (optimized training):

Example: batch=16M tokens, step_time=0.2s:
```
16e6 × 2 bytes / 0.2s = 160 MB/s
```

Requires Lustre or NVMe-backed storage; single-node NFS at 100 MB/s would starve the pipeline.

**Pretokenization**: tokenize the entire dataset offline and store as binary token arrays (`.bin` files or Parquet with `int16` columns). Eliminates tokenizer overhead from the training hot path. I/O becomes a simple array read.

## Operational Relevance

- **Pretokenize offline** for any run longer than a few hours. Tokenizing on the fly wastes worker CPU and is a common source of bottlenecks.
- **Validate packing masks** on a small test run before scaling: inspect the attention mask tensor and confirm no cross-document attention.
- **Monitor batch domain distribution** per step: log token counts per domain tag; alert if any domain deviates more than 20% from target mix.
- **Set DataLoader timeouts**: prevent silent hangs from masquerading as slow training.
- **Checkpoint DataLoader state**: save `dataloader.state_dict()` if using a stateful streaming dataset; ensures exact resume without data repetition.

## Debugging / Failure Scenarios

### Scenario: Loss spike at step 50k suspected to be data corruption
1. Log sample hashes for batches near the spike. Each batch should have a reproducible hash given a fixed seed and data order.
2. Re-examine the batch at the spike step: decode token IDs back to text; look for garbled, empty, or binary content.
3. Check if the spike correlates with a shard boundary (start of a new shard file often contains different-quality content).
4. If a corrupted sample is identified: remove the shard or individual sample from the dataset; restart from the last clean checkpoint.
5. Add a perplexity filter to prevent similar corruption in future runs.

### Scenario: Training slower than expected, GPU utilization 65%
1. Profile one step with PyTorch Profiler: look for `DataLoader` stall on CPU timeline.
2. Check `num_workers`: if 0, all data loading is synchronous. Start at `num_workers = 4`.
3. Check `prefetch_factor`: default 2; increase to 4 for workloads with variable-length sample processing.
4. Move to pretokenized data if tokenization is the worker bottleneck.
5. Check storage I/O: `iostat -x 1` — if reads are hitting storage bandwidth limits, move to faster storage.

Common failure signature: GPU utilization dips in a repeating pattern every N steps because the prefetch queue empties, refills, and empties again. That is a pipeline pacing problem, not a GPU problem.

### Scenario: throughput drops after a data-pipeline change with the same model
- Suspect preprocessing moved from offline to inline, a shuffle buffer got smaller, or shard balance changed.
- Compare:
  - `DataLoader.__next__()` time before/after
  - worker CPU utilization
  - tokens/sec per storage source

### Scenario: Reproducibility breaks at 64 GPUs but not 8 GPUs
1. Check shard assignment: different world sizes produce different shard-to-rank assignments. The data each rank sees changes.
2. Check shuffle seed: if shuffle seed is derived from rank, the global order changes with world size.
3. Check packing: with different shard assignments, document boundaries fall at different positions, producing different packed sequences.
4. Verify DataLoader state is not saved — if resumed from an unrelated state, data order diverges.

## Observability

- **Data throughput**: tokens consumed per second by training; compare against expected batch/step rate.
- **DataLoader latency per step**: time spent in `DataLoader.__next__()` per training step; alert if > 5% of step time.
- **Domain distribution per batch**: token counts per domain tag; log mean and stddev over 100-step windows.
- **Worker process health**: check for silently exited workers before they cause hangs.
- **Sample dedup rate**: fraction of samples filtered by deduplication pass; sudden increase indicates data source quality change.
- **Tokenizer throughput**: tokens/second per worker; baseline once and alert on regression.

## References
- Krell et al. "Efficient Sequence Packing without Cross-contamination: Accelerating Large Language Models without Impacting Performance". 2022.
- WebDataset documentation (github.com/webdataset/webdataset).
- Lee et al. "Deduplicating Training Data Makes Language Models Better". ACL 2022.
- Gao et al. "The Pile: An 800GB Dataset of Diverse Text for Language Modeling". 2021.
- PyTorch DataLoader documentation and multiprocessing best practices.
- Hugging Face `datasets` documentation: streaming and iterable datasets.

## Labs
- [checkpoint-recovery-drill.md](labs/checkpoint-recovery-drill.md)
- [ddp-fsdp-memory-lab.md](labs/ddp-fsdp-memory-lab.md)
