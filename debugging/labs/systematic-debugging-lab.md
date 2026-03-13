---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - debugging/methodology.md
---

# Lab: Systematic Debugging with the USE Method

**Type**: Hands-on Lab
**Section**: debugging/methodology.md
**Difficulty**: Intermediate
**Time**: 45–60 min
**Requirements**: Linux system (native or WSL2); standard tools: `vmstat`, `perf`, `strace`, `iostat`, `iotop`, `lsof`, `free`, `ss`

## Objective

Apply the USE method (Utilization, Saturation, Errors) to a deliberately degraded system running three simultaneous problems: CPU exhaustion, a memory leak, and random I/O saturation. You will work through each resource class in sequence — CPU, memory, disk — using the right tool at each layer, identify the root cause of each bottleneck, and produce a structured findings writeup. The goal is to build the habit of systematic resource enumeration rather than jumping to assumptions.

## Prerequisites

### Software

```bash
# Debian/Ubuntu
sudo apt-get install -y linux-perf sysstat iotop strace lsof procps

# Verify
perf stat ls 2>/dev/null && echo "perf OK"
iostat -x 1 1 >/dev/null && echo "sysstat OK"
iotop --version 2>/dev/null && echo "iotop OK"
```

If `perf` is unavailable (container or restricted kernel), use `top -H` and `/proc/PID/stat` as substitutes — the lab notes alternatives where needed.

### Hardware

Any Linux system with ≥2 CPU cores and ≥2 GB RAM. No GPU required.

### Prior Reading

- [Debugging Methodology](../methodology.md) — USE method, systematic hypothesis elimination

## Setup

Create the deliberately broken program:

```bash
mkdir -p ~/labs/use-method && cd ~/labs/use-method

cat > broken_system.py << 'EOF'
"""
Deliberately broken program for USE method lab.
Exhibits: CPU exhaustion, memory leak, random I/O saturation.
"""
import threading, time, os, random, tempfile

TMPDIR = tempfile.mkdtemp(prefix="use_lab_")
leaked_memory = []

def cpu_hog():
    """Burn 100% of one CPU core in a tight loop."""
    x = 0
    while True:
        x = (x * 7 + 13) % 1000003  # tight arithmetic loop

def memory_leak():
    """Allocate ~10 MB per second and never free it."""
    while True:
        chunk = bytearray(10 * 1024 * 1024)  # 10 MB
        leaked_memory.append(chunk)           # never released
        time.sleep(1)

def io_hammerer():
    """Perform random 4K writes to many files — saturates disk I/O."""
    files = [os.path.join(TMPDIR, f"data_{i}.bin") for i in range(20)]
    handles = [open(f, "wb") for f in files]
    buf = os.urandom(4096)
    while True:
        fh = random.choice(handles)
        fh.write(buf)
        fh.flush()
        os.fsync(fh.fileno())  # force to disk — no buffering

if __name__ == "__main__":
    print(f"PID: {os.getpid()}")
    print(f"Temp dir: {TMPDIR}")
    print("Starting: cpu_hog + memory_leak + io_hammerer")
    print("Press Ctrl+C to stop.\n")

    threading.Thread(target=cpu_hog,     daemon=True).start()
    threading.Thread(target=memory_leak, daemon=True).start()
    threading.Thread(target=io_hammerer, daemon=True).start()

    while True:
        rss = sum(len(b) for b in leaked_memory)
        print(f"Leaked memory: {rss / 1024**2:.0f} MB  |  time={time.strftime('%H:%M:%S')}")
        time.sleep(5)
EOF
```

Start the program in a separate terminal and note its PID:

```bash
# Terminal 1: run the broken system
python3 broken_system.py
```

```
PID: 98765
Temp dir: /tmp/use_lab_abc123
Starting: cpu_hog + memory_leak + io_hammerer
Press Ctrl+C to stop.

Leaked memory: 10 MB  |  time=14:01:05
Leaked memory: 20 MB  |  time=14:01:10
```

Set the PID variable in your diagnosis terminal:

```bash
# Terminal 2: diagnosis terminal
export TARGET_PID=98765   # replace with actual PID from above
```

## Exercises

### Exercise 1: CPU — Utilization and Saturation

The USE method starts with the most impactful resource. Begin with CPU.

**Step 1a: Check overall CPU utilization**

```bash
vmstat 1 5
```

Expected output:
```
procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st
 2  1      0 1823456  45678 987654    0    0     0  4821  387  234 98  1  0  1  0
 2  1      0 1723456  45678 987654    0    0     0  4912  401  241 99  1  0  0  0
```

**What to read**:
- `us` (user CPU): 98–99% → a user-space process is pegging CPU
- `r` (run queue): 2 → there are 2 runnable processes; one is likely waiting behind the CPU hog
- `wa` (I/O wait): 0–1% → some I/O but CPU isn't waiting on it yet (I/O is async at this point)
- `bo` (blocks out): 4800+ blocks/sec → significant write activity

**Diagnosis so far**: CPU utilization is saturated. One core is fully consumed by user-space code.

**Step 1b: Identify the CPU-consuming thread**

```bash
top -H -p $TARGET_PID
```

Expected:
```
  PID USER      PR  NI    VIRT    RES    SHR S %CPU  %MEM     TIME+ COMMAND
98767 user      20   0  123456  45678   4567 R 99.7   2.3   1:23.45 python3  ← cpu_hog thread
98768 user      20   0  123456  45678   4567 S  0.1   2.3   0:00.12 python3  ← memory_leak
98769 user      20   0  123456  45678   4567 D  0.4   2.3   0:00.34 python3  ← io_hammerer (D=disk wait)
```

**What to read**:
- Thread 98767: `R` (running), 99.7% CPU — this is `cpu_hog`
- Thread 98769: `D` (uninterruptible disk wait) — this is `io_hammerer` blocked on `fsync`

```bash
# Confirm what the hot thread is doing
perf top -p $TARGET_PID --no-children 2>/dev/null | head -20
# If perf unavailable:
cat /proc/$TARGET_PID/task/*/wchan
```

Expected `perf top`:
```
Samples: 12K of event 'cycles', 4000 Hz, Event count: 9234567890
Overhead  Shared Obj  Symbol
  89.34%  python3     [.] PyEval_EvalFrameDefault   ← tight Python loop
   4.21%  libc        [.] __memcpy_avx_unaligned
   2.18%  [kernel]    [k] do_sys_write
```

**Finding 1**: Thread 98767 is executing a tight arithmetic loop consuming 100% of one CPU core.

---

### Exercise 2: Memory — Utilization and Saturation

**Step 2a: Check overall memory pressure**

```bash
free -h
```

Expected (after 60 seconds of leak):
```
               total        used        free      shared  buff/cache   available
Mem:            15Gi        11Gi       523Mi       145Mi       3.8Gi       3.5Gi
Swap:            2Gi       512Mi       1.5Gi
```

**What to read**:
- `used`: growing over time — memory is being consumed
- `available`: shrinking over time — system is moving toward saturation
- `Swap used`: 512 Mi → the system has already started swapping; this is saturation

```bash
# Watch memory grow in real time
watch -n 2 'free -h; echo; cat /proc/meminfo | grep -E "MemAvailable|Cached|Dirty"'
```

**Step 2b: Identify which process is leaking**

```bash
# Sort processes by RSS
ps aux --sort=-%mem | head -10
```

Expected:
```
USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND
user     98765 101   45.1 9876543 6789012 pts/0  Sl+  14:01   1:23 python3 broken_system.py
```

- RSS growing each time you run this → memory leak confirmed.

```bash
# Confirm the process's memory is growing
for i in $(seq 5); do
    grep VmRSS /proc/$TARGET_PID/status
    sleep 2
done
```

Expected:
```
VmRSS:   524288 kB
VmRSS:   614400 kB
VmRSS:   704512 kB
VmRSS:   794624 kB
VmRSS:   884736 kB
```

~90 MB growth per 2 seconds = 45 MB/s allocation rate.

**Step 2c: Find which allocation is leaking**

```bash
# Inspect the process's memory mappings
cat /proc/$TARGET_PID/smaps | grep -A5 "heap" | head -20

# Or: use strace to observe mmap/malloc calls
strace -p $TARGET_PID -e trace=mmap,munmap,brk -T 2>&1 | head -30
```

Expected `strace` output:
```
mmap(NULL, 10485760, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0) = 0x7f3a... <0.000123>
mmap(NULL, 10485760, PROT_READ|PROT_WRITE, MAP_PRIVATE|MAP_ANONYMOUS, -1, 0) = 0x7f39... <0.000118>
```

`mmap` of 10 MB (`10485760` bytes) being called repeatedly with no corresponding `munmap` — classic leak pattern.

**Finding 2**: Process is allocating 10 MB per second via anonymous mmap and never freeing the memory. System is beginning to swap.

---

### Exercise 3: Disk I/O — Utilization and Saturation

**Step 3a: Check disk I/O utilization**

```bash
iostat -x 1 5
```

Expected:
```
Device            r/s     w/s     rkB/s     wkB/s   rrqm/s   wrqm/s  %rrqm  %wrqm r_await w_await aqu-sz rareq-sz wareq-sz  svctm  %util
sda              0.00  820.34      0.00  3281.36     0.00   410.17   0.00  50.00    0.00   12.47   4.12     0.00     4.00   1.22  100.00
```

**What to read**:
- `%util`: 100% → disk is saturated
- `w/s`: 820 writes/second (small 4 KB writes)
- `wkB/s`: 3281 KB/s ≈ 3.2 MB/s (low throughput for HDD; saturated IOPS for random I/O)
- `w_await`: 12.47 ms average write wait → writes are queuing
- `aqu-sz`: 4.12 → average queue depth of 4 requests; queue is full

**Step 3b: Identify which process is causing the I/O**

```bash
sudo iotop -o -P -d 2
```

Expected:
```
Total DISK READ:         0.00 B/s | Total DISK WRITE:       3.21 M/s
Current DISK READ:       0.00 B/s | Current DISK WRITE:     3.21 M/s
  TID  PRIO  USER     DISK READ  DISK WRITE  SWAPIN     IO>    COMMAND
98769 be/4  user        0.00 B/s    3.21 M/s  0.00 %  87.43 % python3 broken_system.py
```

`IO%` at 87% for thread 98769 — this thread spends 87% of its time waiting on I/O.

**Step 3c: Confirm which files are being written**

```bash
lsof -p $TARGET_PID | grep -E "REG.*data_"
```

Expected:
```
python3 98765 user   6u   REG    8,1  12345  98765123 /tmp/use_lab_abc123/data_0.bin
python3 98765 user   7u   REG    8,1  12345  98765124 /tmp/use_lab_abc123/data_1.bin
...
python3 98765 user  25u   REG    8,1  12345  98765142 /tmp/use_lab_abc123/data_19.bin
```

20 files in `/tmp/use_lab_abc123/` are being written.

```bash
# Watch the file sizes grow
watch -n 1 'ls -la /tmp/use_lab_abc123/ | head -5'
```

```bash
# Confirm fsync is the bottleneck (uninterruptible waits)
cat /proc/$TARGET_PID/task/*/wchan | sort | uniq -c | sort -rn
```

Expected:
```
  2 ep_poll          ← sleeping threads
  1 do_fsync         ← io_hammerer blocked on fsync
```

**Finding 3**: Thread 98769 is performing random 4 KB writes with `fsync()` after each write, generating ~820 IOPS and saturating the disk I/O queue.

---

### Exercise 4: Errors — Check for Error Indicators

The USE method's third component: look for errors on each resource.

```bash
# CPU: check for scheduler errors / throttling
dmesg | grep -iE "cpu|thermal|throttl" | tail -10

# Memory: check for OOM events
dmesg | grep -iE "oom|killed|memory" | tail -10

# Disk: check for I/O errors
dmesg | grep -iE "error|exception|failed|EIO" | grep -i "sd\|nvme\|blk" | tail -10

# Network (no issues expected in this lab, but check anyway)
ss -s
```

Expected (no errors in this controlled lab):
```
# dmesg outputs: no relevant errors
# ss -s: normal socket counts
```

In production, errors here would change your diagnosis: disk I/O errors mean hardware failure, not just saturation.

---

### Exercise 5: Write the findings document

Using the template below, document what you found:

```bash
cat > findings.md << 'FINDINGS'
# USE Method Findings — broken_system.py

**Date**: $(date)
**PID**: $TARGET_PID
**Duration of observation**: ~5 minutes

## Summary

Three simultaneous resource problems identified.

## CPU

| Metric | Value | Threshold | Status |
|---|---|---|---|
| Utilization | 99% (1 core) | <80% | SATURATED |
| Saturation | run queue depth 2 | <1 | ELEVATED |
| Errors | None | — | OK |

**Root cause**: Thread 98767 executes a tight arithmetic loop consuming 100% of one CPU core (confirmed via `perf top` → `PyEval_EvalFrameDefault`).

**Action**: Profile the loop. If intentional, isolate to a dedicated CPU core with `taskset`. If a bug, fix the termination condition.

## Memory

| Metric | Value | Threshold | Status |
|---|---|---|---|
| Utilization | 11 GB / 15 GB (73%) and growing | <85% | WARNING |
| Saturation | 512 MB swap in use | 0 MB | SATURATED |
| Errors | None | — | OK |

**Root cause**: Process allocates 10 MB/second via `mmap` and retains all allocations (confirmed via `strace` → repeated `mmap` with no `munmap`). Memory will exhaust available RAM in ~7 minutes at current rate.

**Action**: Identify the Python object accumulating in `leaked_memory`. Check for unbounded caches, event queues, or history lists. Add a retention limit.

## Disk I/O

| Metric | Value | Threshold | Status |
|---|---|---|---|
| Utilization | 100% (`%util`) | <80% | SATURATED |
| Saturation | avg queue depth 4.1 | <1 | SATURATED |
| Errors | None | — | OK |

**Root cause**: Thread 98769 performs 820 random 4 KB writes/second with `fsync()` after each write (confirmed via `iotop` + `lsof` + `/proc/wchan`). `fsync()` forces each write to durable storage, eliminating write coalescing.

**Action**: Batch writes and `fsync` at most once per second. Or use `O_DSYNC` only where durability is strictly required. Consider write-ahead log pattern.

## Priority

Memory leak is most urgent — will cause OOM in <10 minutes. CPU saturation is degrading all other threads. I/O saturation should be addressed after the memory leak.
FINDINGS

cat findings.md
```

## Validation

```bash
python3 - << 'EOF'
import subprocess, os

# Verify the target process is running
result = subprocess.run(["pgrep", "-f", "broken_system.py"], capture_output=True, text=True)
if not result.stdout.strip():
    print("FAIL: broken_system.py is not running — start it first")
    exit(1)
pid = result.stdout.strip().split()[0]

# Check CPU is hot
stat = open(f"/proc/{pid}/stat").read().split()
utime1 = int(stat[13])
import time; time.sleep(1)
stat = open(f"/proc/{pid}/stat").read().split()
utime2 = int(stat[13])
cpu_ticks = utime2 - utime1  # ticks in 1 second
if cpu_ticks < 50:  # 50 jiffies/s = ~50% CPU
    print(f"WARN: CPU usage may be low ({cpu_ticks} ticks/s) — expected >80")
else:
    print(f"PASS: CPU is hot ({cpu_ticks} jiffies/s in user space)")

# Check memory is growing
rss1 = int([l for l in open(f"/proc/{pid}/status") if "VmRSS" in l][0].split()[1])
time.sleep(3)
rss2 = int([l for l in open(f"/proc/{pid}/status") if "VmRSS" in l][0].split()[1])
growth_mb = (rss2 - rss1) / 1024
if growth_mb < 5:
    print(f"WARN: memory growth is slow ({growth_mb:.1f} MB/3s) — expected >20 MB")
else:
    print(f"PASS: memory leak confirmed ({growth_mb:.1f} MB growth in 3s)")

# Check tmp files exist
import glob
tmpfiles = glob.glob("/tmp/use_lab_*/data_*.bin")
if not tmpfiles:
    print("WARN: no tmp data files found — I/O workload may not have started yet")
else:
    print(f"PASS: {len(tmpfiles)} I/O temp files found")

if os.path.exists("findings.md"):
    print("PASS: findings.md written")
else:
    print("FAIL: findings.md not written — complete Exercise 5")
EOF
```

Expected:
```
PASS: CPU is hot (980 jiffies/s in user space)
PASS: memory leak confirmed (28.4 MB growth in 3s)
PASS: 20 I/O temp files found
PASS: findings.md written
```

## Teardown

```bash
# Stop the broken program (Ctrl+C in Terminal 1, or:)
pkill -f broken_system.py

# Remove tmp files
rm -rf /tmp/use_lab_*/

# Remove lab directory
cd ~
rm -rf ~/labs/use-method
```

## Stretch Goals

**1. Reproduce the I/O bottleneck with a network filesystem**: mount a tmpfs over NFS and observe how `w_await` changes.

**2. Add a fourth fault: a network stall**. Use `iptables -A OUTPUT -p tcp --dport 5432 -j DROP` to simulate a blocked database connection, then find it using `ss -tnp` and `strace -e trace=network -p <PID>`.

**3. Simulate the memory leak triggering OOM**: reduce available memory with `stress --vm 1 --vm-bytes 12G` while the leak runs; observe `dmesg` OOM kill messages.

**4. Write a one-page runbook** for each finding, following the format: Symptom → Confirm → Cause → Remediation → Prevention.

## Discussion

**What you should have observed**:

1. **The USE method forces completeness.** Without it, an engineer might see 100% CPU and stop there, never noticing that the system is also running out of memory and will OOM-kill in 10 minutes. Systematic enumeration of all three resource classes prevents this tunnel vision.

2. **Each tool serves a specific layer.** `vmstat` gives the 30,000-foot view. `top -H` narrows to the process and thread. `perf top` narrows to the function. `strace` narrows to the syscall. Working top-down through layers is faster than starting with `strace` on a 50-thread process.

3. **`%util` saturation ≠ throughput saturation.** The disk is at 100% `%util` while delivering only 3 MB/s. That is because the bottleneck is IOPS (820/s random writes), not sequential throughput. The same disk could deliver 200 MB/s sequentially. Distinguishing random vs sequential I/O changes the remediation.

4. **In production, problems compound.** The memory leak will eventually trigger the OOM killer, which will kill the process, terminating the CPU hog and I/O saturation simultaneously. The on-call engineer would then see a restart loop and conclude "the process keeps crashing" without realizing the root cause is the leak — because the CPU and I/O symptoms disappear with the process. Writing the findings before the system self-terminates is a discipline.
