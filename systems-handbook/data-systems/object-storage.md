---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - data-systems/foundations.md
---

## Key Questions
1. After a successful object write, when should a subsequent `GET` or `LIST` be expected to see the new object in modern Amazon S3?
2. If a job reports "object not found" immediately after writing, what are the most likely causes now that S3 provides strong consistency?
3. Why are multipart uploads mandatory operational tooling for large objects, not just an SDK convenience?
4. How do you redesign object key prefixes when checkpoint traffic begins to hit request-rate limits or `503 Slow Down` responses?
5. When do range requests beat full downloads for model artifacts and checkpoints?
6. What does S3 versioning protect you from, and what does Object Lock add beyond versioning?
7. Why do incomplete multipart uploads become a quiet storage leak?
8. Which object-storage costs matter at scale besides raw GB stored?
9. How should checkpoint and artifact keys be laid out so cleanup, lifecycle rules, and parallelism stay manageable?
10. Why is object storage an artifact system, not a mutable filesystem with transactions?

## Mental Model
Object storage is an immutable-blob system with cheap durability, simple APIs, and different semantics from block or relational storage.

The useful rules are:

- objects are replaced, not updated in place
- metadata and naming conventions are part of the data model
- throughput comes from parallel requests and sensible key layout
- request cost and request shaping matter as much as bytes at scale

Most production mistakes come from assuming object storage behaves like a POSIX filesystem or transactional database.

## Control Flow / Architecture
### Basic object path
1. Client issues `PUT`, multipart upload, `GET`, `HEAD`, `LIST`, or `DELETE`.
2. Service validates identity and bucket policy.
3. Object data and metadata are persisted durably by the storage service.
4. Read path returns the object or byte range requested.
5. Lifecycle, replication, and versioning policies operate asynchronously around the stored object set.

### Typical AI/storage workflows
- model artifact publish:
  - write immutable versioned object, update metadata pointer elsewhere
- checkpoint write:
  - upload many large parts or shards in parallel
- training read:
  - fetch object or byte ranges through private network path
- data retention:
  - lifecycle rules transition or expire old artifacts

## Internal Mechanics
### Semantics and consistency
Modern Amazon S3 provides strong consistency for `PUT`, overwrite, `DELETE`, `GET`, and `LIST` after a successful write response.

Operational implications:

- `PUT` then immediate `GET` should see the new object
- `PUT` then immediate `LIST` should also reflect it
- if the application sees "not found" after a successful write, suspect:
  - wrong bucket or key
  - incomplete multipart upload not yet completed
  - wrong version ID
  - cache/CDN or application-side metadata race
  - a different S3-compatible system with weaker semantics

This is one place where old "eventually consistent S3 LIST" advice is now stale for Amazon S3 itself.

Useful latency anchor:

- first-byte latency for ordinary S3 reads is often in the `~10-50 ms` range, which is fast for durable remote storage but still very different from local disk or memory

### Multipart uploads
Multipart upload splits a large object into independently retriable parts and completes them into one final object.

Why it matters:

- failed transfers retry by part, not whole object
- throughput improves via parallelism
- very large objects become operationally manageable

Practical thresholds:

- multipart upload is required for objects larger than `5 GB`
- it is often worth using well before that, commonly once objects are in the `~100 MB+` range and retries would otherwise be expensive

Costs and traps:

- incomplete uploads consume billed storage
- cleanup requires abort rules or explicit lifecycle management
- object is not visible as complete until the multipart upload is completed

### Prefix design and request scaling
Amazon S3 scales very high request rates, but sustained hot prefixes can still shape throughput behavior and `Slow Down` responses.

Useful rules:

- parallelize across prefixes when request rate is extremely high
- avoid sending every checkpoint shard to one narrow key prefix if thousands of writers fan in simultaneously
- design keys so operational grouping and throughput scaling do not fight each other

Concrete S3 scaling shorthand:

- a single prefix can generally sustain at least about `3,500` write-class requests per second and `5,500` read-class requests per second
- if a checkpoint storm exceeds that on one narrow logical path, you should expect retries, backoff, and `503 Slow Down`

For AI checkpoints, a common layout is:

- `checkpoints/<job-id>/<step>/<shard-id>`

If one step produces enough parallel traffic to stress a single logical prefix, introduce more prefix entropy above the shard fanout boundary while keeping cleanup straightforward.

### Range and partial reads
Object storage supports ranged reads.

Use them when:

- only part of a large model artifact is needed
- metadata footer or header is read separately
- parallel download of segments improves time to first useful bytes

Do not use full-object downloads for 400 GB artifacts when the application only needs a narrow slice.

### Lifecycle, versioning, and Object Lock
- Lifecycle:
  - transition to cheaper tiers or expire old objects automatically
- Versioning:
  - preserve prior object versions and delete markers
- Object Lock:
  - enforce retention / WORM semantics for compliance or audit logs

Versioning protects against accidental overwrite or delete. Object Lock prevents even privileged deletion until policy allows it.

### Cost model
Main cost buckets:

- storage GB-month
- request charges:
  - PUT, GET, LIST, lifecycle, etc.
- retrieval and transfer charges depending on class and destination

At AI scale, request count matters:

- many checkpoint shards
- high-frequency metadata `HEAD` or `LIST`
- repeated retries during network or application faults

### Failure modes
Common failures:

- `503 Slow Down`
  - request-rate or concurrency pressure, often fixable by retry plus better key distribution
- `403 Access Denied`
  - IAM, bucket policy, VPC endpoint policy, or KMS access issue
- `RequestTimeout`
  - large transfers, unstable path, or too little retry resilience
- orphaned multipart uploads
  - quiet cost leak and operational clutter

## Operational Relevance
- Object key naming is schema design:
  - lifecycle, cleanup, and throughput all depend on it.
- Modern S3 consistency simplifies application logic:
  - missing object right after successful write is now a bug signal, not expected behavior.
- Request shape matters:
  - lots of small requests can cost more than fewer large transfers.
- Object storage works best when paired with a transactional metadata system for manifests, pointers, and job state.

Useful commands:

```bash
aws s3api head-object --bucket my-bucket --key checkpoints/job-123/step-100/manifest.json
aws s3api list-multipart-uploads --bucket my-bucket
aws s3api list-object-versions --bucket my-bucket --prefix checkpoints/job-123/
aws s3api get-object --bucket my-bucket --key large-model.bin --range bytes=104857600-209715199 part.bin
```

## Debugging / Failure Scenarios
### Scenario: job writes checkpoint then immediate read says "object not found"
For Amazon S3 after successful completion, immediate visibility should be strong.

Check:

1. was this a completed single-part or completed multipart upload?
2. is the reader using the exact same bucket, key, and region?
3. is the application looking for a manifest object before it has been published?
4. is a cache, CDN, or metadata layer returning stale information?

Do not hand-wave this away as "S3 eventual consistency" without proof.

### Scenario: `503 Slow Down` during checkpoint storm
Likely causes:

- too many concurrent writes against one narrow key range
- aggressive retries amplifying traffic
- insufficient backoff and jitter

Fixes:

1. parallelize key prefixes more intentionally
2. add client backoff and retry discipline
3. coordinate shard fanout and concurrency

### Scenario: need bytes 100 MB to 200 MB of a 400 GB checkpoint
Use:

- ranged `GET`

This is a design feature, not a hack. Large object workflows should assume partial reads are normal.

### Scenario: cost rises with flat storage volume
Likely causes:

- more GET/HEAD/LIST requests
- incomplete multipart uploads
- cross-region or internet egress
- lifecycle or replication changes

Storage GB staying flat does not mean the object-storage bill should stay flat.

## Observability
- Request path:
  - request count by operation
  - error rate by operation and prefix
  - latency for `PUT`, `GET`, `HEAD`, `LIST`
- Capacity and hygiene:
  - storage by bucket, prefix, versioned object count
  - incomplete multipart uploads
  - lifecycle transition and expiration backlog
- Cost:
  - request cost by bucket or prefix
  - transfer cost
  - storage-class mix
- Workload correctness:
  - manifest/object publication failures
  - retry counts
  - checksum mismatch or partial-transfer failures

High-signal derived metrics:

- prefix hotspot risk:
  - `503 Slow Down` or elevated retry rate concentrated on one logical path
- artifact publication correctness:
  - manifest references to objects that fail `HEAD`
- multipart leak tax:
  - billed incomplete upload bytes over time

## References
- Amazon S3 consistency model: https://docs.aws.amazon.com/AmazonS3/latest/userguide/Welcome.html#ConsistencyModel
- Multipart upload overview: https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html
- Downloading objects and byte-range reads: https://docs.aws.amazon.com/AmazonS3/latest/userguide/download-objects.html
- S3 performance guidelines: https://docs.aws.amazon.com/AmazonS3/latest/userguide/optimizing-performance-guidelines.html
- S3 lifecycle management: https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lifecycle-mgmt.html
- S3 versioning: https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html
- S3 Object Lock: https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html

## Labs
**Hands-on Lab**
Upload a multi-GB object using multipart upload, inspect in-progress parts, complete the upload, then retrieve a byte range from the finished object. Add a lifecycle rule to abort incomplete multipart uploads.

Validation criteria:
- You can show the object is not fully visible until multipart completion.
- You can fetch only a narrow byte range without downloading the full object.

**Incident Drill**
Simulate a checkpoint storm that produces heavy parallel writes under one logical prefix and practice distinguishing prefix hotspotting, retry amplification, and permission failures.

**Design Prompt**
Design the object-storage layout for training data, model artifacts, and checkpoints for a large AI platform. Explain prefix layout, lifecycle rules, versioning strategy, and how manifests map mutable job state onto immutable objects.

Related pages:
- [Data Lakes and Table Formats](./data-lakes-and-table-formats.md)
- [Batch and Stream Processing](./batch-and-stream-processing.md)
