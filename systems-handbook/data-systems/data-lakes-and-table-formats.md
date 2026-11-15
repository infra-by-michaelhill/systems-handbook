---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - data-systems/object-storage.md
  - data-systems/batch-and-stream-processing.md
---

## Key Questions
1. Why is a directory of Parquet files not enough to behave like a real table at scale?
2. What operational problem do table formats like Iceberg and Delta Lake solve on top of object storage?
3. Why do small files and manifest growth become control-plane problems before they become storage-capacity problems?
4. What is the difference between partition layout and partition evolution?
5. Why are metadata checkpoints or snapshots critical for large tables?
6. How can compaction improve one workload while hurting another?
7. What goes wrong when streaming and batch writers share a table without clear commit expectations?
8. When should a platform choose immutable files plus metadata instead of a mutable database?

## Mental Model
Data lakes are really two systems:

- immutable data files, often Parquet
- metadata that turns files into a table

Without robust metadata, operators inherit:

- expensive discovery
- fragile schema changes
- hard-to-validate snapshots
- painful concurrent writes

Lakehouse table formats exist to make object storage feel like a table system without pretending the underlying files are mutable.

## Control Flow / Architecture
### Generic lakehouse write path
1. A writer produces one or more data files.
2. Metadata for those files is assembled.
3. A snapshot or transaction-log entry is committed.
4. Readers discover the new snapshot and plan scans from metadata rather than bucket listing.

### Generic read path
1. Reader loads table metadata.
2. Snapshot selection decides visible files.
3. Partition and file-level pruning reduce scan scope.
4. Engine reads the chosen Parquet files.

## Internal Mechanics
### Parquet layout
Parquet stores columns in row groups with file metadata at the end of the file.

Operational implications:

- file size and row-group sizing affect scan efficiency
- predicate pushdown depends on useful metadata and layout
- too many tiny files destroy planning efficiency before raw storage cost becomes the issue

### What table formats add
Table formats such as Iceberg and Delta Lake add:

- table snapshots or transaction logs
- schema evolution
- partition evolution or layout management
- metadata pruning
- controlled concurrent write semantics

This moves table discovery from bucket LIST behavior to a metadata plane with stronger rules.

### Small-file pathologies
Many small files create:

- excessive planning overhead
- metastore or catalog pressure
- higher request count against object storage
- poor scan efficiency

Compaction helps, but it is a rewrite event with cost, concurrency, and correctness implications.

### Partition evolution and metadata scaling
Good table formats let partition strategy change over time without rewriting all historic data immediately. That matters when:

- data volume shifts
- query patterns change
- one partition key becomes too coarse or too fine

Metadata itself can become the bottleneck. Snapshot, manifest, or transaction-log growth must be managed just like data growth.

### Streaming on table formats
Streaming writes are operationally safe only when:

- checkpoint state and table commit semantics agree
- readers know whether maintenance operations create visible data changes
- metadata cleanup does not break active readers

This is where many "exactly once" assumptions quietly fail.

## Operational Relevance
- File layout is a performance and operability choice, not just a storage detail.
- Table metadata is a control plane and must be observed like one.
- Compaction, vacuum, snapshot expiration, and checkpoint cleanup are recurring operations, not occasional chores.

## Debugging / Failure Scenarios
### Scenario: query latency grows while raw bytes stay flat
Check:

- small-file growth
- manifest or log growth
- poor partition pruning
- metadata service or catalog latency

### Scenario: stream reader sees duplicates after maintenance
Check whether optimize, restore, or table maintenance operations appear as data changes to downstream readers.

### Scenario: historic queries become expensive after schema/layout evolution
Check whether the new partition scheme only helps new data while old files remain poorly organized.

## Observability
- file count per partition or table
- average and p95 file size
- row-group or file-pruning effectiveness
- snapshot count, manifest count, transaction-log growth
- compaction duration and bytes rewritten
- metadata-planning latency versus actual scan latency

## References
- Parquet file format docs: https://parquet.apache.org/docs/file-format/
- Parquet page index docs: https://parquet.apache.org/docs/file-format/pageindex/
- Apache Iceberg introduction: https://apache.github.io/iceberg/docs/1.4.2/
- Apache Iceberg partition evolution docs: https://apache.github.io/iceberg/docs/1.4.0/evolution/
- Delta Lake utility commands: https://docs.delta.io/latest/delta-utility.html
- Delta Lake optimization docs: https://docs.delta.io/latest/optimizations-oss.html

## Labs
- [Parquet Layout and Small Files](./labs/parquet-layout-small-files-lab.md)
