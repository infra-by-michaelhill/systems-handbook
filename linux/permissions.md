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

# Linux Permissions, Capabilities, and Isolation

## Key Questions
Questions this page equips you to answer:

1. How do real UID/GID, effective UID/GID, and filesystem permission bits combine during an actual access check?
2. How can a service bind port 80 without running as root, and what is the least-privilege way to do it?
3. Why can `chmod 777` still fail to grant access when SELinux/AppArmor policy is enforcing?
4. What is the difference between `CapPrm`, `CapEff`, `CapBnd`, and ambient capabilities, and where do these sets break across `execve()`?
5. How do ACL mask entries silently reduce named-user permissions and create "looks-correct but denied" incidents?
6. How do Docker capability drops and seccomp defaults interact when debugging container startup failures?
7. Which privilege-escalation paths are most common with SUID binaries and sudo misconfiguration?
8. Why is `CAP_SYS_ADMIN` considered dangerous, and what narrower capabilities can replace it for common workloads?
9. How does user-namespace root differ from host root, and where does that boundary still leak risk?
10. What is the fastest on-host workflow to explain `EPERM` vs `EACCES` vs MAC policy denial during incidents?

## Mental Model
Linux authorization is layered, not singular.

1. DAC (owner/group/other bits, ACLs, UID/GID) is the first gate.
2. Capabilities split privileged operations into specific bits instead of all-or-nothing root.
3. seccomp controls which syscalls a process may invoke.
4. MAC systems (SELinux/AppArmor) apply policy that can override DAC allow decisions.
5. Namespaces scope privilege so root inside a container may still be unprivileged on host.

Most production permission bugs are cross-layer bugs where one layer allows and another denies.

## Control Flow / Architecture
Typical permission decision path for a process:

1. Process attempts operation (open file, bind socket, mount fs, ptrace process, etc.).
2. Kernel checks identity context (real/effective/saved IDs, supplementary groups).
3. Kernel applies DAC checks (mode bits + ACL mask logic).
4. If operation is privilege-gated, kernel checks capability bit(s) in effective set.
5. If seccomp filter exists, syscall can still be blocked regardless of DAC/capabilities.
6. If SELinux/AppArmor policy is enforcing, policy decision can deny operation.
7. Kernel returns success or `EACCES`/`EPERM`; audit logs may include policy reason.

Containerized path adds user-namespace/cgroup context and often Docker/Kubernetes defaults (capability drops + seccomp profile + AppArmor/SELinux labels).

## Internal Mechanics
### 1) DAC (Discretionary Access Control)
Permissions are represented as `rwx` triplets for:

- owner (`u`)
- group (`g`)
- other (`o`)

Representation:

- Symbolic: `rwxr-x---`
- Octal: `750`

Mode math examples:

- file `0644`: owner read/write, group read, other read
- file `0755`: owner rwx, group rx, other rx
- dir `0770`: owner/group full, other none

Identity details that matter:

- real UID/GID: who started the process
- effective UID/GID: who is used for access checks
- saved set-user-ID/set-group-ID: allows controlled privilege drop/restore patterns

Key syscalls:

- `setuid(2)`, `setreuid(2)`, `setresuid(2)`
- analogous group calls (`setgid`, `setresgid`, etc.)

`umask` controls default permission removal on creation:

- file creation baseline is `0666` (no execute bit by default)
- directory baseline is `0777`
- example: `umask 022` -> new files become `0644`, dirs become `0755`

### 2) Special permission bits
Special mode bits:

- SUID (`4xxx`): execute file with file owner's effective UID
- SGID (`2xxx`): execute file with file group's effective GID
- Sticky (`1xxx` on dirs): only owner (or root) can remove/rename entries

Operational examples:

- `/usr/bin/passwd` historically uses SUID root to update protected passwd/shadow state.
- SGID directories enforce shared-group ownership for collaborative write trees.
- `/tmp` uses sticky bit to prevent users deleting each other's files.

Security implication:

- SUID/SGID binaries are high-value escalation surfaces (path injection, unsafe env handling, TOCTOU bugs, unsafe library loading).

Audit SUID binaries:

```bash
find / -perm -4000 -type f 2>/dev/null
```

### 3) POSIX ACLs
ACLs extend basic owner/group/other model with named users/groups.

Core commands:

```bash
getfacl /shared/data
setfacl -m u:alice:rwx /shared/data
setfacl -m d:g:ml-team:rwx /shared/data
```

Important mechanics:

- ACL `mask` limits effective permissions for named users/groups and owning group.
- Default ACLs on directories are inherited by newly created children.

Common failure mode:

- ACL entry appears to grant `rwx`, but effective rights are reduced by restrictive mask.

Use case:

- Multi-tenant shared datasets where each team needs specific subdirectory rights without creating many Unix groups.

### 4) Linux capabilities
Capabilities split root into granular privileges (roughly 40+ bits, kernel-version dependent).

Capability sets:

- permitted (`CapPrm`): capabilities process may potentially use
- effective (`CapEff`): capabilities currently active for checks
- inheritable (`CapInh`): capabilities eligible to pass across `execve`
- bounding (`CapBnd`): hard upper ceiling for capabilities a process can gain
- ambient (`CapAmb`): capabilities kept across `execve` for non-privileged binaries (Linux 4.3+)

Key capabilities to know:

- `CAP_NET_ADMIN`: network config, routing, firewall operations
- `CAP_NET_BIND_SERVICE`: bind ports < 1024
- `CAP_NET_RAW`: raw sockets and packet capture
- `CAP_SYS_ADMIN`: broad "catch-all" admin operations (mount, many ioctls, namespaces, and more)
- `CAP_SYS_PTRACE`: ptrace other processes, read `/proc/<pid>/mem`
- `CAP_SYS_NICE`: set RT policy/priority and advanced scheduling controls
- `CAP_SYS_RESOURCE`: raise limits, quota/resource overrides
- `CAP_DAC_OVERRIDE`: bypass DAC file permission checks
- `CAP_CHOWN`: arbitrary ownership changes
- `CAP_KILL`: signal arbitrary processes
- `CAP_SETUID` / `CAP_SETGID`: arbitrary UID/GID changes
- `CAP_AUDIT_WRITE`: write audit records
- `CAP_PERFMON` (Linux 5.8+): privileged perf use without full `CAP_SYS_ADMIN`
- `CAP_BPF` (Linux 5.8+): privileged BPF operations without full `CAP_SYS_ADMIN`

Inspection and manipulation:

```bash
getcap -r /usr/bin 2>/dev/null
setcap cap_net_bind_service=+ep /usr/local/bin/myserver
cat /proc/<pid>/status | rg '^Cap(Prm|Eff|Bnd|Inh|Amb):'
capsh --decode=0000000000000400
```

Container relevance:

- Docker/Kubernetes workloads usually run with a reduced capability set.
- Add only required bits (`--cap-add`) and explicitly drop risky ones (`--cap-drop`).

### 5) seccomp-bpf
seccomp filters restrict syscall surface per thread/process using BPF predicates.

Common activation path:

- `prctl(PR_SET_SECCOMP, SECCOMP_MODE_FILTER, &prog)`

Actions include:

- `SECCOMP_RET_ALLOW`
- `SECCOMP_RET_KILL_PROCESS`
- `SECCOMP_RET_ERRNO`
- `SECCOMP_RET_TRAP`
- `SECCOMP_RET_TRACE`

Operational points:

- libseccomp provides higher-level API for policy generation.
- Docker default seccomp profile blocks roughly dozens of high-risk syscalls (historically around mid-40s, including examples like `keyctl`, `add_key`, and ptrace-related paths), but exact list varies by runtime version.

Inspection:

```bash
cat /proc/<pid>/status | rg '^Seccomp|^Seccomp_filters'
# Optional tooling
seccomp-tools dump /path/to/program 2>/dev/null
```

### 6) SELinux basics (reference level)
SELinux is MAC: policy decisions can deny access even when DAC allows it.

Model:

- Context format: `user:role:type:level`
- Type Enforcement is primary mechanism: process type must be allowed to access target type.

Core commands:

```bash
getenforce
setenforce 0   # permissive (for debugging only)
setenforce 1   # enforcing
ausearch -m avc -ts recent
audit2allow -a
```

Platforms:

- Common on RHEL/Fedora and Android-derived systems.

### 7) AppArmor basics (reference level)
AppArmor is path-based MAC.

Model:

- Profiles in `/etc/apparmor.d/`
- Modes: enforce or complain

Core commands:

```bash
aa-status
sudo aa-complain /etc/apparmor.d/usr.sbin.nginx
sudo aa-enforce /etc/apparmor.d/usr.sbin.nginx
```

Platforms:

- Common on Ubuntu/Debian and frequently used with containers.

### 8) Privilege-escalation patterns and defenses
Common escalation paths:

- SUID binary bugs:
  - unsafe PATH use
  - library/env injection
  - race conditions (TOCTOU)
- sudo misconfiguration:
  - broad `NOPASSWD`
  - unsafe `sudoedit` rules
  - permissive `env_keep` combined with dangerous env vars
- kernel exploit chain:
  - local bug -> gain kernel execution or broad capabilities (`CAP_SYS_ADMIN`)

Defensive controls:

- Minimize SUID footprint.
- Replace root with file capabilities where possible.
- Keep seccomp and MAC profiles enabled for untrusted services.
- Use user namespaces/rootless containers when possible.
- Continuously audit privileged binaries and sudo policy.

### 9) User namespaces and privilege boundaries
User namespaces remap identity:

- process can be UID 0 inside namespace while mapped to unprivileged UID outside.
- rootless containers use this to provide "container root" without host root.

Security boundary:

- Capabilities are namespaced; capability power is scoped to namespace objects.
- Some operations still require host-level privilege or kernel support and remain blocked.

Operational implication:

- "Container runs as root" does not automatically imply host-root capability, but kernel vulnerabilities or misconfigured namespace delegation can still break isolation.

## Operational Relevance
- AI/HPC/quant workloads often run mixed trust domains on shared nodes; capability and namespace scoping prevents one service from becoming cluster-admin by mistake.
- GPU and low-latency services need specific privileges (`CAP_SYS_NICE`, `CAP_NET_BIND_SERVICE`) without broad root access.
- Misconfigured seccomp/MAC policies are a common source of production startup failures after base-image or kernel upgrades.
- SUID/sudo policy drift is a recurrent escalation risk in long-lived infrastructure fleets.

## Debugging / Failure Scenarios
### 1) Service cannot read file despite expected mode bits
Goal: isolate DAC vs ACL vs MAC denial.

```bash
id
ls -l /path/to/file
getfacl /path/to/file
cat /proc/self/status | rg '^Cap(Prm|Eff|Bnd|Amb):'
ls -Z /path/to/file 2>/dev/null || true
```

If DAC looks open but access still denied, check SELinux/AppArmor audit logs.

### 2) Non-root service fails to bind port 80
Goal: avoid full root while enabling low-port bind.

```bash
getcap /usr/local/bin/myserver
setcap cap_net_bind_service=+ep /usr/local/bin/myserver
```

If still denied in container, verify capability not dropped by runtime.

### 3) Container gets `EPERM` on expected syscall
Goal: verify seccomp and capability profile.

```bash
cat /proc/<pid>/status | rg 'Seccomp|Cap(Prm|Eff|Bnd|Amb)'
docker inspect <container> | rg -n 'CapAdd|CapDrop|SecurityOpt|seccomp'
```

Then compare against runtime seccomp profile and required syscall set.

### 4) Shared directory access works for one user but not another
Goal: check ACL mask and SGID behavior.

```bash
ls -ld /shared/project
getfacl /shared/project
```

Look for restrictive ACL `mask::` or missing default ACL inheritance.

### 5) Suspicious privilege surface audit
Goal: identify escalation entry points quickly.

```bash
find / -perm -4000 -type f 2>/dev/null
sudo -l
getcap -r / 2>/dev/null
```

Review for unnecessary privileged binaries and broad sudo grants.

## Observability
High-value security/permission telemetry:

1. AVC/AppArmor deny rates over time (policy drift indicators).
2. Counts of privileged binaries (SUID/SGID/file capabilities) per host image.
3. Seccomp deny events by service version.
4. Capability set drift in containers after deployment changes.
5. Unexpected UID/GID transitions in long-running services.

Useful commands:

```bash
cat /proc/<pid>/status | rg 'Uid|Gid|Cap|Seccomp'
ausearch -m avc -ts recent 2>/dev/null || true
journalctl -k | rg -i 'apparmor|avc|denied|seccomp'
getcap -r /usr/bin 2>/dev/null
find / -perm -4000 -type f 2>/dev/null
```

For incident response, capture identity context, capability sets, and MAC/seccomp state before changing policy.

## References
- `capabilities(7)` man page: https://man7.org/linux/man-pages/man7/capabilities.7.html
- Linux capabilities overview (man7): https://man7.org/linux/man-pages/man7/capabilities.7.html
- `seccomp(2)` man page: https://man7.org/linux/man-pages/man2/seccomp.2.html
- libseccomp project: https://github.com/seccomp/libseccomp
- Docker security overview (capabilities): https://docs.docker.com/engine/security/#linux-kernel-capabilities
- Docker seccomp profile docs: https://docs.docker.com/engine/security/seccomp/
- SELinux project: https://selinuxproject.org/page/Main_Page
- RHEL SELinux user guide: https://docs.redhat.com/en/documentation/red_hat_enterprise_linux/9/html/using_selinux/index
- AppArmor project: https://apparmor.net/
- Ubuntu AppArmor guide: https://ubuntu.com/server/docs/security-apparmor
- LWN, capabilities and securebits discussion: https://lwn.net/Articles/486306/
- LWN, user namespaces overview: https://lwn.net/Articles/532593/
- `setuid(2)` man page: https://man7.org/linux/man-pages/man2/setuid.2.html
- `setresuid(2)` man page: https://man7.org/linux/man-pages/man2/setresuid.2.html
- `user_namespaces(7)` man page: https://man7.org/linux/man-pages/man7/user_namespaces.7.html
- `setfacl(1)` and `getfacl(1)` man pages: https://man7.org/linux/man-pages/man1/setfacl.1.html and https://man7.org/linux/man-pages/man1/getfacl.1.html

## Labs
**Hands-on Lab**
Reproduce or inspect the primary mechanisms from Linux Permissions, Capabilities, and Isolation on a local or lab system. Capture the exact commands, key outputs, and the boundary conditions that change the observed behavior.

**Incident Drill**
Investigate a production failure where Linux Permissions, Capabilities, and Isolation is the leading suspect. Build a first-pass triage tree, identify the highest-signal checks, and choose the least risky mitigation.

**Design Prompt**
Design an environment or service where Linux Permissions, Capabilities, and Isolation is a core scaling, reliability, or performance constraint. State the tradeoffs, failure modes, and observability signals you would prioritize.
