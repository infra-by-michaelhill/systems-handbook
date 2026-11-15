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

# TLS and Certificates

## Key Questions
Questions this page equips you to answer:

1. After deploying a new internal CA, certs look installed but mTLS still fails. Is the problem trust distribution, EKU mismatch, SAN mismatch, or chain construction?
2. Why does enabling TLS 1.3 reduce handshake latency but still leave high CPU at peak connection rates?
3. Which parts of the TLS 1.3 handshake are still 1-RTT, and what exactly changes when 0-RTT is enabled?
4. Why does a cert chain work in browsers but fail in `curl`/Java clients?
5. How do session ticket key rollout mistakes create sudden CPU spikes across a load-balanced fleet?
6. When should you terminate TLS at the edge and forward plaintext internally versus re-encrypt hop-by-hop?
7. Why can ALPN misconfiguration break HTTP/2 or gRPC even when certificates validate correctly?
8. How do you design cert rotation that is frequent (short-lived certs/SVIDs) without creating availability risk?
9. Which TLS telemetry proves the bottleneck is handshake pressure, not backend business logic?
10. How do you triage OCSP stapling, time skew, and trust-store drift failures quickly in production?

## Mental Model
TLS provides three properties:

1. Confidentiality: encrypted channel between endpoints.
2. Integrity: tamper detection for records in transit.
3. Authentication: identity binding via X.509 certificates and trust anchors.

At scale, TLS is not only crypto. It is a distributed operational system:

- certificate issuance and rotation
- trust-store management
- policy enforcement (protocol versions, ciphers, ALPN, mTLS)
- failure handling under partial rollout

## Control Flow / Architecture
Typical server-side TLS path:

1. Client opens transport connection to server/LB.
2. TLS handshake negotiates version, key exchange, cipher suite, and ALPN.
3. Server cert chain is validated by client trust store.
4. Session keys derived; encrypted application data starts.
5. Session may later resume using ticket/session identifier.

Where state lives:

- cert/private key: endpoint or termination proxy
- trust anchors/intermediates: client trust stores + server chain bundle
- resumption state: ticket keys (stateless tickets) or shared session cache

Common deployment patterns:

- edge TLS termination at LB/proxy
- re-encryption to backend (mTLS or one-way TLS)
- service mesh sidecars (Envoy) handling transparent mTLS

## Internal Mechanics
### 1) TLS 1.3 handshake mechanics
Major changes vs TLS 1.2:

- RSA key exchange removed; (EC)DHE provides forward secrecy by default.
- full handshake reduced to 1-RTT in normal case (versus typical 2-RTT class in TLS 1.2).
- integrated 0-RTT resumption path.
- reduced/simplified cipher suite space; many handshake messages encrypted earlier.

Nominal TLS 1.3 full 1-RTT exchange:

1. `ClientHello` (versions, cipher suites, key share, ALPN, extensions).
2. `ServerHello` (chosen parameters, key share).
3. Server encrypted flight: `{EncryptedExtensions, Certificate, CertificateVerify, Finished}`.
4. Client sends `{Finished}`.
5. Application data can flow encrypted.

Key derivation:

- ECDHE produces shared secret.
- HKDF expands secret into handshake/application traffic keys.
- Forward secrecy means compromise of long-term certificate key does not decrypt old captures.

0-RTT resumption:

- client sends early data using PSK/session ticket context before full handshake completion.
- server can decrypt early data without waiting for an extra round trip.
- saves RTT for eligible requests.
- replay risk exists; treat 0-RTT requests as replayable and restrict to idempotent operations.

### 2) Certificate chains and PKI
X.509 fields that matter operationally:

- subject / issuer
- public key
- validity (`notBefore`, `notAfter`)
- SAN extension (hostname/IP identities)
- key usage / extended key usage
- signature algorithm and signature

Chain of trust:

- leaf cert (service identity) -> intermediate CA(s) -> root CA.
- intermediates isolate root key exposure; compromised intermediate can be revoked without replacing global root trust.

Verification checks:

1. signature chain builds to trusted root.
2. validity window includes current time.
3. SAN/CN matches target identity (SAN is authoritative in modern validation).
4. revocation/policy checks pass (CRL/OCSP, policy engine dependent).

OCSP stapling note:

- stapling lets the server present recent OCSP status during the handshake, avoiding a separate client-side revocation fetch and reducing both latency and soft-fail ambiguity.

Trust stores:

- OS (`ca-certificates`, `/etc/ssl/certs`)
- NSS/Firefox
- Java keystore
- platform drift between stores is a frequent fleet issue.

Private PKI:

- internal CA stacks (Vault PKI, CFSSL, cert-manager + private issuer).
- internal root/intermediate must be distributed to every client that validates mTLS peers.

### 3) mTLS (Mutual TLS)
What mTLS adds:

- server authenticates to client (standard TLS).
- client also presents certificate; server validates client identity against trusted CA/policy.

Use cases:

- service-to-service auth in meshes (for example Istio and Linkerd), zero-trust networks
- privileged API clients
- East/West traffic identity enforcement

Operational requirements:

- both sides need valid certs from trusted chain.
- EKU and policy must match purpose (client auth vs server auth).
- coordinated rotation is required to avoid partial-trust outages.

Service mesh model:

- sidecar proxies (commonly Envoy) terminate and originate TLS for workload transparently.
- SPIFFE/SPIRE provide workload identities (`spiffe://...`) and SVID certificates.

### 4) Certificate lifecycle management
Validity periods:

- historical public-web certs were commonly 2-year class.
- modern browser ecosystem reduced this to roughly 1-year class (about 398 days in current policy).
- Let's Encrypt commonly issues 90-day certs.
- internal systems may use even shorter-lived certs for risk reduction.

ACME automation:

- protocol for automated issuance/renewal.
- challenge types: `HTTP-01`, `DNS-01` (and others depending CA).
- Kubernetes integration commonly via cert-manager controllers.

Rotation mechanics:

- new cert must be loaded before old expiration.
- graceful reload avoids dropping active TLS sessions.
- existing resumed sessions may continue briefly with prior ticket context while new handshakes use new cert chain.
- SPIFFE SVID lifetimes can be very short (hour-scale), requiring robust automation and clock hygiene.

cert-manager operational objects:

- `Certificate`
- `Issuer` / `ClusterIssuer`
- supports public ACME issuers and private PKI backends (e.g., Vault).

### 5) TLS session resumption
Session tickets (stateless on server farm):

- server issues encrypted ticket to client.
- client presents ticket on reconnect; server recovers session context.
- ticket encryption key consistency/rotation across fleet is critical.

Session IDs (stateful):

- server stores session state indexed by ID.
- across multi-node pool, requires shared cache (for example Redis) or sticky routing to preserve hit rate.

Performance impact:

- resumption avoids expensive full handshake path.
- 0-RTT (where safe) further cuts latency for reconnect-heavy traffic.

### 6) Cipher suites and ALPN
TLS 1.3 suites:

- reduced to five standardized suites:
  - `TLS_AES_128_GCM_SHA256`
  - `TLS_AES_256_GCM_SHA384`
  - `TLS_CHACHA20_POLY1305_SHA256`
  - `TLS_AES_128_CCM_SHA256`
  - `TLS_AES_128_CCM_8_SHA256`
- datacenter deployments most often use the first three.
- key exchange/signature negotiation moved to dedicated extensions (not encoded in suite name like older TLS).

ALPN:

- negotiated in ClientHello/ServerHello extension path.
- selects app protocol such as `h2`, `http/1.1`, `h3`.
- gRPC over TLS typically depends on `h2`; wrong ALPN often appears as app/proxy failure, not cert failure.

TLS 1.2 risks in legacy estates:

- weak/obsolete suites may remain enabled (RC4, export-era compatibility issues, NULL cipher class in misconfigured stacks).
- client/server cipher preference order changes observed behavior and interoperability.

### 7) TLS performance at scale
Handshake cost:

- asymmetric cryptography dominates setup path.
- rough order-of-magnitude figures are workload/hardware dependent (e.g., RSA 2048 ~1 ms, ECDSA P-256 ~0.1 ms, plus shared ECDH cost).

Connection-rate dynamics:

- high new-connection rate can saturate CPU even when steady-state throughput appears moderate.
- keep-alive, pooling, and resumption are critical controls.

Offload options:

- dedicated hardware/SmartNIC/ASIC TLS offload.
- kTLS moves record data path into kernel/NIC while handshake/control often remain userspace.

Termination topology:

- edge termination + plaintext backend can reduce cost but expands trust boundary.
- re-encryption to backend improves defense-in-depth at CPU/latency cost.
- double encryption may be justified for tenant isolation/compliance.

### 8) Common TLS failure modes
- Certificate expired: handshake fails; clock skew can make "valid" cert appear expired/not-yet-valid.
- Hostname mismatch: SAN does not include requested name.
- Incomplete chain: server omits required intermediate; browsers may auto-fetch via AIA while strict clients fail.
- Untrusted root: internal CA not installed in client trust store.
- Session ticket key mismatch: resumption miss spikes after uneven rollout; CPU rises due to full handshakes.
- Version negotiation failure: client/server protocol constraints incompatible (TLS 1.2 vs 1.3 policy mismatch).
- OCSP stapling failure: missing/expired staple can fail strict clients, especially with must-staple semantics.

## Operational Relevance
- TLS correctness is a hard dependency for every request path in modern service stacks.
- Most outages are policy/distribution problems (trust stores, rotation sequencing, version/cipher mismatch), not crypto primitive failures.
- mTLS raises security posture but increases coordination complexity between identity, issuance, rollout, and observability systems.
- Performance depends on connection reuse/resumption strategy as much as raw CPU capacity.

## Debugging / Failure Scenarios
### 1) New internal CA deployed, mTLS still failing
1. Verify clients trust the issuing root/intermediate actually used by peer certs.
2. Check SAN/EKU policy (`clientAuth`/`serverAuth`) on both sides.
3. Confirm full chain presentation by server/sidecar.
4. Validate system clocks and cert validity windows.

### 2) Sudden handshake CPU spike after deployment
1. Check session resumption hit rate before/after rollout.
2. Verify ticket key synchronization/rotation across fleet.
3. Confirm keep-alive and upstream connection pooling behavior.
4. Inspect whether protocol downgrade/ALPN mismatch disabled reuse.

### 3) Browser works, CLI/Java fails
1. Test with `openssl s_client -showcerts` to inspect served chain.
2. Compare client trust stores (OS vs Java vs NSS).
3. Check AIA-fetch assumptions and missing intermediates.
4. Validate hostname/SAN and SNI behavior.

### 4) gRPC handshake succeeds but calls fail
1. Check ALPN negotiated protocol is `h2`.
2. Confirm proxy upstream/downstream TLS settings align.
3. Inspect mTLS authorization policy (SPIFFE ID trust domain, SAN matching).
4. Correlate with stream reset/error codes at proxy layer.

### 5) Intermittent expiry errors across fleet
1. Identify skewed node clocks/NTP drift.
2. Compare cert versions and rollout status by instance.
3. Verify reload hooks actually applied new cert/key.
4. Check overlapping validity windows during rotation.

## Observability
High-signal command set:

```bash
# Inspect handshake, ALPN, and certificate chain
openssl s_client -connect api.example.com:443 -servername api.example.com -showcerts -alpn h2
openssl s_client -connect api.example.com:443 -tls1_3

# Parse cert fields quickly
openssl x509 -in cert.pem -noout -text
openssl x509 -in cert.pem -noout -dates -issuer -subject -ext subjectAltName
openssl x509 -in cert.pem -noout -enddate

# OCSP stapling visibility
openssl s_client -connect api.example.com:443 -servername api.example.com -status

# Runtime socket view
ss -tnp state established '( sport = :443 or dport = :443 )'

# Fast client-side negotiation check
curl -vI https://api.example.com
```

Metrics to track:

1. Handshake rate and handshake latency percentile.
2. Full-handshake vs resumed-session ratio.
3. TLS version and cipher distribution.
4. ALPN negotiation distribution (`h2` vs `http/1.1`).
5. Certificate expiry horizon and issuance/renewal failure counts.
6. mTLS auth failure reason codes (trust, SAN/EKU, policy).

## References
- RFC 8446 (TLS 1.3): https://www.rfc-editor.org/rfc/rfc8446
- RFC 5280 (X.509 PKI): https://www.rfc-editor.org/rfc/rfc5280
- RFC 7301 (ALPN): https://www.rfc-editor.org/rfc/rfc7301
- RFC 8555 (ACME): https://www.rfc-editor.org/rfc/rfc8555
- SPIFFE/SPIRE specifications: https://spiffe.io/docs/latest/spiffe-about/overview/
- cert-manager documentation: https://cert-manager.io/docs/
- OpenSSL `s_client` reference: https://www.openssl.org/docs/manmaster/man1/openssl-s_client.html
- Let's Encrypt documentation: https://letsencrypt.org/docs/
- Cloudflare TLS 1.3 overview: https://blog.cloudflare.com/rfc-8446-aka-tls-1-3/
- Brendan Gregg TLS/performance analysis resources (including Systems Performance): https://www.brendangregg.com/

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from TLS and Certificates on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where TLS and Certificates is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where TLS and Certificates is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
