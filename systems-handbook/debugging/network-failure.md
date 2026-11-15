---
type: playbook
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 15m
prereqs:
  - linux/foundations.md
  - observability/foundations.md
---

# Network Failure

## Scenario
Connection timeouts, resets, retransmit spikes, DNS lookup failures, or InfiniBand/RoCE throughput collapse.

Useful calibration:
- Linux TCP connect attempts can stretch toward roughly `~127s` total with default SYN retransmit behavior, so "it eventually times out" is not a useful diagnosis by itself.
- `nf_conntrack_max` varies by distro and memory size, but a count pinned near the configured ceiling is a common reason for intermittent new-connection failures.
- MTU mismatches often show up as "small requests work, large transfers or TLS handshakes stall."

## Fast Triage
- First 5 minutes:
  - Identify failing layer (L2/L3/L4/L7).
  - Confirm whether issue is broad or scoped (host, subnet, region).
- First 15 minutes:
  - Capture TCP state/retransmit evidence and interface error counters.
  - Validate DNS and policy/firewall paths.
- First hour:
  - Confirm root cause class (routing, conntrack, DNS, policy, IB/RoCE fabric).
  - Apply mitigation (reroute, policy fix, drain faulty nodes, restore DNS path).

## Decision Tree
1. Link/interface-level errors.
2. Routing/path failure or MTU mismatch.
3. TCP/session state exhaustion (conntrack, backlog, buffer pressure).
4. DNS resolution path failure.
5. Firewall/network policy drop.
6. InfiniBand/RoCE fabric degradation (PFC/ECN/symbol errors).

## High-Signal Commands
1. Determine failing layer quickly.

```bash
ping -c 3 <target_ip>
traceroute <target_ip>
nc -vz <target_host> <port>
curl -v --max-time 5 https://<service>
```

Interpretation:
- Ping fails and traceroute fails early -> lower-layer/path issue.
- Ping works but TCP port fails -> L4/policy/service path.
- TCP works but curl fails -> L7/app/protocol path.

If you need path quality rather than just reachability, prefer:

```bash
mtr -rwzbc 20 <target_host>
```

Use this to separate steady packet loss from transient route changes.

2. Inspect TCP state and retransmits.

```bash
ss -tin
netstat -s | egrep -i 'retrans|reset|listen|drop'
```

If retransmits and send queues increase, suspect path loss/congestion or receiver pressure.

3. Capture packet-level evidence (targeted).

```bash
tcpdump -i <iface> -nn host <peer_ip> and tcp -c 200
```

If repeated SYN retransmits with no SYN-ACK, path/firewall/listener issue.
If RST packets appear, identify sender IP to distinguish app vs middlebox reset.

4. Check interface counters.

```bash
ip -s link show <iface>
cat /proc/net/dev
```

If RX/TX drops or errors climb rapidly, host NIC queue/ring or link problem.

5. Check DNS path.

```bash
dig +trace <name>
resolvectl status
resolvectl statistics
```

If lookup latency high or NXDOMAIN spikes, inspect resolver config, search domains, and DNS service health.

6. Check conntrack exhaustion.

```bash
sysctl net.netfilter.nf_conntrack_max
conntrack -C
cat /proc/sys/net/netfilter/nf_conntrack_count
dmesg -T | grep -i 'nf_conntrack: table full'
```

If count near max and kernel logs drops, new connections will fail sporadically.

7. Check firewall/policy state.

```bash
iptables -nvL
ip6tables -nvL
```

If drop counters increase on relevant chain/rule, policy path is cause.

8. For Kubernetes DNS/network policy context (if applicable).

```bash
kubectl -n kube-system get pods -l k8s-app=kube-dns
kubectl get networkpolicy -A
```

If CoreDNS unhealthy or restrictive policy newly applied, prioritize rollback/fix.

9. InfiniBand/RoCE checks (HPC/GPU clusters).

```bash
ibstat
perfquery -x
ibdiagnet
```

If symbol errors/link down counters rise, fabric degradation likely.
For RoCE, validate PFC/ECN settings and pause storm indicators.

10. MTU and path mismatch check.

```bash
ip link show <iface>
ping -M do -s 1472 <peer_ip>
```

If PMTU probes fail at expected sizes, MTU mismatch or ICMP blackhole likely.
If TCP connects succeed but larger responses, uploads, or TLS-heavy paths stall, move MTU mismatch higher in the hypothesis list.

## Likely Root Causes
| Cause | Confirming Evidence | Remediation | Prevention |
|---|---|---|---|
| MTU mismatch / PMTU blackhole | Large packets fail, retransmits rise, PMTU probes fail | Align MTU, allow ICMP frag-needed, MSS clamp if needed | MTU conformance checks in rollout |
| Conntrack exhaustion | `table full` logs, conntrack count near max | Increase table, reduce connection churn, tune timeouts | Conntrack saturation alerts |
| DNS amplification/health failure | High lookup latency/NXDOMAIN, CoreDNS stress | Fix resolver config, scale DNS, reduce ndots/search overhead | DNS SLO + config linting |
| Firewall/policy drops | Rule counters show drops on target path | Correct rule/policy, rollback misconfig | Policy staging and automated tests |
| IB/RoCE fabric issue | perfquery/ibdiagnet error counters rise | Drain affected links/nodes, fix fabric config | Fabric telemetry and proactive health checks |

## Recovery
Use the smallest reversible mitigation first. Preserve evidence, reduce blast radius, and avoid changes that make later diagnosis harder.

## Escalation
Escalate when:
- Multi-service connectivity impact persists >10 minutes.
- Packet loss/reset root cause not isolated after layer split.
- Fabric/hardware counters indicate widespread transport issue.

Escalate to:
- Network team for routing/ACL/fabric actions.
- Platform team for host/NIC/conntrack tuning.
- Service owner for app-level retry/backoff behavior.

Bring:
- Layer isolation results.
- TCP/pcap evidence.
- Interface and conntrack counters.
- DNS/fabric health outputs.

## Debrief
- Was layer identification done first or delayed?
- Which signal was decisive (pcap, conntrack, DNS stats, fabric counters)?
- Did retry behavior amplify impact?
- Are MTU/policy configs now covered by preflight tests?
- Which alerts should be added (RST spikes, conntrack headroom, DNS latency)?

## References
- [linux/network-stack-internals.md](../linux/network-stack-internals.md)
- [networking/tcp-internals.md](../networking/tcp-internals.md)
- [networking/dns.md](../networking/dns.md)
- [hardware/network-hardware.md](../hardware/network-hardware.md)
- [compute-platforms/gpu-clusters.md](../compute-platforms/gpu-clusters.md)
