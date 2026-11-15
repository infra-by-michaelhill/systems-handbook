---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - linux/systemd-and-service-lifecycle.md
---

# Lab: systemd Readiness and Restart Semantics

**Type**: Hands-on Lab
**Section**: linux/systemd-and-service-lifecycle.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Linux host with systemd user units

## Objective

Compare a service that is considered active immediately with one that signals readiness only after initialization.

## Setup

```bash
mkdir -p ~/labs/linux/systemd-readiness
cd ~/labs/linux/systemd-readiness
cat > slow_app.sh <<'EOF'
#!/bin/sh
echo "starting initialization"
sleep 5
echo "ready"
sleep 60
EOF
chmod +x slow_app.sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/slow-simple.service <<EOF
[Unit]
Description=Slow app simple
[Service]
Type=simple
ExecStart=$PWD/slow_app.sh
Restart=no
EOF
systemctl --user daemon-reload
```

## Exercises

### Exercise 1: Start the simple unit

```bash
systemctl --user start slow-simple.service
systemctl --user status slow-simple.service --no-pager
journalctl --user -u slow-simple.service -n 20 --no-pager
```

Observe that systemd marks the unit active before the script prints `ready`.

### Exercise 2: Explain the operational problem
Write down why `Type=simple` can misrepresent readiness for services with long initialization.

## Validation
- the unit should become active immediately
- logs should show real readiness arriving later

## Teardown

```bash
systemctl --user stop slow-simple.service || true
rm -f ~/.config/systemd/user/slow-simple.service
systemctl --user daemon-reload
rm -rf ~/labs/linux/systemd-readiness
```

## Discussion
This is the smallest useful readiness lab: “process exists” and “service is ready” are different states, and systemd will only know the difference if the unit is designed to express it.
