---
type: reference
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 30m
prereqs: []
---

# Linux Foundations

## Purpose
Compact Linux reference for baseline concepts that the rest of the section assumes.

## When To Use This
Use this before the deeper Linux pages if any basic process, filesystem, permission, or systemd concept is not fully mechanical yet.

## Reference

This page is a compact reference for the Linux fundamentals that the rest of this section assumes. If a topic here is unfamiliar, read this page before the deeper files. If it is familiar, use it as a quick reference for precise definitions and command syntax.

## Core Mental Model
Linux is a resource multiplexer before it is a syscall catalog.

- The scheduler multiplexes CPU time.
- The virtual memory subsystem multiplexes DRAM and address space.
- The VFS multiplexes storage and namespace.
- Namespaces and cgroups multiplex isolation and limits.

Useful calibration:
- A simple syscall on a modern x86 server often lands in roughly the `~100-200 ns` class when it stays on the fast path.
- Busy production nodes can handle interrupt rates in the `~1M+/s` class, which is why `/proc/interrupts`, softirq load, and driver placement matter operationally.
- `/proc` and `/sys` are not "files on disk"; they are live kernel data structures rendered through file semantics for tooling and automation.

---

## Filesystem Hierarchy

The Linux filesystem is a single rooted tree. Key top-level directories:

| Path | Contents |
|------|----------|
| `/bin`, `/sbin`, `/usr/bin` | User and system executables |
| `/lib`, `/usr/lib` | Shared libraries |
| `/etc` | System-wide configuration files |
| `/var` | Variable data: logs, spools, runtime state that persists across reboots |
| `/run` | Runtime state for the current boot (tmpfs; cleared on reboot) |
| `/tmp` | Temporary files (tmpfs or disk-backed, cleared on reboot or periodically) |
| `/home` | User home directories |
| `/root` | Root user's home directory |
| `/dev` | Device nodes (block devices, char devices, pseudo-devices like `/dev/null`, `/dev/urandom`) |
| `/proc` | Kernel-exported process and system state (virtual; no disk backing) |
| `/sys` | Kernel object model: devices, drivers, buses, cgroups, power, topology |
| `/boot` | Kernel images, initramfs, bootloader files |
| `/mnt`, `/media` | Mount points for temporary or removable storage |

Special filesystems:

- `/proc`: populated by the kernel, not stored on disk. Reading `/proc/meminfo` queries the kernel directly.
- `/sys` (sysfs): exposes the kernel device model. Writing to `/sys/block/<dev>/queue/scheduler` changes I/O scheduler at runtime.
- `/dev` (devtmpfs + udev): device nodes are created/removed as hardware is detected.
- `/run` (tmpfs): replaces older `/var/run`. Fast and always present after early boot.

---

## Process Fundamentals

Every running program is a process. Key identifiers:

- **PID**: unique process ID.
- **PPID**: parent process ID. Processes form a tree rooted at PID 1 (init/systemd).
- **PGID**: process group ID. Shell pipelines share a process group for signal delivery.
- **SID**: session ID. A login session and its children.

Standard file descriptors every process inherits:

- FD 0: `stdin`
- FD 1: `stdout`
- FD 2: `stderr`

Process lifecycle:

1. Parent calls `fork()` or `clone()` to create a child.
2. Child calls `exec()` to replace its image with a new program.
3. Child exits with an exit code (0 = success, non-zero = error).
4. Parent calls `wait()` to collect exit status; until then, child is a **zombie** (entry in process table only).
5. If parent exits first, PID 1 adopts orphaned children and reaps them.

Process states visible in `ps` or `/proc/<pid>/status`:

| State | Meaning |
|-------|---------|
| `R` | Running or runnable |
| `S` | Interruptible sleep (waiting for event, can be woken by signal) |
| `D` | Uninterruptible sleep (usually blocked on I/O or kernel resource; cannot be killed) |
| `Z` | Zombie (exited, not yet reaped) |
| `T` | Stopped (by signal or debugger) |

---

## User and Session Model

Every process runs under a user identity:

- **UID 0** (root): bypasses most permission checks; can do almost anything.
- **Real UID**: who the process actually belongs to (set at login).
- **Effective UID**: what is checked for permission decisions. Differs from real UID when setuid binaries are involved.
- **Supplementary groups**: a process can belong to multiple groups beyond its primary GID.

Key identity files:

- `/etc/passwd`: username, UID, GID, home, shell. Passwords not here on modern systems.
- `/etc/shadow`: hashed passwords (root-readable only).
- `/etc/group`: group name, GID, member list.

Login session flow:

1. User authenticates (PAM modules verify credentials).
2. Shell starts as login shell; reads `/etc/profile`, `~/.profile`, `~/.bashrc` etc.
3. Environment variables are inherited by child processes.
4. Session ends when shell exits; kernel cleans up session state.

`sudo` executes a command with elevated privilege based on `/etc/sudoers` policy.
`su` switches to another user identity in the current terminal.

---

## File Types

`ls -l` shows file type as the first character of the permission string:

| Char | Type |
|------|------|
| `-` | Regular file |
| `d` | Directory |
| `l` | Symbolic link |
| `b` | Block device (e.g. `/dev/sda`) |
| `c` | Character device (e.g. `/dev/tty`) |
| `p` | Named pipe (FIFO) |
| `s` | Unix domain socket |

Symbolic links: a file containing a path to another target. Broken if target is deleted.
Hard links: a directory entry pointing to the same inode as another entry. Inode's link count tracks references; space is freed only when link count reaches zero AND no open FDs remain.

---

## Basic Permissions

Every file has:

- **Owner** (user)
- **Group**
- **Mode bits**: read (`r`), write (`w`), execute (`x`) for each of owner / group / other

```
-rwxr-x---  1 alice devs  4096 Jan 1 00:00 script.sh
 ^^^           owner: rwx (7)
    ^^^        group: r-x (5)
       ^^^     other: --- (0)
```

Octal: `chmod 750 file` sets owner=7 (rwx), group=5 (r-x), other=0 (---).

Common patterns:

- `644`: files readable by everyone, writable by owner only.
- `755`: executable/directory accessible by all, writable by owner.
- `600`: private file (SSH keys, secrets).
- `700`: private directory.

`chown user:group file` changes ownership.
`chown -R` recurses into directories.

Special bits (covered in depth in [permissions.md](permissions.md)):
- SUID (`4xxx`): execute as file owner.
- SGID (`2xxx`): execute as file group; on directories, new files inherit group.
- Sticky (`1xxx`): on directories, only owner can remove own files (used on `/tmp`).

---

## systemd Basics

systemd is the init system (PID 1) on most modern Linux distributions. It manages services, mounts, timers, sockets, and dependencies.

### Unit types

| Type | Extension | Purpose |
|------|-----------|---------|
| service | `.service` | A daemon or one-shot process |
| socket | `.socket` | Socket activation (starts service on first connection) |
| timer | `.timer` | Cron-like scheduled execution |
| mount | `.mount` | Filesystem mount point |
| target | `.target` | Grouping/dependency anchor (like runlevels) |
| path | `.path` | Triggers unit on filesystem path changes |
| slice | `.slice` | cgroup resource hierarchy node |

### Essential `systemctl` commands

```bash
systemctl status nginx          # show unit state, recent log lines
systemctl start nginx           # start unit now
systemctl stop nginx            # stop unit now
systemctl restart nginx         # stop then start
systemctl reload nginx          # send SIGHUP to reload config without restart
systemctl enable nginx          # create symlink to start at boot
systemctl disable nginx         # remove boot symlink
systemctl daemon-reload         # re-read unit files after editing
systemctl list-units --type=service --state=running
systemctl list-units --failed
systemctl show nginx -p ExecStart,MainPID,ActiveState
```

### Unit file anatomy

```ini
[Unit]
Description=My Service
After=network.target          # start after this dependency is active
Wants=network.target          # soft dependency (won't fail if missing)

[Service]
Type=simple                   # forking | simple | notify | oneshot | idle
ExecStart=/usr/bin/myservice --config /etc/myservice.conf
ExecReload=/bin/kill -HUP $MAINPID
User=myservice
Restart=on-failure
RestartSec=5s
Environment=LOG_LEVEL=info

[Install]
WantedBy=multi-user.target    # target that pulls this in at boot
```

`Type=notify` means the service calls `sd_notify(READY=1)` when ready; systemd waits for this before declaring it active.
`Type=forking` means the process forks and the parent exits; systemd tracks the child PID.

### journald

journald is systemd's structured log collector. It receives stdout/stderr from services plus kernel messages.

```bash
journalctl -u nginx                    # logs for one unit
journalctl -u nginx -f                 # follow (tail -f style)
journalctl -b                          # logs from current boot
journalctl -b -1                       # logs from previous boot
journalctl --since "1 hour ago"
journalctl -p err                      # errors and above
journalctl -k                          # kernel messages only (dmesg equivalent)
journalctl --disk-usage
```

---

## Shell and Environment

### Environment variables

Inherited by child processes from parent. Set in shell:

```bash
export VAR=value          # available to child processes
VAR=value command         # set only for one command
printenv VAR              # show one variable
env                       # show all
```

Key variables:

| Variable | Meaning |
|----------|---------|
| `PATH` | Colon-separated list of directories searched for executables |
| `HOME` | Current user's home directory |
| `USER`, `LOGNAME` | Current username |
| `SHELL` | Path to current shell |
| `LD_LIBRARY_PATH` | Additional shared library search paths (use carefully) |
| `LD_PRELOAD` | Libraries to load before all others (powerful; security-sensitive) |
| `TERM` | Terminal type |
| `LANG`, `LC_ALL` | Locale settings (affect sorting, encoding, tool output) |

### Pipes and redirection

```bash
command > file            # redirect stdout to file (overwrite)
command >> file           # redirect stdout to file (append)
command 2> file           # redirect stderr
command 2>&1 | tee log    # merge stderr into stdout, tee to log and terminal
command < file            # stdin from file
cmd1 | cmd2               # pipe stdout of cmd1 to stdin of cmd2
```

### Job control

```bash
command &                 # run in background
Ctrl-Z                    # suspend foreground job
bg                        # continue suspended job in background
fg                        # bring background job to foreground
jobs                      # list background jobs
```

---

## Essential Commands Reference

### Process inspection

```bash
ps aux                    # all processes, user-oriented output
ps -eo pid,ppid,stat,comm,cmd --sort=-%cpu
pgrep nginx               # find PIDs by name
pkill nginx               # signal processes by name
kill -9 <pid>             # SIGKILL (immediate, uncatchable)
kill -15 <pid>            # SIGTERM (graceful shutdown request)
kill -HUP <pid>           # SIGHUP (conventionally: reload config)
top                       # interactive process monitor
htop                      # improved top (if installed)
```

### File and filesystem

```bash
ls -lah                   # long listing, human sizes, hidden files
stat file                 # inode, permissions, timestamps, size
file file                 # identify file type from content
find /path -name "*.log" -mtime +7 -delete
du -sh /var/log/*         # directory sizes
df -h                     # filesystem capacity
df -i                     # inode usage
lsof -p <pid>             # open files for process
lsof +D /path             # what has files open under directory
```

### Text tools

```bash
grep -r "pattern" /path   # recursive search
grep -E "regex" file      # extended regex
grep -v "exclude"         # invert match
awk '{print $1, $3}'      # print columns
sed 's/old/new/g' file    # substitute
sort | uniq -c | sort -rn # count and rank unique lines
wc -l file                # line count
head -20 / tail -20       # first/last lines
tail -f /var/log/syslog   # follow log
less +F file              # follow with scroll-back capability
```

### Network

```bash
ip addr                   # show interfaces and IP addresses
ip link                   # interface state (up/down, MAC, MTU)
ip route                  # routing table
ss -tulpen                # all sockets with process info
ss -s                     # socket summary
ping host                 # ICMP reachability
curl -v url               # HTTP request with verbose headers
dig hostname              # DNS query
```

### System state

```bash
uname -r                  # kernel version
uname -a                  # full system info
hostname                  # system hostname
uptime                    # load averages and uptime
date                      # system time
timedatectl               # NTP/timezone status
free -h                   # memory usage
vmstat 1                  # CPU, memory, I/O, swap summary
dmesg -T | tail -50       # recent kernel messages with timestamps
lscpu                     # CPU topology
lsmem                     # memory layout
lspci                     # PCI devices
lsblk                     # block device tree
```

### Permissions and identity

```bash
id                        # current UID, GID, groups
whoami                    # current username
groups                    # current group memberships
chmod 755 file            # set permissions
chown user:group file     # change ownership
sudo command              # run as root
sudo -u alice command     # run as alice
```

---

## Key Files and Paths

| Path | Purpose |
|------|---------|
| `/etc/hostname` | System hostname |
| `/etc/hosts` | Static hostname-to-IP mappings |
| `/etc/resolv.conf` | DNS resolver configuration |
| `/etc/fstab` | Filesystem mount table (consulted at boot) |
| `/etc/passwd` | User accounts (username:x:UID:GID:comment:home:shell) |
| `/etc/shadow` | Password hashes (root-only) |
| `/etc/group` | Group definitions |
| `/etc/sudoers` | sudo policy (edit with `visudo`) |
| `/etc/ssh/sshd_config` | SSH daemon configuration |
| `/etc/systemd/system/` | Local unit files and overrides |
| `/usr/lib/systemd/system/` | Distribution-provided unit files |
| `/var/log/` | Log files (syslog, auth.log, kern.log, etc.) |
| `/proc/cpuinfo` | CPU model, cores, flags |
| `/proc/meminfo` | Memory counters (total, free, available, cached, etc.) |
| `/proc/loadavg` | 1/5/15 minute load averages, running/total tasks |
| `/proc/version` | Kernel version string |
| `/proc/cmdline` | Kernel boot parameters |
| `/proc/mounts` | Currently mounted filesystems |

---

## What to Read Next

The deeper files assume this foundation:

- [processes-and-threads.md](processes-and-threads.md) — `task_struct`, `fork`/`clone`/`exec`, CoW, threading model
- [permissions.md](permissions.md) — capabilities, seccomp, SELinux/AppArmor, ACLs
- [boot-process.md](boot-process.md) — UEFI, GRUB, initramfs, systemd init sequence
- [file-descriptors.md](file-descriptors.md) — FD table, epoll, sendfile, splice
- [monitoring.md](monitoring.md) — USE method, /proc metrics, PSI, cgroup telemetry
- [debugging.md](debugging.md) — strace, perf, bpftrace, gdb, incident workflow

---

## References

- `man hier(7)`: filesystem hierarchy description
- `man 5 proc`: `/proc` filesystem documentation
- `man 1 systemctl`, `man 5 systemd.unit`, `man 5 systemd.service`
- `man 8 journalctl`
- systemd documentation: https://systemd.io/
- Filesystem Hierarchy Standard: https://refspecs.linuxfoundation.org/FHS_3.0/fhs/index.html
- `man 7 credentials`: UID/GID/capability credential overview
- `man 7 signal`: signal list and default actions
- `man 1 bash`: shell reference

## Where To Go Next
Once the basics are clear, move to the deeper Linux pages for scheduler, memory, I/O, networking, or observability mechanisms.
