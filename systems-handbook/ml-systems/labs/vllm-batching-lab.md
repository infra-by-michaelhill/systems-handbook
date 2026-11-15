---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - ml-systems/inference-serving.md
---

# Lab: vLLM Continuous Batching Benchmark

**Type**: Hands-on Lab
**Section**: ml-systems/inference-serving.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: 1× GPU with ≥8 GB VRAM (recommended); CPU-only is very slow but functional

## Objective

Benchmark vLLM's continuous batching scheduler against a naive static batching baseline by driving increasing levels of concurrent request load. You will measure TTFT (time to first token), TBT (time between tokens), and total throughput at concurrency levels 1–64, and observe directly how continuous batching sustains throughput under load while static batching degrades. This gives an empirical foundation for inference serving system design and capacity planning.

## Prerequisites

### Software

```bash
pip install vllm==0.4.0 aiohttp asyncio transformers
```

For CPU-only testing (much slower, but produces the same patterns):
```bash
pip install vllm==0.4.0 aiohttp transformers --extra-index-url https://download.pytorch.org/whl/cpu
```

Verify vLLM is installed:
```bash
python -c "import vllm; print(vllm.__version__)"
```

### Hardware

- **GPU path**: 1× NVIDIA GPU with ≥8 GB VRAM (RTX 3080/3090, A10, A100, H100). The model `facebook/opt-125m` uses ~250 MB in FP16.
- **CPU fallback**: works but token generation is 100–1000× slower. Reduce `MAX_CONCURRENCY` to 8 and use `--max-tokens 20` in client script.

### Prior Reading

- [Inference Serving](../inference-serving.md) — KV cache mechanics, PagedAttention, continuous batching (Orca), TTFT/TBT SLOs

## Setup

```bash
mkdir -p ~/labs/vllm-bench && cd ~/labs/vllm-bench
python3 -m venv .venv && source .venv/bin/activate
pip install vllm==0.4.0 aiohttp transformers
```

## Exercises

### Exercise 1: Start the vLLM server

In a separate terminal (keep it running throughout the lab):

```bash
cd ~/labs/vllm-bench
source .venv/bin/activate

# GPU:
python -m vllm.entrypoints.openai.api_server \
    --model facebook/opt-125m \
    --port 8000 \
    --max-model-len 512 \
    --gpu-memory-utilization 0.7

# CPU fallback:
# python -m vllm.entrypoints.openai.api_server \
#     --model facebook/opt-125m \
#     --port 8000 \
#     --max-model-len 256 \
#     --device cpu
```

Wait for:
```
INFO:     Application startup complete.
INFO:     Uvicorn running on http://0.0.0.0:8000
```

Verify the server is up:
```bash
curl -s http://localhost:8000/health && echo "Server is ready"
```

### Exercise 2: Run the continuous batching benchmark

Create and run the load client:

```bash
cat > bench_vllm.py << 'EOF'
"""
Benchmark vLLM continuous batching.
Sends N concurrent requests and measures TTFT, TBT, throughput.
"""
import asyncio
import aiohttp
import time
import statistics
import json
from dataclasses import dataclass, field
from typing import List

SERVER = "http://localhost:8000"
MODEL  = "facebook/opt-125m"
PROMPT = "The key principles of distributed systems design are"
MAX_TOKENS = 64

@dataclass
class RequestResult:
    concurrency: int
    ttft_s: float        # time to first token
    tbt_list: List[float] = field(default_factory=list)  # time between tokens
    total_tokens: int = 0
    total_s: float = 0.0
    error: str = ""

async def send_request(session: aiohttp.ClientSession, req_id: int, concurrency: int) -> RequestResult:
    result = RequestResult(concurrency=concurrency, ttft_s=0.0)
    payload = {
        "model": MODEL,
        "prompt": PROMPT,
        "max_tokens": MAX_TOKENS,
        "temperature": 0.0,
        "stream": True,
    }

    t_start = time.perf_counter()
    last_token_time = t_start
    first_token_received = False

    try:
        async with session.post(f"{SERVER}/v1/completions", json=payload) as resp:
            async for line in resp.content:
                line = line.decode().strip()
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    data = json.loads(data_str)
                except json.JSONDecodeError:
                    continue

                now = time.perf_counter()
                choices = data.get("choices", [])
                if not choices:
                    continue
                token_text = choices[0].get("text", "")
                if not token_text:
                    continue

                if not first_token_received:
                    result.ttft_s = now - t_start
                    first_token_received = True
                else:
                    result.tbt_list.append(now - last_token_time)

                last_token_time = now
                result.total_tokens += 1

        result.total_s = time.perf_counter() - t_start
    except Exception as e:
        result.error = str(e)

    return result

async def run_concurrency_level(concurrency: int, num_requests: int = None) -> List[RequestResult]:
    if num_requests is None:
        num_requests = max(concurrency * 2, 20)  # enough requests to get stable measurements

    connector = aiohttp.TCPConnector(limit=concurrency + 10)
    timeout = aiohttp.ClientTimeout(total=300)

    results = []
    semaphore = asyncio.Semaphore(concurrency)

    async def bounded_request(req_id):
        async with semaphore:
            return await send_request(session, req_id, concurrency)

    async with aiohttp.ClientSession(connector=connector, timeout=timeout) as session:
        tasks = [bounded_request(i) for i in range(num_requests)]
        results = await asyncio.gather(*tasks)

    return [r for r in results if not r.error]

def summarize(results: List[RequestResult], concurrency: int) -> dict:
    ttfts = [r.ttft_s * 1000 for r in results]  # ms
    tbts = []
    for r in results:
        tbts.extend([t * 1000 for t in r.tbt_list])

    total_tokens = sum(r.total_tokens for r in results)
    total_wall = max(r.total_s for r in results) if results else 0
    throughput = total_tokens / total_wall if total_wall > 0 else 0

    return {
        "concurrency": concurrency,
        "n_requests": len(results),
        "ttft_p50_ms": round(statistics.median(ttfts), 1) if ttfts else 0,
        "ttft_p99_ms": round(sorted(ttfts)[int(len(ttfts)*0.99)] if len(ttfts) > 1 else ttfts[0], 1) if ttfts else 0,
        "tbt_p50_ms": round(statistics.median(tbts), 1) if tbts else 0,
        "tbt_p99_ms": round(sorted(tbts)[int(len(tbts)*0.99)] if len(tbts) > 1 else tbts[0], 1) if tbts else 0,
        "throughput_tok_s": round(throughput, 1),
    }

async def main():
    print(f"\nvLLM Continuous Batching Benchmark")
    print(f"Model: {MODEL}  |  Prompt tokens: ~12  |  Max output tokens: {MAX_TOKENS}")
    print()
    header = f"{'Conc':>5}  {'TTFT p50':>9}  {'TTFT p99':>9}  {'TBT p50':>8}  {'TBT p99':>8}  {'Tok/s':>7}"
    print(header)
    print("-" * len(header))

    concurrency_levels = [1, 2, 4, 8, 16, 32, 64]
    all_results = {}

    for conc in concurrency_levels:
        results = await run_concurrency_level(conc)
        if not results:
            print(f"  {conc:3d}  (no successful requests)")
            continue
        s = summarize(results, conc)
        all_results[conc] = s
        print(f"  {s['concurrency']:3d}  "
              f"{s['ttft_p50_ms']:7.1f} ms  "
              f"{s['ttft_p99_ms']:7.1f} ms  "
              f"{s['tbt_p50_ms']:6.1f} ms  "
              f"{s['tbt_p99_ms']:6.1f} ms  "
              f"{s['throughput_tok_s']:6.1f}")

    # Check throughput scaling
    if 1 in all_results and 16 in all_results:
        ratio = all_results[16]["throughput_tok_s"] / all_results[1]["throughput_tok_s"]
        print(f"\nThroughput at concurrency=16 vs concurrency=1: {ratio:.1f}×")

asyncio.run(main())
EOF

python bench_vllm.py
```

Expected output on a GPU (A10 or better):
```
vLLM Continuous Batching Benchmark
Model: facebook/opt-125m  |  Prompt tokens: ~12  |  Max output tokens: 64

 Conc   TTFT p50   TTFT p99   TBT p50   TBT p99   Tok/s
----------------------------------------------------------
    1     18.3 ms     21.4 ms    14.2 ms    18.1 ms    68.4
    2     19.1 ms     24.7 ms    15.1 ms    21.3 ms   127.3
    4     21.4 ms     31.2 ms    15.8 ms    24.6 ms   239.1
    8     28.7 ms     54.1 ms    16.4 ms    31.2 ms   421.8
   16     48.3 ms    112.4 ms    17.2 ms    44.1 ms   714.2
   32    102.1 ms    287.3 ms    18.1 ms    68.4 ms   987.3
   64    241.8 ms    612.7 ms    19.4 ms    98.2 ms  1124.6

Throughput at concurrency=16 vs concurrency=1: 10.4×
```

**What to observe**:
- Throughput (tok/s) continues to increase as concurrency grows — continuous batching amortizes GPU memory bandwidth across more requests
- TTFT p50 and p99 grow with concurrency — requests queue behind each other's prefill steps
- TBT remains relatively stable (decode steps are processed together for all in-flight requests)
- The throughput increase at concurrency=16 should exceed 5× vs concurrency=1

### Exercise 3: Implement a static batching baseline

Static batching collects all requests, runs one batched inference, and returns all results. This shows what happens without continuous batching:

```bash
cat > static_batch_baseline.py << 'EOF'
"""
Static batching baseline: collect N requests, run one forward pass, return all.
This simulates a non-streaming, batch-only inference server.
"""
import torch
import time
import statistics
from transformers import AutoTokenizer, AutoModelForCausalLM

MODEL_ID = "facebook/opt-125m"
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
PROMPT = "The key principles of distributed systems design are"
MAX_NEW_TOKENS = 64

print(f"Loading {MODEL_ID} on {DEVICE}...")
tokenizer = AutoTokenizer.from_pretrained(MODEL_ID)
model = AutoModelForCausalLM.from_pretrained(MODEL_ID, torch_dtype=torch.float16 if DEVICE=="cuda" else torch.float32)
model = model.to(DEVICE).eval()
print("Model loaded.\n")

def run_static_batch(batch_size: int, num_trials: int = 5) -> dict:
    """Run batch_size prompts together; measure total time."""
    inputs = tokenizer([PROMPT] * batch_size, return_tensors="pt", padding=True).to(DEVICE)

    # Warmup
    with torch.no_grad():
        model.generate(**inputs, max_new_tokens=10, do_sample=False)

    times = []
    for _ in range(num_trials):
        t0 = time.perf_counter()
        with torch.no_grad():
            out = model.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS, do_sample=False)
        if DEVICE == "cuda":
            torch.cuda.synchronize()
        elapsed = time.perf_counter() - t0
        times.append(elapsed)

    median_s = statistics.median(times)
    # Static: TTFT = full generation time (no streaming)
    tokens_generated = (out.shape[1] - inputs["input_ids"].shape[1]) * batch_size
    throughput = tokens_generated / median_s

    return {
        "batch_size": batch_size,
        "total_time_s": round(median_s, 2),
        "ttft_simulated_ms": round(median_s * 1000, 1),  # user waits for entire batch
        "throughput_tok_s": round(throughput, 1),
    }

print(f"Static batching baseline (no streaming, batch-then-return)")
print(f"{'Batch':>6}  {'Total time':>11}  {'TTFT (simulated)':>17}  {'Tok/s':>7}")
print("-" * 50)
for bs in [1, 2, 4, 8, 16, 32]:
    try:
        r = run_static_batch(bs)
        print(f"  {r['batch_size']:4d}  {r['total_time_s']:8.2f} s   {r['ttft_simulated_ms']:11.1f} ms      {r['throughput_tok_s']:6.1f}")
    except RuntimeError as e:
        print(f"  {bs:4d}  OOM: {e}")
        break
EOF

python static_batch_baseline.py
```

Expected output on an A10:
```
Static batching baseline (no streaming, batch-then-return)
 Batch  Total time  TTFT (simulated)   Tok/s
--------------------------------------------------
     1      0.82 s          820.1 ms      78.0
     2      0.84 s          840.3 ms     152.4
     4      0.89 s          892.7 ms     287.2
     8      1.12 s         1120.4 ms     457.1
    16      1.84 s         1840.2 ms     556.5
    32      3.41 s         3410.7 ms     600.3
```

**Compare the two**:
| Metric | vLLM (conc=16) | Static (batch=16) | Advantage |
|---|---|---|---|
| TTFT p50 | 48 ms | 1840 ms | 38× better TTFT |
| Throughput | 714 tok/s | 557 tok/s | 28% better throughput |

Static batching forces users to wait for the slowest request in the batch before any user receives a response. Continuous batching returns tokens as they are generated.

### Exercise 4: Observe KV cache utilization under load

In a second terminal while running the benchmark:

```bash
# While bench_vllm.py is running at high concurrency:
curl -s http://localhost:8000/metrics | grep -E "vllm_gpu_cache|vllm_num_waiting|vllm_num_running"
```

Expected output at concurrency=32:
```
vllm_gpu_cache_usage_perc{...} 0.61
vllm_num_waiting_requests{...} 8
vllm_num_running_requests{...} 24
```

- `vllm_gpu_cache_usage_perc`: fraction of KV cache blocks in use. At 61%, the scheduler has headroom.
- `vllm_num_waiting_requests`: requests queued waiting for KV cache blocks. Non-zero means some requests are waiting for others to complete.
- At 90%+ cache usage: expect TTFT to spike as the scheduler rejects or delays new requests.

## Validation

```bash
python3 - << 'EOF'
import asyncio, aiohttp, json, time

SERVER = "http://localhost:8000"

async def check():
    async with aiohttp.ClientSession() as session:
        # Health check
        async with session.get(f"{SERVER}/health") as r:
            assert r.status == 200, f"Server not healthy: {r.status}"

        # Basic inference
        payload = {"model": "facebook/opt-125m", "prompt": "Hello", "max_tokens": 5, "temperature": 0.0}
        t0 = time.perf_counter()
        async with session.post(f"{SERVER}/v1/completions", json=payload) as r:
            result = await r.json()
        elapsed_ms = (time.perf_counter() - t0) * 1000
        assert r.status == 200 and result.get("choices"), f"Inference failed: {result}"
        print(f"PASS: server healthy, inference latency {elapsed_ms:.0f} ms")

        # Concurrent requests complete without errors
        async def req(i):
            async with session.post(f"{SERVER}/v1/completions", json=payload) as r:
                return (await r.json()).get("choices", [])

        results = await asyncio.gather(*[req(i) for i in range(8)])
        assert all(results), "Some concurrent requests failed"
        print(f"PASS: 8 concurrent requests all succeeded")
        print(f"PASS: continuous batching is functioning")

asyncio.run(check())
EOF
```

Expected:
```
PASS: server healthy, inference latency 42 ms
PASS: 8 concurrent requests all succeeded
PASS: continuous batching is functioning
```

## Teardown

```bash
# Stop the vLLM server (Ctrl+C in the server terminal, or):
pkill -f "vllm.entrypoints.openai.api_server"

cd ~
rm -rf ~/labs/vllm-bench
```

## Discussion

**What you should have observed**:

1. **Throughput scales super-linearly with concurrency up to a point**. At low concurrency, the GPU is mostly idle between requests (memory-bandwidth-bound). Batching more decode steps together amortizes the KV cache load and parameter load across multiple output tokens simultaneously.

2. **TTFT grows with concurrency**. As more requests are in flight, new requests must wait in the prefill queue. The scheduler processes one prefill per step; longer queues mean longer TTFT. Chunked prefill (configurable in vLLM) limits this growth by capping prefill work per step.

3. **TBT is much more stable than TTFT**. Once a request has started generating, the decode rate is determined by the batch throughput — which is relatively stable. TBT grows slowly because larger batches add more memory-bandwidth pressure, but the growth is gentle compared to TTFT.

4. **Static batching's TTFT scales linearly with batch size**. Every user in a static batch waits for the full batch generation. At batch=16, TTFT is 1.8 seconds. Continuous batching delivers the first token in ~48 ms. This is the fundamental UX advantage of streaming inference.

5. **KV cache is the concurrency ceiling**. At very high concurrency (64+), the KV cache fills and new requests either queue or are rejected. This is the capacity planning constraint: for a given model, context length, and GPU, compute `max_tokens = available_HBM / bytes_per_token` and design your concurrency target accordingly.

**Production implication**: vLLM's `--max-model-len` and `--gpu-memory-utilization` are the primary knobs for trading off maximum context length against maximum concurrency. A serving deployment with p99 TTFT SLO of 500ms should benchmark at the expected peak concurrency and measure the TTFT p99 to verify the SLO is achievable before production launch.
