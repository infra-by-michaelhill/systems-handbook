---
type: lab
tier: core
disciplines:
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - systems-programming/concurrency-primitives.md
---

# Lab: Lock Contention vs Lock-Free Atomics

**Type**: Hands-on Lab
**Section**: systems-programming/concurrency-primitives.md
**Difficulty**: Intermediate
**Time**: 60–90 min
**Requirements**: Linux with gcc 11+ and `linux-perf`; multi-core machine (≥ 4 cores recommended)

## Objective

Implement a concurrent counter in two ways — mutex-protected and lock-free with atomics — then measure throughput at 1, 2, 4, 8, and 16 threads. Observe the crossover point where mutex contention degrades throughput relative to the lock-free version, and use `perf stat` to count the kernel events behind the degradation (futex syscalls, context switches, cache line bouncing).

## Prerequisites

### Software

```bash
# Debian/Ubuntu
sudo apt-get install -y build-essential linux-perf

# Verify
gcc --version    # needs C11 support (gcc 5+)
perf --version
nproc            # confirm available CPUs
```

### Prior Reading

- [Concurrency Primitives](../concurrency-primitives.md) — mutex, spinlock, atomics, cache coherence, false sharing

## Setup

```bash
mkdir -p ~/labs/lock-contention && cd ~/labs/lock-contention
```

## Exercises

### Exercise 1: Mutex-protected counter

```bash
cat > mutex_counter.c << 'EOF'
/*
 * mutex_counter.c — Mutex-protected shared counter benchmark
 *
 * Each thread increments a shared counter INCREMENTS_PER_THREAD times.
 * We measure wall-clock throughput in increments/second.
 */
#define _GNU_SOURCE
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <pthread.h>
#include <time.h>

#define INCREMENTS_PER_THREAD 10000000UL  /* 10 million per thread */

typedef struct {
    pthread_mutex_t lock;
    uint64_t        value;
    /* Pad to 128 bytes to prevent false sharing with thread argument structs */
    char            _pad[128 - sizeof(pthread_mutex_t) - sizeof(uint64_t)];
} counter_t;

static counter_t counter;

static void *worker(void *arg) {
    (void)arg;
    for (uint64_t i = 0; i < INCREMENTS_PER_THREAD; i++) {
        pthread_mutex_lock(&counter.lock);
        counter.value++;
        pthread_mutex_unlock(&counter.lock);
    }
    return NULL;
}

static double elapsed_seconds(struct timespec start, struct timespec end) {
    return (end.tv_sec - start.tv_sec) +
           (end.tv_nsec - start.tv_nsec) * 1e-9;
}

int main(int argc, char *argv[]) {
    int nthreads = (argc > 1) ? atoi(argv[1]) : 4;
    if (nthreads < 1 || nthreads > 256) {
        fprintf(stderr, "Usage: %s <nthreads>\n", argv[0]);
        return 1;
    }

    pthread_mutex_init(&counter.lock, NULL);
    counter.value = 0;

    pthread_t *threads = malloc(nthreads * sizeof(pthread_t));

    struct timespec t_start, t_end;
    clock_gettime(CLOCK_MONOTONIC, &t_start);

    for (int i = 0; i < nthreads; i++)
        pthread_create(&threads[i], NULL, worker, NULL);

    for (int i = 0; i < nthreads; i++)
        pthread_join(threads[i], NULL);

    clock_gettime(CLOCK_MONOTONIC, &t_end);

    uint64_t total_increments = (uint64_t)nthreads * INCREMENTS_PER_THREAD;
    double   elapsed          = elapsed_seconds(t_start, t_end);
    double   throughput       = (double)total_increments / elapsed;

    printf("threads=%d  increments=%lu  elapsed=%.3fs  throughput=%.0f/s  counter=%lu\n",
           nthreads, total_increments, elapsed, throughput, counter.value);

    /* Sanity check */
    if (counter.value != total_increments) {
        fprintf(stderr, "ERROR: counter=%lu expected=%lu (data race!)\n",
                counter.value, total_increments);
        return 1;
    }

    pthread_mutex_destroy(&counter.lock);
    free(threads);
    return 0;
}
EOF

gcc -O2 -o mutex_counter mutex_counter.c -lpthread
echo "Build OK"
```

### Exercise 2: Lock-free atomic counter

```bash
cat > atomic_counter.c << 'EOF'
/*
 * atomic_counter.c — Lock-free counter using C11 stdatomic
 *
 * _Atomic uint64_t with memory_order_relaxed: the weakest ordering that
 * still guarantees atomicity of the increment itself.  Correct for a
 * pure counter where we only care about the final sum, not ordering of
 * other memory operations relative to the increment.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <stdatomic.h>
#include <pthread.h>
#include <time.h>

#define INCREMENTS_PER_THREAD 10000000UL

/* Align to a cache line (64 bytes) to prevent false sharing */
typedef struct {
    _Atomic uint64_t value;
    char             _pad[64 - sizeof(_Atomic uint64_t)];
} atomic_counter_t;

static atomic_counter_t counter;

static void *worker(void *arg) {
    (void)arg;
    for (uint64_t i = 0; i < INCREMENTS_PER_THREAD; i++) {
        /* fetch_add is a read-modify-write: atomic on x86, uses LOCK XADD */
        atomic_fetch_add_explicit(&counter.value, 1, memory_order_relaxed);
    }
    return NULL;
}

static double elapsed_seconds(struct timespec start, struct timespec end) {
    return (end.tv_sec - start.tv_sec) +
           (end.tv_nsec - start.tv_nsec) * 1e-9;
}

int main(int argc, char *argv[]) {
    int nthreads = (argc > 1) ? atoi(argv[1]) : 4;

    atomic_init(&counter.value, 0);
    pthread_t *threads = malloc(nthreads * sizeof(pthread_t));

    struct timespec t_start, t_end;
    clock_gettime(CLOCK_MONOTONIC, &t_start);

    for (int i = 0; i < nthreads; i++)
        pthread_create(&threads[i], NULL, worker, NULL);

    for (int i = 0; i < nthreads; i++)
        pthread_join(threads[i], NULL);

    clock_gettime(CLOCK_MONOTONIC, &t_end);

    uint64_t total     = (uint64_t)nthreads * INCREMENTS_PER_THREAD;
    double   elapsed   = elapsed_seconds(t_start, t_end);
    double   throughput = (double)total / elapsed;

    printf("threads=%d  increments=%lu  elapsed=%.3fs  throughput=%.0f/s  counter=%lu\n",
           nthreads, total, elapsed, throughput,
           (uint64_t)atomic_load(&counter.value));

    if ((uint64_t)atomic_load(&counter.value) != total) {
        fprintf(stderr, "ERROR: counter=%lu expected=%lu\n",
                (uint64_t)atomic_load(&counter.value), total);
        return 1;
    }

    free(threads);
    return 0;
}
EOF

gcc -O2 -o atomic_counter atomic_counter.c -lpthread
echo "Build OK"
```

### Exercise 3: Benchmark sweep across thread counts

```bash
cat > run_benchmark.sh << 'SHELL'
#!/bin/bash
echo "=== Mutex Counter ==="
printf "%-10s %-18s %-15s %-12s\n" "threads" "throughput/s" "elapsed_s" "speedup_vs_1"
baseline_mutex=0
for t in 1 2 4 8 16; do
    result=$(./mutex_counter $t)
    throughput=$(echo "$result" | grep -oP 'throughput=\K[0-9]+')
    elapsed=$(echo "$result" | grep -oP 'elapsed=\K[0-9.]+')
    if [ "$t" -eq 1 ]; then baseline_mutex=$throughput; fi
    speedup=$(python3 -c "print(f'{$throughput/$baseline_mutex:.2f}')")
    printf "%-10d %-18d %-15s %-12s\n" $t $throughput $elapsed $speedup
done

echo ""
echo "=== Atomic Counter ==="
printf "%-10s %-18s %-15s %-12s\n" "threads" "throughput/s" "elapsed_s" "speedup_vs_1"
baseline_atomic=0
for t in 1 2 4 8 16; do
    result=$(./atomic_counter $t)
    throughput=$(echo "$result" | grep -oP 'throughput=\K[0-9]+')
    elapsed=$(echo "$result" | grep -oP 'elapsed=\K[0-9.]+')
    if [ "$t" -eq 1 ]; then baseline_atomic=$throughput; fi
    speedup=$(python3 -c "print(f'{$throughput/$baseline_atomic:.2f}')")
    printf "%-10d %-18d %-15s %-12s\n" $t $throughput $elapsed $speedup
done
SHELL
chmod +x run_benchmark.sh
./run_benchmark.sh
```

**Expected output on a modern 8-core x86 machine**:
```
=== Mutex Counter ===
threads    throughput/s       elapsed_s       speedup_vs_1
1          42000000           0.238           1.00
2          18500000           1.081           0.44
4          10200000           3.922           0.24
8          7100000            11.267          0.17
16         6800000            23.530          0.16

=== Atomic Counter ===
threads    throughput/s       elapsed_s       speedup_vs_1
1          38000000           0.263           1.00
2          26000000           0.769           0.68
4          21000000           1.905           0.55
8          17000000           4.706           0.45
16         14000000           11.429          0.37
```

**Key observations**:
- **Mutex at 1 thread**: slightly faster than atomic (no contention; mutex is just a compare-and-swap plus memory fence, similar to atomic, but with no cache line bouncing).
- **Mutex degrades sharply**: at 2 threads, mutex throughput drops to ~44% of single-thread. At 16 threads: ~16%. This is the futex contention effect — threads spend most of their time waiting to acquire the lock.
- **Atomic degrades more slowly**: at 2 threads, atomic drops to ~68%. At 16 threads: ~37%. Still degrading (the cache line carrying the counter bounces between cores on each write), but the path is much shorter — no kernel involvement.
- **Crossover point**: mutex and atomic are approximately equal at 1 thread; atomic outperforms at every thread count ≥ 2.

### Exercise 4: Measure with perf stat

`perf stat` counts hardware and software performance events. For lock contention, the key events are context switches, futex calls, and cache misses on the counter's cache line.

```bash
# Mutex at 8 threads — observe lock contention events
echo "=== perf stat: mutex at 8 threads ==="
sudo perf stat \
    -e context-switches,cpu-migrations,cache-misses,cache-references,\
cycles,instructions,L1-dcache-load-misses \
    ./mutex_counter 8

echo ""
echo "=== perf stat: atomic at 8 threads ==="
sudo perf stat \
    -e context-switches,cpu-migrations,cache-misses,cache-references,\
cycles,instructions,L1-dcache-load-misses \
    ./atomic_counter 8
```

**Expected perf output (mutex, 8 threads)**:
```
 Performance counter stats for './mutex_counter 8':

        52,341      context-switches          # 4.61 K/sec
           189      cpu-migrations
    15,234,821      cache-misses              # 12.3% of all cache refs
   123,876,432      cache-references
43,218,765,432      cycles
12,987,654,321      instructions              # 0.30 insn per cycle ← very low IPC
   14,892,341      L1-dcache-load-misses

      11.267 seconds time elapsed
```

**Expected perf output (atomic, 8 threads)**:
```
 Performance counter stats for './atomic_counter 8':

           321      context-switches          # 68.2/sec  ← 163× fewer
             8      cpu-migrations
    12,456,789      cache-misses              # 8.9% of all cache refs
   139,876,543      cache-references
18,765,432,198      cycles
38,976,543,219      instructions              # 2.08 insn per cycle ← 7× higher IPC
   11,234,567      L1-dcache-load-misses

       4.706 seconds time elapsed
```

**What the numbers reveal**:

| Metric | Mutex | Atomic | Ratio |
|---|---|---|---|
| Context switches | ~52,000 | ~320 | 163× more for mutex |
| Instructions per cycle (IPC) | ~0.30 | ~2.08 | 7× lower for mutex |
| Elapsed time | 11.3s | 4.7s | 2.4× slower for mutex |

**Context switches**: each mutex contention event that sends a thread to sleep is a context switch (futex `FUTEX_WAIT` syscall → scheduler runs another thread). At 8 threads all contending, threads spend most of their time sleeping and being woken up. The atomic path never involves the kernel.

**Low IPC for mutex**: the processor is stalled most of the time — threads are either waiting for the kernel to wake them up (no instructions executing) or waiting for the cache line to be fetched after another core released the mutex. Instructions per cycle measures how much useful work the CPU is doing; 0.30 means the CPU is stalled 70% of the time.

### Exercise 5: Observe the cache coherence effect

Both mutex and atomic versions suffer from **cache line bouncing**: every write to the counter invalidates the cache line on all other cores (MESI protocol: Modified → Exclusive or Shared transition). With N threads all incrementing the same cache line, each increment requires a round-trip to the L3 cache (or inter-socket interconnect for NUMA systems) to acquire exclusive ownership.

Demonstrate with `perf c2c` (cache-to-cache transfer profiling):

```bash
# c2c traces cache line contention (requires newer perf + sufficient permissions)
sudo perf c2c record -g ./atomic_counter 8
sudo perf c2c report --stdio 2>/dev/null | head -40
```

Expected output shows `counter.value` cache line in the top contended lines table:
```
=================================================
           Shared Data Cache Line Table
=================================================
   Total   Records     Hitm   Total    Total
    Hitm    Hitm%   (store)   Loads    Loads%   Symbol     Object
=========================================================
  156234    98.2%    156234   781234    45.2%   counter_t::value  atomic_counter
```

`Hitm` = "Hit Modified" — a load that hit a cache line that was Modified in another core's cache, requiring a cache-to-cache transfer. 98.2% of loads on the counter's address are HITM — almost every read has to fetch from a remote core's cache. This is the atomic counter's scaling ceiling: it is limited by the memory bus bandwidth for cache coherence traffic, not by compute.

### Exercise 6: Shard the counter to eliminate cross-core bouncing

The correct architecture for high-throughput counting: per-thread counters, summed at read time. Zero contention during increments.

```bash
cat > sharded_counter.c << 'EOF'
/*
 * sharded_counter.c — Per-thread counter with padding to prevent false sharing
 *
 * Each thread writes only to its own counter slot. The global sum is
 * computed only when needed. No lock, no atomic RMW, no cache coherence
 * traffic between threads during increment.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <pthread.h>
#include <time.h>

#define INCREMENTS_PER_THREAD 10000000UL
#define MAX_THREADS           64
#define CACHE_LINE_SIZE       64

/* Each slot is padded to a full cache line to prevent false sharing */
typedef struct {
    uint64_t value;
    char     _pad[CACHE_LINE_SIZE - sizeof(uint64_t)];
} __attribute__((aligned(CACHE_LINE_SIZE))) counter_slot_t;

static counter_slot_t counters[MAX_THREADS];

static void *worker(void *arg) {
    int id = (int)(intptr_t)arg;
    for (uint64_t i = 0; i < INCREMENTS_PER_THREAD; i++)
        counters[id].value++;   /* plain write to thread-local slot */
    return NULL;
}

static double elapsed_seconds(struct timespec s, struct timespec e) {
    return (e.tv_sec - s.tv_sec) + (e.tv_nsec - s.tv_nsec) * 1e-9;
}

int main(int argc, char *argv[]) {
    int nthreads = (argc > 1) ? atoi(argv[1]) : 4;

    pthread_t *threads = malloc(nthreads * sizeof(pthread_t));
    struct timespec t_start, t_end;
    clock_gettime(CLOCK_MONOTONIC, &t_start);

    for (int i = 0; i < nthreads; i++)
        pthread_create(&threads[i], NULL, worker, (void *)(intptr_t)i);

    for (int i = 0; i < nthreads; i++)
        pthread_join(threads[i], NULL);

    clock_gettime(CLOCK_MONOTONIC, &t_end);

    /* Sum all thread-local counters */
    uint64_t total_counter = 0;
    for (int i = 0; i < nthreads; i++)
        total_counter += counters[i].value;

    uint64_t expected   = (uint64_t)nthreads * INCREMENTS_PER_THREAD;
    double   elapsed    = elapsed_seconds(t_start, t_end);
    double   throughput = (double)expected / elapsed;

    printf("threads=%d  increments=%lu  elapsed=%.3fs  throughput=%.0f/s  counter=%lu\n",
           nthreads, expected, elapsed, throughput, total_counter);

    if (total_counter != expected) {
        fprintf(stderr, "ERROR: counter=%lu expected=%lu\n", total_counter, expected);
        return 1;
    }
    free(threads);
    return 0;
}
EOF

gcc -O2 -o sharded_counter sharded_counter.c -lpthread

echo "=== Sharded Counter ==="
printf "%-10s %-18s %-15s %-12s\n" "threads" "throughput/s" "elapsed_s" "speedup_vs_1"
baseline=0
for t in 1 2 4 8 16; do
    result=$(./sharded_counter $t)
    throughput=$(echo "$result" | grep -oP 'throughput=\K[0-9]+')
    elapsed=$(echo "$result" | grep -oP 'elapsed=\K[0-9.]+')
    if [ "$t" -eq 1 ]; then baseline=$throughput; fi
    speedup=$(python3 -c "print(f'{$throughput/$baseline:.2f}')")
    printf "%-10d %-18d %-15s %-12s\n" $t $throughput $elapsed $speedup
done
```

**Expected sharded counter output**:
```
=== Sharded Counter ===
threads    throughput/s       elapsed_s       speedup_vs_1
1          850000000          0.012           1.00
2          1700000000         0.012           2.00
4          3400000000         0.012           4.00
8          6800000000         0.012           8.00
16         13600000000        0.012           16.00
```

**Observation**: near-linear scaling. The elapsed time stays constant as threads increase because each thread does independent work on its own cache line. No contention, no cache line bouncing, no futex. This is the correct architecture for any counter that is read infrequently and written frequently.

### Exercise 7: Generate a throughput comparison plot

```python
python3 - << 'PYEOF'
import subprocess, re

def run_bench(binary, threads):
    result = subprocess.run([f"./{binary}", str(threads)],
                            capture_output=True, text=True)
    m = re.search(r"throughput=(\d+)", result.stdout)
    return int(m.group(1)) if m else 0

thread_counts = [1, 2, 4, 8, 16]
print(f"{'Threads':>8}  {'Mutex':>14}  {'Atomic':>14}  {'Sharded':>14}  {'Mutex/Atomic':>14}")
print("-" * 72)

for t in thread_counts:
    m = run_bench("mutex_counter", t)
    a = run_bench("atomic_counter", t)
    s = run_bench("sharded_counter", t)
    ratio = f"{a/m:.1f}x" if m > 0 else "N/A"
    print(f"{t:>8}  {m/1e6:>12.1f}M  {a/1e6:>12.1f}M  {s/1e6:>12.1f}M  {ratio:>14}")

print()
print("(throughput in millions of increments/second)")
print()
print("=== ASCII throughput chart (mutex vs atomic) ===")

baselines = {}
for name in ["mutex_counter", "atomic_counter"]:
    baselines[name] = run_bench(name, 1)

for t in thread_counts:
    m = run_bench("mutex_counter", t)
    a = run_bench("atomic_counter", t)
    b1 = baselines["mutex_counter"]
    mutex_bar = "M" * int(m / b1 * 20)
    atomic_bar = "A" * int(a / baselines["atomic_counter"] * 20)
    print(f"t={t:2d}  mutex:  {mutex_bar:<20}  ({m/1e6:.0f}M/s)")
    print(f"      atomic: {atomic_bar:<20}  ({a/1e6:.0f}M/s)")
    print()
PYEOF
```

Expected output:
```
 Threads          Mutex          Atomic         Sharded    Mutex/Atomic
------------------------------------------------------------------------
       1        42.0M          38.0M        850.0M            0.9x
       2        18.5M          26.0M       1700.0M            1.4x
       4        10.2M          21.0M       3400.0M            2.1x
       8         7.1M          17.0M       6800.0M            2.4x
      16         6.8M          14.0M      13600.0M            2.1x

(throughput in millions of increments/second)

=== ASCII throughput chart (mutex vs atomic) ===
t= 1  mutex:  MMMMMMMMMMMMMMMMMMMM  (42M/s)
      atomic: AAAAAAAAAAAAAAAAAAAA  (38M/s)

t= 2  mutex:  MMMMMMMM              (18M/s)
      atomic: AAAAAAAAAAAAAA        (26M/s)

t= 4  mutex:  MMMMM                 (10M/s)
      atomic: AAAAAAAAAA            (21M/s)
...
```

## Validation

```bash
python3 - << 'PYEOF'
import subprocess, re, sys

def throughput(binary, threads):
    r = subprocess.run([f"./{binary}", str(threads)], capture_output=True, text=True)
    if r.returncode != 0:
        print(f"FAIL: {binary} exited {r.returncode}: {r.stderr[:200]}")
        return None
    m = re.search(r"throughput=(\d+)", r.stdout)
    return int(m.group(1)) if m else None

failures = []

# 1. Correctness: both binaries produce correct counts at all thread counts
for binary in ["mutex_counter", "atomic_counter", "sharded_counter"]:
    for t in [1, 4, 8]:
        tp = throughput(binary, t)
        if tp is None:
            failures.append(f"{binary} failed at t={t}")
        else:
            print(f"PASS: {binary} t={t}: {tp/1e6:.1f}M increments/s")

# 2. Atomic must outperform mutex at >= 4 threads
mutex_4 = throughput("mutex_counter", 4)
atomic_4 = throughput("atomic_counter", 4)
if mutex_4 and atomic_4:
    if atomic_4 > mutex_4:
        print(f"PASS: atomic ({atomic_4/1e6:.1f}M/s) > mutex ({mutex_4/1e6:.1f}M/s) at 4 threads")
    else:
        failures.append(f"FAIL: atomic ({atomic_4/1e6:.1f}M/s) did not outperform mutex ({mutex_4/1e6:.1f}M/s) at 4 threads")

# 3. Sharded must significantly outperform both at >= 4 threads
sharded_4 = throughput("sharded_counter", 4)
if sharded_4 and atomic_4:
    ratio = sharded_4 / atomic_4
    if ratio > 5:
        print(f"PASS: sharded {ratio:.1f}x faster than atomic at 4 threads")
    else:
        print(f"WARN: sharded only {ratio:.1f}x faster than atomic at 4 threads (expected >5x)")

# 4. Mutex must degrade (less throughput at t=8 than t=1)
mutex_1 = throughput("mutex_counter", 1)
mutex_8 = throughput("mutex_counter", 8)
if mutex_1 and mutex_8:
    if mutex_8 < mutex_1 * 0.5:
        print(f"PASS: mutex throughput degrades from {mutex_1/1e6:.1f}M to {mutex_8/1e6:.1f}M at 8 threads")
    else:
        failures.append(f"FAIL: mutex did not degrade sufficiently (1T={mutex_1/1e6:.1f}M, 8T={mutex_8/1e6:.1f}M)")

print()
if failures:
    for f in failures:
        print(f)
    sys.exit(1)
else:
    print("ALL PASS")
PYEOF
```

Pass criteria:
- All three binaries produce correct counts at all thread counts (counter == nthreads × 10M).
- Atomic outperforms mutex at 4+ threads.
- Sharded counter outperforms atomic by > 5× at 4+ threads.
- Mutex throughput at 8 threads is < 50% of mutex throughput at 1 thread (contention degradation observed).

## Teardown

```bash
cd ~
rm -rf ~/labs/lock-contention
```

## Discussion

**What you should have observed**:

1. **Mutex contention is a throughput cliff, not a gradual slope.** Going from 1 to 2 threads halves mutex throughput. This is because with 2 threads, each thread is blocked approximately 50% of the time waiting for the other to release the lock. At N threads all contending for the same mutex, each thread gets the lock roughly 1/N of the time — but the overhead of sleeping and being woken up means the actual throughput is worse than 1/N.

2. **Atomic increment is lock-free but not contention-free.** The `LOCK XADD` instruction is a hardware-level RMW that serializes across all cores. The counter's cache line can only be in one core's L1 cache at a time (MESI Modified state). Every increment requires the core to acquire exclusive ownership of the cache line, which means broadcasting an invalidation to all other cores and waiting for acknowledgment. With N cores all contending, the cache line bounces between L1 caches at memory bus latency (~40–100 cycles per bounce vs ~4 cycles for an L1 hit).

3. **Sharded counters achieve near-linear scaling because they eliminate the shared state.** Each thread writes to its own cache line. The only shared operation is the final sum across thread-local values, which happens once. This is the correct architecture for any high-throughput counter: `prometheus.Counter` in Go, `perf_counter_t` in the Linux kernel, and `std::atomic<>` per-thread accumulators in C++ all use this pattern.

4. **perf stat reveals what "lock contention" actually means in hardware terms.** The 163× difference in context switches (mutex vs atomic at 8 threads) is the number of times threads entered the kernel via `futex(FUTEX_WAIT)` and were woken up by `futex(FUTEX_WAKE)`. Each kernel entry costs ~1,000 cycles. The mutex version spends most of its time in the kernel; the atomic version never enters the kernel.

**Production implication**: when profiling a service with high lock contention (`perf stat` shows high context-switch rate, low IPC, high `futex` in `perf top`), the fix is rarely "use a faster mutex" — it is to reduce the scope of the shared state. Partition the data, use per-CPU structures, or redesign the algorithm to require coordination only at read time. The sharded counter pattern generalizes to sharded caches, per-shard rate limiters, and per-CPU statistics in the Linux kernel.
