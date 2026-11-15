---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - data-systems/postgresql.md
---

# Lab: PostgreSQL Lock Contention

**Type**: Hands-on Lab
**Section**: data-systems/postgresql.md
**Difficulty**: Intermediate
**Time**: 45-60 min
**Requirements**: Docker and `psql`

## Objective

Create a simple lock wait in PostgreSQL, inspect it with catalog views, and confirm the difference between a blocked transaction and a slow query.

## Setup

```bash
mkdir -p ~/labs/data-systems/postgres-lock
cd ~/labs/data-systems/postgres-lock
docker run --rm -d --name pg-lock-lab \
  -e POSTGRES_PASSWORD=postgres \
  -p 55432:5432 postgres:16
until pg_isready -h 127.0.0.1 -p 55432 -U postgres >/dev/null 2>&1; do sleep 1; done
PGPASSWORD=postgres psql -h 127.0.0.1 -p 55432 -U postgres -d postgres <<'EOF'
create table accounts(id int primary key, balance int);
insert into accounts values (1, 100), (2, 100);
EOF
```

## Exercises

### Exercise 1: Hold a row lock
In terminal 1:

```bash
PGPASSWORD=postgres psql -h 127.0.0.1 -p 55432 -U postgres -d postgres
begin;
update accounts set balance = balance - 10 where id = 1;
```

Leave the transaction open.

### Exercise 2: Block on the same row
In terminal 2:

```bash
PGPASSWORD=postgres psql -h 127.0.0.1 -p 55432 -U postgres -d postgres
begin;
update accounts set balance = balance + 10 where id = 1;
```

This statement should block.

### Exercise 3: Inspect the blocker
In terminal 3:

```bash
PGPASSWORD=postgres psql -h 127.0.0.1 -p 55432 -U postgres -d postgres <<'EOF'
select pid, wait_event_type, wait_event, query
from pg_stat_activity
where datname = 'postgres';

select blocked.pid as blocked_pid,
       blocker.pid as blocker_pid,
       blocked.query as blocked_query,
       blocker.query as blocker_query
from pg_stat_activity blocked
join pg_stat_activity blocker
  on blocker.pid = any(pg_blocking_pids(blocked.pid));
EOF
```

Expected:
- one backend waiting on a lock
- one backend holding the lock

### Exercise 4: Resolve and verify
Commit terminal 1:

```sql
commit;
```

The blocked update in terminal 2 should complete immediately.

## Validation
- `pg_stat_activity` should show one blocked backend with lock-related wait state
- `pg_blocking_pids()` should identify the blocker
- releasing the first transaction should unblock the second

## Teardown

```bash
docker stop pg-lock-lab
rm -rf ~/labs/data-systems/postgres-lock
```

## Discussion
This lab is the operational core of many database incidents: the service may look slow, but the real issue is queued work behind one uncommitted transaction.
