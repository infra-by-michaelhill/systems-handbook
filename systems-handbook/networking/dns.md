---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - networking/foundations.md
---

# DNS

## Key Questions
Questions this page equips you to answer:

1. You lowered a record TTL to 60 seconds and cut over traffic, but some clients still resolve the old IP hours later. Which cache layers or resolver paths are still serving stale data?
2. A service returns `SERVFAIL` from one resolver and works from another. Is this DNSSEC validation failure, lame delegation, resolver policy, or authoritative overload?
3. Why can DNS appear healthy for A-record lookups but fail for AAAA or SRV lookups in the same zone?
4. How do you distinguish NXDOMAIN from NODATA operationally, and why does that distinction matter for incident blast radius?
5. What breaks when recursive resolvers cannot reach root/TLD authoritative servers, even if your own authoritative nameservers are healthy?
6. How do split-horizon views create false positives during debugging, and how do you prove which resolver view a client actually used?
7. Why does `ndots:5` in Kubernetes generate surprising DNS latency and query load, and what query sequence does it trigger?
8. How do glue-record errors create delegation failures even when NS records look correct?
9. What are the dominant DNS failure modes in multi-region anycast resolver fleets, and how do you detect them early?
10. How do you verify whether a DNS issue is transport (UDP/TCP), resolver behavior, authoritative data, or client-side caching?

## Mental Model
DNS is a distributed, eventually consistent control plane for naming.

1. Authoritative servers publish truth for a zone.
2. Recursive resolvers fetch and cache that truth.
3. Stub resolvers in applications/hosts ask recursive resolvers and usually do not walk the hierarchy directly.

Most production DNS incidents are not "DNS is down." They are usually one of:

- stale or inconsistent cache state
- delegation or authority errors
- resolver-path differences (split-horizon, policy, anycast locality)
- transport edge cases (UDP truncation, TCP fallback failures, DNSSEC size effects)

## Control Flow / Architecture
Nominal resolution flow:

1. Application calls resolver API (`getaddrinfo`).
2. Stub resolver sends query to configured recursive resolver.
3. Recursive resolver performs iterative lookup if answer is not cached:
   - root -> TLD -> authoritative
4. Resolver caches response per TTL (including negative responses).
5. Stub receives final answer and app connects to returned endpoint.

Transport paths:

- UDP/53 is common for normal queries.
- TCP/53 is used for truncation fallback, zone transfer, and large DNSSEC responses.

Distributed state boundaries:

- authoritative zone data
- recursive resolver cache state
- client-local caches (OS daemon, app runtime, language libraries)

## Internal Mechanics
### 1) DNS architecture
Hierarchy:

- root zone (`.`) delegates to TLDs.
- TLD zones (`.com`, `.io`, private/internal naming zones) delegate to child authoritative zones.
- authoritative zones own record data for names under their delegation.

Core record types:

- `A`: hostname -> IPv4 address
- `AAAA`: hostname -> IPv6 address
- `CNAME`: alias to canonical name (cannot coexist with other data at same owner name)
- `MX`: mail exchanger for domain
- `NS`: delegated nameservers for zone/subzone
- `PTR`: reverse mapping (IP -> name)
- `TXT`: arbitrary text/policy metadata (SPF, verification, etc.)
- `SOA`: zone metadata (serial, refresh/retry/expire, negative cache TTL semantics)
- `SRV`: service endpoint with priority/weight/port
- `NAPTR`: regex/rewriting-based indirection (often telecom/SIP style workflows)

Resolver roles:

- authoritative nameserver: serves zone data it owns; does not recurse for clients.
- recursive resolver: performs iterative walks and caches.
- stub resolver: client-side component that forwards queries to recursive resolver.

UDP vs TCP:

- UDP/53 default path, historically 512-byte payload without EDNS.
- EDNS(0) extends advertised UDP payload (theoretical up to 65535; practical values typically lower to avoid fragmentation).
- in production, advertised UDP payload sizes are commonly kept in the `1232-4096` range to balance large answers against fragmentation and middlebox breakage.
- TCP/53 handles truncation (`TC=1`), zone transfers (`AXFR`/`IXFR`), and large DNSSEC answers.

### 2) Recursive resolution mechanics
Full walk (cache miss):

1. Stub -> recursive resolver (recursive query).
2. Resolver -> root (iterative query) receives referral to TLD NS.
3. Resolver -> TLD receives referral to authoritative NS for target zone.
4. Resolver -> authoritative receives final answer/NXDOMAIN/NODATA.
5. Resolver caches and returns result to stub.

Uncached recursive latency:

- full recursive lookups commonly land in the `10-100 ms` class depending on resolver placement, upstream health, and DNSSEC or transport fallback behavior.

Iterative vs recursive:

- recursive query: upstream asked to return final answer.
- iterative query: upstream returns best next delegation/referral.

Referral + glue:

- referrals include NS names for child zone.
- glue records provide in-bailiwick IPs for those NS names when needed to avoid circular dependency ("need DNS to find DNS").

Negative responses:

- `NXDOMAIN`: queried name does not exist.
- `NODATA`: name exists, but requested RR type does not.

Negative cache lifetime:

- bounded by SOA-derived negative TTL behavior per RFC 2308 semantics.
- misconfigured long negative TTL prolongs outages after accidental deletion/typo.

### 3) Caching semantics
TTL behavior:

- authoritative server sets TTL.
- common operational TTL bands are roughly `60-300s` for fast-moving service records and much longer for stable infrastructure records.
- recursive resolvers decrement TTL while serving cached data.
- downstream clients may add their own local caching behavior on top.

Serve-stale / stale-while-revalidate:

- some resolvers continue serving stale cache briefly while revalidating upstream.
- improves availability during upstream outages but increases temporary inconsistency risk during cutovers.

NXDOMAIN caching:

- negative answers are cached and can propagate wide blast radius during bad deploys.
- common negative TTL ranges (for operational safety) are often tens to low hundreds of seconds.

Cache poisoning model:

- attacker races forged responses against legitimate answer (transaction ID/port/path prediction).
- mitigations: randomized source ports, query ID entropy, 0x20 case randomization, DNSSEC validation.

TTL propagation math:

- worst-case convergence after change is often up to roughly `2 x old TTL` across recursive layers and client-local caches.
- standard practice: lower TTL well before planned migration, wait at least one old-TTL window, then cut over.

### 4) DNSSEC
Trust chain:

- root trust anchor validates root DNSKEY.
- parent publishes `DS` for child.
- child publishes DNSKEYs and `RRSIG` over RRsets.
- recursive resolver validates signatures from root down to target zone.

Key roles:

- ZSK (Zone Signing Key): signs zone RRsets.
- KSK (Key Signing Key): signs DNSKEY RRset; parent DS anchors trust to KSK lineage.

Validation model:

- validating recursive resolver performs cryptographic checks.
- most stub resolvers trust the recursive resolver's validation outcome.

Operational failure modes:

- failed KSK/ZSK rollover
- expired signatures
- clock skew causing premature expiration/not-yet-valid errors
- broken DS/DNSKEY alignment during delegation updates

DNSSEC + CDN considerations:

- larger responses increase truncation/TCP fallback probability.
- wildcard-heavy configurations and high-query zones require careful signature lifecycle management to avoid latency spikes and validator failures.

### 5) Split-horizon DNS (split-brain DNS)
Pattern:

- same FQDN resolves differently based on source network/resolver view.

Common usage:

- internal clients -> private VIP/internal service mesh endpoint
- external clients -> public load balancer/CDN edge

Failure mode:

- debugging with wrong resolver view leads to correct-looking but irrelevant answers.
- incidents persist until resolver path is verified, not just queried name.

Implementations:

- BIND views
- CoreDNS conditional forwarding/stub domains
- Route53 private hosted zones + VPC association controls

### 6) Common DNS failure patterns
- Resolver unavailable: fallback resolver in `resolv.conf` may be tried, but app behavior varies and may cache early `SERVFAIL`.
- NXDOMAIN cascade: typo/deletion gets negatively cached broadly; recovery waits on TTL/cache flush.
- Thundering herd on expiry: highly popular records expire simultaneously and overload authoritative servers.
- Delegation misconfiguration: NS records point to non-authoritative or unreachable targets.
- Lame delegation: listed NS responds but is not authoritative for zone.
- TTL too low: unnecessary query load and higher authoritative cost.
- TTL too high: slow rollback and prolonged bad answers.
- Authoritative overload/rate limiting: recursive resolvers observe timeout/`SERVFAIL`.
- Kubernetes discovery disruption: CoreDNS failures ripple into cluster-wide service outages.

### 7) DNS at infrastructure scale
Anycast DNS:

- many resolver or authoritative instances advertise same IP from multiple POPs.
- BGP steers clients to topologically nearest instance.
- public resolver examples include `8.8.8.8` and `1.1.1.1`.
- improves latency and failover, but path changes can shift clients to different cache populations.

Resolver selection on Linux:

- `/etc/resolv.conf` nameservers + options (`search`, `ndots`, timeout/retry behavior)
- `/etc/nsswitch.conf` controls resolver order (`files`, `dns`, etc.)
- `systemd-resolved` may insert local stub (`127.0.0.53`) and upstream policy.

`ndots` effect (Kubernetes):

- default `ndots:5` can trigger multiple suffix-expanded lookups before absolute-name attempt.
- increases latency and query volume for short names.
- can mask name errors behind search-path behavior.

DoT and DoH:

- DoT: DNS over TLS (port 853), encrypted channel to resolver.
- DoH: DNS over HTTPS (typically 443), blends with web traffic and policy stack.
- fleet relevance: privacy/compliance benefits vs operational tradeoffs (visibility, policy enforcement, resolver control).

### 8) Observability and debugging mechanics
Core commands:

- `dig +trace <name>`: full delegation walk from root.
- `dig @<resolver> <name> <type>`: compare resolver behavior directly.
- `dig +dnssec <name>`: inspect DNSSEC records and flags.
- `dig +short <name>`: compact answer output.
- `dig +tcp <name>`: force TCP to test truncation/fallback path.

Environment/context checks:

- inspect `/etc/resolv.conf` (`nameserver`, `search`, `options ndots`).
- test from specific namespace/context: `nsenter --net=/proc/<pid>/ns/net -- dig <name>`.
- validate local resolver daemon state (`resolvectl status`, `resolvectl statistics` where applicable).

Cache flush pathways:

- `resolvectl flush-caches` (systemd-resolved)
- `nscd -i hosts` (if nscd in use)
- app/runtime cache reset (JVM, Go net resolver mode, sidecar DNS caches, etc.)

## Operational Relevance
- DNS behavior sets availability and latency floors for every dependency lookup.
- Resolver and cache architecture directly controls incident blast radius.
- Cutover safety depends more on TTL strategy and resolver behavior than on record edit correctness.
- At scale, DNS becomes a control-plane SLO problem: correctness, convergence, and validation consistency are as important as raw uptime.

## Debugging / Failure Scenarios
### 1) TTL lowered but old answers persist
1. Confirm old TTL was lowered far enough in advance (before cutover).
2. Query multiple recursive resolvers directly (`dig @resolver`) for TTL remaining.
3. Check client-local caches and runtime caches.
4. Verify split-horizon view isn't serving a different zone/view.
5. Confirm no hidden CNAME chain retains old target with larger TTL.

### 2) `SERVFAIL` only on some resolvers
1. Compare `dig +dnssec` across failing/healthy resolvers.
2. Check DS/DNSKEY consistency and signature validity windows.
3. Validate delegation and lame NS behavior.
4. Check authoritative rate limits/timeouts from resolver vantage points.

### 3) DNS works for small answers but fails for large responses
1. Check `TC` bit behavior and TCP/53 reachability.
2. Test forced TCP (`dig +tcp`) and EDNS payload size.
3. Investigate middleboxes dropping fragmented UDP or TCP/53.

### 4) Kubernetes-wide discovery degradation
1. Check CoreDNS pod health, restart rate, and upstream latency.
2. Inspect cluster `ndots` and search-domain expansion volume.
3. Verify node-local DNS cache behavior and eviction pressure.
4. Correlate NXDOMAIN/SERVFAIL spikes with rollout or config changes.

### 5) Split-horizon confusion during incident
1. Identify resolver actually used by failing client.
2. Query internal and external resolvers explicitly.
3. Compare authoritative data in each view and zone serials.
4. Validate routing path to resolver anycast instance.

## Observability
High-signal command set:

```bash
# Delegation walk and resolver comparison
dig +trace api.example.com
dig @8.8.8.8 api.example.com A
dig @192.168.1.1 api.example.com A

# DNSSEC and transport behavior
dig +dnssec api.example.com A
dig +tcp api.example.com A
dig +short api.example.com

# Local resolver configuration/context
cat /etc/resolv.conf
grep '^hosts:' /etc/nsswitch.conf
resolvectl status
resolvectl statistics
resolvectl flush-caches

# Namespace-specific lookup
nsenter --net=/proc/<pid>/ns/net -- dig api.example.com A
```

Key metrics to monitor:

1. `SERVFAIL` rate per resolver pool.
2. `NXDOMAIN` rate and sudden deltas by zone/service.
3. P50/P95/P99 resolver latency.
4. Upstream timeout rate from recursive to authoritative.
5. TCP fallback rate (often indicates truncation/DNSSEC/MTU path issues).
6. DNSSEC validation-failure counts.

## References
- RFC 1034 (Domain Concepts and Facilities): https://www.rfc-editor.org/rfc/rfc1034
- RFC 1035 (Domain Implementation and Specification): https://www.rfc-editor.org/rfc/rfc1035
- RFC 4033 (DNSSEC Introduction and Requirements): https://www.rfc-editor.org/rfc/rfc4033
- RFC 4034 (DNSSEC Resource Records): https://www.rfc-editor.org/rfc/rfc4034
- RFC 4035 (DNSSEC Protocol Modifications): https://www.rfc-editor.org/rfc/rfc4035
- RFC 2308 (Negative Caching of DNS Queries): https://www.rfc-editor.org/rfc/rfc2308
- RFC 7766 (DNS over TCP): https://www.rfc-editor.org/rfc/rfc7766
- RFC 6891 (EDNS(0)): https://www.rfc-editor.org/rfc/rfc6891
- IANA Root Zone Database: https://www.iana.org/domains/root/db
- Cloudflare DNS Learning Center: https://www.cloudflare.com/learning/dns/what-is-dns/
- `dig(1)` man page: https://man7.org/linux/man-pages/man1/dig.1.html
- CoreDNS documentation: https://coredns.io/manual/toc/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from DNS on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where DNS is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where DNS is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
