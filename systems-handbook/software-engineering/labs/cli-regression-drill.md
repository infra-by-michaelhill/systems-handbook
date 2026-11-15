---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - software-engineering/testing-and-tooling.md
---

# Incident Drill: Python CLI Regression

**Type**: Incident Drill
**Section**: software-engineering/testing-and-tooling.md
**Time**: 45-60 min
**Environment**: Shell, text editor, and the evidence bundle below

## Scenario

A Python CLI used in production automation worked for months, then starts failing only in cron and CI while continuing to work interactively for engineers. You need to determine whether the regression is in input handling, environment assumptions, or subprocess behavior.

## Setup

```bash
mkdir -p ~/labs/software-engineering/cli-regression
cd ~/labs/software-engineering/cli-regression
cat > evidence.txt <<'EOF'
interactive run from terminal succeeds
cron run fails with FileNotFoundError for helper binary
recent change replaced absolute path with plain command name
PATH in cron: /usr/bin:/bin
PATH in engineer shell: /usr/local/bin:/usr/bin:/bin
EOF
```

## Exercises

### Exercise 1: Classify the regression
State whether this is most likely:
- data corruption
- environment/path assumption
- Python syntax incompatibility

### Exercise 2: Explain why interactive success is misleading
Relate shell environment differences to subprocess execution.

### Exercise 3: Choose the first fix
Pick one:
- depend on whatever PATH cron provides
- use an absolute path or make PATH explicit in the job environment
- increase retries
- suppress the exception

## Validation
You should conclude the tool relies on shell-specific PATH behavior and should make runtime environment assumptions explicit.

## Discussion
This is a common automation failure mode: code is correct, but its execution contract is implicit and only exists in one engineer’s shell.
