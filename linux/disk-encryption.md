---
type: handbook
tier: advanced
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs:
  - linux/foundations.md
---

# Disk Encryption and TPM-Backed Unlock

## Key Questions
Questions this page equips you to answer:

1. What exactly happens on the read and write path when a filesystem sits on top of a LUKS2 dm-crypt volume?
2. Why is LUKS2 with Argon2id materially stronger against offline brute-force than LUKS1 defaults?
3. How do key slots, KDF parameters, and the master key interact, and why does adding a passphrase not re-encrypt user data?
4. Which PCRs should be bound for TPM auto-unlock in a Secure Boot environment, and what operational breakages should you expect after updates?
5. What is the difference between verified boot and measured boot, and why do both matter for encrypted-root systems?
6. How do you design fallback and recovery so TPM auto-unlock failures do not create fleet-wide outages?
7. How do clevis+tang and TPM-only unlock differ in threat model and operational dependencies?
8. How do you validate that a host is in a trusted boot state before releasing disk keys or secrets remotely?
9. Which commands provide enough evidence to debug a failed boot-time unlock without exposing key material?
10. What encryption and integrity choices should you make for high-throughput infrastructure versus tamper-resistance requirements?

## Mental Model
Disk encryption on Linux is a layered control plane:

1. Device mapper provides virtual block devices.
2. dm-crypt provides sector-level encryption/decryption transform.
3. LUKS provides standardized on-disk key management (headers, key slots, metadata).
4. TPM2 and/or network-bound mechanisms automate key release only under trusted conditions.

The encrypted data path is fast and transparent once unlocked; the hard engineering problem is key release policy and lifecycle operations (updates, rollbacks, recovery).

## Control Flow / Architecture
Steady-state I/O path:

`application -> VFS -> page cache -> dm-crypt (decrypt/encrypt) -> underlying block device`

1. Application issues read/write.
2. VFS and page cache handle filesystem path.
3. Block request reaches dm-crypt target in device mapper stack.
4. dm-crypt decrypts on read / encrypts on write.
5. Request is sent to underlying block device.
6. Filesystem sees decrypted blocks via `/dev/mapper/<name>`.

Boot-time unlock path (typical server):

1. UEFI firmware starts boot chain.
2. Secure Boot verifies signed boot components.
3. Measured boot extends hashes into TPM PCRs.
4. initramfs starts `systemd-cryptsetup`.
5. TPM2 token is attempted first; if policy matches PCRs, key unseals.
6. If TPM unseal fails, passphrase/keyfile slot fallback is used.
7. Root filesystem mounts and normal systemd boot continues.

## Internal Mechanics
### 1) dm-crypt and device mapper
Device mapper is the kernel framework for virtual block devices. Multiple storage features are implemented as dm targets:

- dm-crypt
- LVM
- dm-raid
- dm-multipath

dm-crypt specifics:

- dm-crypt is a device-mapper target that applies transparent block encryption.
- It operates below filesystem level, so ext4/xfs/btrfs are unaware of ciphertext details.
- Opened encrypted devices are exposed as `/dev/mapper/<name>` and consumed like ordinary block devices.

Data-path implication:

- Encryption is on block I/O path, not on per-file syscall API, so all filesystems and tools above it inherit encryption at rest.

### 2) LUKS (Linux Unified Key Setup)
LUKS is the standardized key-management layer on top of dm-crypt.

LUKS1 vs LUKS2:

- LUKS1:
  - simpler metadata layout
  - PBKDF2-only key-derivation model
  - wide compatibility with older tooling
- LUKS2:
  - Argon2id support (memory-hard)
  - JSON metadata area and extensibility
  - token support (for TPM/FIDO/other integrations)
  - integrity integration with dm-integrity

On-disk structure (conceptual):

1. Header metadata:
   - magic/version
   - cipher and mode (for example `aes-xts-plain64`)
   - KDF parameters
   - keyslot metadata
2. Key slots:
   - up to 8 slots in LUKS1
   - up to 32 slots in LUKS2
   - each slot stores encrypted master-key material, protected by per-slot KDF output
3. Master key:
   - actual bulk-encryption key used by dm-crypt for sectors
   - not stored in plaintext on disk

Key derivation path:

1. User passphrase (or keyfile) is input.
2. Slot salt + KDF (`Argon2id` or `PBKDF2`) derives slot key.
3. Slot key decrypts master key for that slot.
4. Master key is loaded into kernel key context and used for data I/O.

Cipher guidance:

- `aes-xts-plain64` is common default for disk sectors.
- Avoid new CBC deployments for block-device encryption.

Integrity mode:

- LUKS2 with `--integrity` can add authenticated sectors (via dm-integrity integration).
- This improves detection of silent corruption and some tamper/replay scenarios, at capacity/performance cost.

### 3) `cryptsetup` operations
```bash
# Create LUKS2 container
cryptsetup luksFormat --type luks2 --pbkdf argon2id /dev/sdX

# Open (decrypt)
cryptsetup open /dev/sdX cryptname

# Close
cryptsetup close cryptname

# Add a key slot (second passphrase or keyfile)
cryptsetup luksAddKey /dev/sdX

# Inspect header
cryptsetup luksDump /dev/sdX

# Benchmark KDF parameters
cryptsetup benchmark

# Online re-encryption (LUKS2 only)
cryptsetup reencrypt /dev/sdX
```

Operational notes:

- `luksAddKey` usually updates only keyslot metadata; data blocks are not re-encrypted just because a new passphrase is added.
- `reencrypt` is an I/O-heavy, risk-sensitive operation; schedule maintenance windows and verify backups.

### 4) TPM2 fundamentals
TPM2 provides hardware/firmware-rooted security primitives:

- key generation and protected storage
- secure random numbers
- sealing/unsealing bound to platform state
- attestation (quote/signature over measured state)

PCR behavior:

- PC-class TPM2 implementations expose a PCR bank with at least 24 PCR indices.
- TPM PCRs are extended, not overwritten.
- Extension formula is hash-chain style (newPCR depends on previous PCR and new measurement), creating tamper-evident measurement history.

Typical PCR roles in PC/server boot chains (platform/profile dependent):

- PCR 0: firmware code
- PCR 1: firmware configuration
- PCR 2: option ROM code
- PCR 4: bootloader/EFI app measurement
- PCR 7: Secure Boot policy/state
- PCR 8-9: GRUB config/kernel command-line measurements when configured

Sealing model:

- Secret is sealed with policy tied to chosen PCR values.
- TPM unseals only when current measured state matches policy.
- If boot chain changes (tamper or expected update), unseal can fail by design.

Use case:

- seal LUKS unlock secret to known-good boot measurements so stolen disk alone is insufficient for decryption.

### 5) TPM-backed automatic LUKS unlock
Using `systemd-cryptenroll` (systemd 248+):

```bash
# Enroll TPM2, binding to PCRs 0+2+4+7 (firmware + bootloader + Secure Boot)
systemd-cryptenroll --tpm2-device=auto --tpm2-pcrs=0+2+4+7 /dev/sdX

# On boot, systemd-cryptsetup tries TPM2 slot first, falls back to passphrase
```

Lifecycle behavior:

- TPM token occupies a LUKS2 slot/token entry.
- Keep at least one human recovery method (passphrase/keyfile) separate from TPM policy.

clevis + tang (NBDE):

- clevis: client framework binding LUKS auto-unlock to policy pins (TPM2, tang, SSS).
- tang: network service contributing cryptographic material; does not store client plaintext secrets.
- Use case: require datacenter network reachability for unlock so stolen/offline disk cannot be unlocked.

Measured vs verified boot:

- Verified boot (Secure Boot): blocks unsigned/untrusted boot components.
- Measured boot: records hashes into PCRs for later attestation and policy gating.

Both together provide stronger assurance than either alone.

### 6) Remote attestation
Remote attestation answers: "Is this node in an expected measured state?"

Mechanism:

1. Verifier sends nonce/challenge.
2. Node requests TPM quote over selected PCRs using attestation key.
3. Verifier checks signature and compares PCR values to approved baseline.

Use cases:

- Google's ATTEST-style fleet integrity verification programs
- confidential compute trust workflows (for example AMD SEV / Intel TDX ecosystems)
- key-release gating to only measured, compliant hosts

Tooling:

- `tpm2_quote`, `tpm2_verifysignature` (tpm2-tools)
- Keylime for larger fleet attestation and policy orchestration

### 7) Full stack integration and update lifecycle
Typical stack:

`UEFI Secure Boot -> GRUB (measured) -> kernel (verified) -> initramfs runs systemd-cryptsetup -> TPM2 unseals LUKS master key -> real root mounts -> systemd userspace`

1. UEFI and Secure Boot validate signed boot components.
2. Measured boot extends component hashes into TPM PCRs.
3. GRUB and kernel/initramfs stage the early userspace unlock path.
4. `systemd-cryptsetup` requests TPM unseal and activates encrypted root.
5. Real root mounts and normal systemd boot continues.

What commonly breaks TPM auto-unlock (expected security behavior):

- kernel image/initramfs changes
- bootloader binary or `grub.cfg` changes
- Secure Boot DB/KEK/policy rotation
- firmware updates

Recovery path:

1. unlock with fallback passphrase slot
2. verify intended boot chain change
3. re-enroll TPM policy/token for new PCR baseline

### 8) Observability and debugging commands
```bash
cryptsetup luksDump /dev/sdX          # header, slots, tokens
systemd-cryptenroll --list /dev/sdX   # enrolled tokens
tpm2_pcrread sha256                   # current PCR values
tpm2_eventlog /sys/kernel/security/tpm0/binary_bios_measurements  # firmware measurement log
dmsetup table --showkeys              # show dm-crypt target config (requires root)
journalctl -b -u systemd-cryptsetup@* # boot-time LUKS unlock logs
```

Safety note:

- `dmsetup table --showkeys` can expose sensitive key material; restrict access and avoid logging raw output to shared systems.

## Operational Relevance
- Principal-level infra teams need predictable key release behavior across firmware, kernel, and bootloader updates.
- AI/HPC/quant fleets often optimize unattended boot; TPM/NBDE policies must avoid trading availability for weak trust boundaries.
- Attestation-linked unlock patterns help enforce that only measured/approved hosts can access encrypted data volumes.
- Encryption design is a reliability problem as much as a security problem: recovery slots, rollout sequencing, and observability are mandatory.

## Debugging / Failure Scenarios
### 1) Host no longer auto-unlocks after update
1. Check boot logs: `journalctl -b -u systemd-cryptsetup@*`.
2. Compare current PCRs: `tpm2_pcrread sha256`.
3. Confirm expected change (firmware/kernel/bootloader policy).
4. Unlock with fallback passphrase.
5. Re-enroll TPM token with intended PCR policy.

### 2) `cryptsetup open` fails with wrong key message
1. Inspect slots: `cryptsetup luksDump /dev/sdX`.
2. Verify intended slot enabled and not corrupted.
3. Benchmark and tune KDF only after correctness checks.
4. Validate keyboard layout/input method in early boot environments.

### 3) Unexpected unlock prompt on some nodes only
1. Compare `systemd-cryptenroll --list` outputs between good and bad nodes.
2. Check Secure Boot and firmware versions.
3. Verify PCR policy is consistent with platform generation and bootloader measurement behavior.

### 4) Suspected tampering vs routine config drift
1. Parse event log: `tpm2_eventlog ...`.
2. Compare measured components against change window.
3. If unknown measurements appear, treat as security incident and revoke trust baseline.

### 5) Re-encryption rollout risk
1. Validate backups and recovery keys before `cryptsetup reencrypt`.
2. Stage rollout by node class.
3. Monitor I/O latency and boot fallback paths during change window.

## Observability
Steady-state signals to collect:

1. LUKS slot/token inventory drift (`luksDump`, `systemd-cryptenroll --list`).
2. TPM PCR baseline drift per host role.
3. Boot-time unlock success/fallback rates from `systemd-cryptsetup` logs.
4. dm-crypt device mapping state and performance impact (I/O latency, queueing).
5. Firmware/bootloader/kernel version correlation with unlock failures.

Minimal periodic checks:

```bash
cryptsetup luksDump /dev/sdX
systemd-cryptenroll --list /dev/sdX
tpm2_pcrread sha256
journalctl -u systemd-cryptsetup@* --since "-24h"
```

## References
- cryptsetup project and LUKS docs: https://gitlab.com/cryptsetup/cryptsetup
- LUKS2 on-disk format specification: https://gitlab.com/cryptsetup/cryptsetup/-/blob/main/docs/on-disk-format-luks2.pdf
- `systemd-cryptenroll` manual (freedesktop): https://www.freedesktop.org/software/systemd/man/latest/systemd-cryptenroll.html
- TPM2 Software Stack documentation: https://tpm2-software.github.io/
- tpm2-tools command docs (`tpm2_quote`, `tpm2_verifysignature`, `tpm2_eventlog`):
  - https://tpm2-tools.readthedocs.io/en/latest/man/tpm2_quote.1/
  - https://tpm2-tools.readthedocs.io/en/latest/man/tpm2_verifysignature.1/
  - https://tpm2-tools.readthedocs.io/en/latest/man/tpm2_eventlog.1/
- clevis documentation: https://github.com/latchset/clevis
- tang documentation: https://github.com/latchset/tang
- TCG PC Client Platform Firmware Profile (PCR usage reference): https://trustedcomputinggroup.org/wp-content/uploads/TCG_PCClient_PFP_r1p05_05_3feb20.pdf
- LWN on measured boot and TPM ecosystem:
  - https://lwn.net/Articles/1032026/
  - https://lwn.net/Articles/870198/
  - https://lwn.net/Articles/674650/
  - https://lwn.net/Articles/706960/
- Keylime attestation project: https://keylime.dev/
- Keylime source and docs: https://github.com/keylime/keylime

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Disk Encryption and TPM-Backed Unlock on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Disk Encryption and TPM-Backed Unlock is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Disk Encryption and TPM-Backed Unlock is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
