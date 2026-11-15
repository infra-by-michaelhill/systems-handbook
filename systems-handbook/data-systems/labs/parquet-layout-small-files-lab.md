---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - data-systems/data-lakes-and-table-formats.md
---

# Lab: Parquet Layout and Small Files

**Type**: Hands-on Lab
**Section**: data-systems/data-lakes-and-table-formats.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Python 3.10+, `duckdb`, `pyarrow`

## Objective

Create a table as many small Parquet files and then as fewer larger files. Inspect how file count, file size, and scan behavior differ.

## Setup

```bash
mkdir -p ~/labs/data-systems/parquet-layout
cd ~/labs/data-systems/parquet-layout
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install duckdb pyarrow
mkdir -p data/small data/large
```

## Exercises

### Exercise 1: Generate small and large file layouts

Run:

```bash
python3 - <<'PY'
from pathlib import Path
import pyarrow as pa
import pyarrow.parquet as pq

rows = 200_000
batch = pa.table({
    "day": [f"2026-03-{(i % 10) + 1:02d}" for i in range(rows)],
    "user_id": [i % 5000 for i in range(rows)],
    "value": [i % 100 for i in range(rows)],
})

small_dir = Path("data/small")
large_dir = Path("data/large")

for i in range(50):
    start = i * 4000
    end = start + 4000
    pq.write_table(batch.slice(start, 4000), small_dir / f"part-{i:03d}.parquet")

for i in range(5):
    start = i * 40_000
    end = start + 40_000
    pq.write_table(batch.slice(start, 40_000), large_dir / f"part-{i:03d}.parquet")
PY
```

### Exercise 2: Compare file counts and scan timing

Run:

```bash
python3 - <<'PY'
from pathlib import Path
import time
import duckdb

for layout in ["small", "large"]:
    files = sorted(Path(f"data/{layout}").glob("*.parquet"))
    start = time.perf_counter()
    duckdb.sql(
        f"select count(*), sum(value) from read_parquet('data/{layout}/*.parquet') where day = '2026-03-03'"
    ).fetchall()
    elapsed = time.perf_counter() - start
    total_bytes = sum(f.stat().st_size for f in files)
    print(layout, "files=", len(files), "bytes=", total_bytes, "elapsed_s=", round(elapsed, 4))
PY
```

Expected outcome:

- the small-file layout has many more files
- total bytes are similar
- planning and scan overhead is usually worse for the small-file layout

### Exercise 3: Inspect metadata

Run:

```bash
python3 - <<'PY'
from pathlib import Path
import pyarrow.parquet as pq

for sample in ["data/small/part-000.parquet", "data/large/part-000.parquet"]:
    meta = pq.ParquetFile(sample).metadata
    print(sample, "rows=", meta.num_rows, "row_groups=", meta.num_row_groups, "size=", Path(sample).stat().st_size)
PY
```

## Validation

- you can explain why file count changes scan behavior even when total bytes stay similar
- you can show the difference between layout overhead and raw storage size
- you can connect the result back to compaction and metadata scaling

## Teardown

```bash
deactivate
rm -rf ~/labs/data-systems/parquet-layout
```

## Discussion

This lab isolates the small-files problem without needing a full Spark cluster. The main point is operational: planning, metadata, and request overhead become the real bottleneck long before capacity does.
