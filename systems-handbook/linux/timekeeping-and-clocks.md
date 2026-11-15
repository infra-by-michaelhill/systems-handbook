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

# Timekeeping and Clocks

## Key Questions
1. Which Linux clock should an application use for deadlines, timestamps, or benchmarking?
2. What is the operational difference between wall time and monotonic time?
3. How do TSC, HPET, and clocksource selection affect latency and timestamp quality?
4. Why can `clock_gettime()` be cheap in one configuration and expensive in another?
5. What happens when NTP or PTP adjusts time while an application is running?
6. How do leap seconds, slewing, and stepping affect real systems?
7. Which clock mistakes create flaky timeouts and misleading benchmarks?
8. How do you confirm a host’s timekeeping behavior under CPU frequency changes or virtualization?

## Mental Model
Linux exposes several clocks because “time” is not one thing. Wall time answers “what time is it?” Monotonic time answers “how much time has elapsed?” Hardware clocks provide a raw timing source, and the kernel chooses how to expose and discipline them. Most time bugs happen when systems mix those semantics carelessly.

## Control Flow / Architecture
Time read path:

1. kernel selects a clocksource such as TSC
2. time discipline adjusts wall-clock mapping to reference time
3. userspace reads time via vDSO or syscall path
4. applications use clock IDs for deadlines, logs, or measurement

Important clock IDs:
- `CLOCK_REALTIME`
- `CLOCK_MONOTONIC`
- `CLOCK_MONOTONIC_RAW`
- process or thread CPU clocks

## Internal Mechanics
### Clocksource
Common sources:
- TSC
- HPET
- ACPI PM timer

Preferred source is usually the cheapest stable one. TSC is attractive when invariant and synchronized across cores; otherwise it can create subtle timing errors.

### Wall versus monotonic
- `CLOCK_REALTIME`:
  - affected by NTP/PTP discipline and admin changes
  - good for logs and human time
- `CLOCK_MONOTONIC`:
  - does not jump backwards with wall-clock changes
  - good for timeouts and elapsed duration
- `CLOCK_MONOTONIC_RAW`:
  - raw hardware-progress view before time discipline
  - useful for certain measurements, but not general deadlines

### Slew versus step
- slew:
  - gradually adjusts clock rate
  - less disruptive for applications
- step:
  - immediate jump
  - can break time comparisons if applications misuse wall time for duration

### vDSO versus syscall
`clock_gettime()` is often served from vDSO without a full syscall, which keeps common time reads cheap. If the kernel cannot safely expose the fast path, reads become more expensive and can affect fine-grained measurement loops.

## Operational Relevance
- Timeouts, leases, tracing, and benchmarks all depend on choosing the right clock.
- Wall-clock adjustments should never break service timers if applications use monotonic time correctly.
- Low-latency measurement work needs clear clock selection or it will confuse clock noise with application noise.

## Debugging / Failure Scenarios
### Scenario: timeout logic fires early or late after time correction
- Likely wall clock used for duration instead of monotonic.

### Scenario: benchmark results vary wildly across hosts
- Check:
  - clocksource
  - vDSO availability
  - time-sync activity
  - CPU frequency behavior

### Scenario: distributed logs impossible to align
- This is partly a host time-discipline issue and partly an application timestamping issue.

## Observability
- current clocksource
- sync offset and discipline state
- vDSO availability
- system versus PHC or reference offset
- time adjustment events

High-signal evidence:
- clock ID used by critical code paths
- whether time reads are syscall or vDSO backed
- whether the clocksource is stable on the current hardware

## References
- [networking/time-synchronization.md](../networking/time-synchronization.md)
- [linux/syscalls.md](syscalls.md)
- [systems-programming/benchmarking-and-latency-measurement.md](../systems-programming/benchmarking-and-latency-measurement.md)
- [distributed-systems/distributed-failures.md](../distributed-systems/distributed-failures.md)
- Linux kernel clocksource and timekeeping documentation

## Labs
- Design prompt: identify the clocks used today for logging, timeout logic, and benchmarking in one service you operate, and note which of those choices you would keep or change.
