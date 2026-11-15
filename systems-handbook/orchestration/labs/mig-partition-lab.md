---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - orchestration/gpu-operator-and-device-plugins.md
---

# Lab: MIG Partitioning and Device Plugin Validation

**Type**: Hands-on Lab
**Section**: orchestration/gpu-operator-and-device-plugins.md
**Difficulty**: Advanced
**Time**: 60-90 min
**Requirements**: Kubernetes cluster; `kubectl`; `helm`; one of:
- real NVIDIA A100/H100-class MIG-capable GPU node
- or a non-GPU test cluster where you will simulate the scheduling side with mock extended resources

## Objective

Expose how MIG-backed GPU resources become schedulable Kubernetes resources.

You will follow one of two paths:

- Path A:
  real MIG-capable hardware
- Path B:
  mock resource path for environments without MIG hardware

In both paths, the goals are the same:

- surface distinct GPU resource names on a node
- schedule a pod requesting a valid resource
- observe a pod requesting an invalid or unavailable profile stay `Pending`
- inspect the node and pod state to prove the scheduler decision

## Prerequisites

### Software

- `kubectl`
- `helm`
- `jq`

### Cluster prerequisites

For Path A:

- Kubernetes access to a node with MIG-capable NVIDIA GPU
- NVIDIA driver and container runtime integration already functional
- permission to modify MIG configuration on the node

For Path B:

- any Kubernetes cluster where you can create a test node label/taint and manually patch an extended resource on a disposable node for scheduling demonstration

### Prior Reading

- [GPU Operator and Device Plugins](../gpu-operator-and-device-plugins.md)

## Setup

Create a working directory:

```bash
mkdir -p ~/labs/orchestration/mig
cd ~/labs/orchestration/mig
```

Create a namespace for the lab:

```bash
kubectl create namespace mig-lab
```

If you are using the NVIDIA GPU Operator and plugin already, confirm the node software is healthy:

```bash
kubectl get nodes -o wide
kubectl -n gpu-operator get pods -o wide
```

Expected output highlights:

```text
NAME           STATUS   ROLES   AGE   VERSION
gpu-node-1     Ready    <none>  ...   ...

NAME                                        READY   STATUS
nvidia-device-plugin-daemonset-...          1/1     Running
nvidia-dcgm-exporter-...                    1/1     Running
```

## Exercises

### Exercise 1: Inspect current GPU inventory

Pick the target node:

```bash
GPU_NODE=$(kubectl get nodes -o name | head -n 1 | cut -d/ -f2)
echo "$GPU_NODE"
```

Inspect allocatable resources:

```bash
kubectl describe node "$GPU_NODE" | sed -n '/Allocatable:/,/Events:/p'
```

On a non-MIG node you may see:

```text
nvidia.com/gpu: 1
```

On a MIG-configured node you may see resource names similar to:

```text
nvidia.com/mig-1g.10gb: 2
nvidia.com/mig-2g.20gb: 1
nvidia.com/mig-4g.40gb: 1
```

Exact names and counts depend on hardware model, MIG layout, and device-plugin strategy.

### Exercise 2A: Real hardware path — configure MIG partitions

Skip this exercise if you are using the mock path.

SSH to the GPU node or access it through your normal node-management path, then inspect the GPU:

```bash
sudo nvidia-smi -L
sudo nvidia-smi mig -lgi
sudo nvidia-smi mig -lci
```

If MIG mode is not enabled, enable it on the target GPU:

```bash
sudo nvidia-smi -i 0 -mig 1
```

Create the desired GPU instances.

The exact `-cgi` profile IDs vary by GPU model and MIG support matrix, so verify them on the node with the MIG user guide and `nvidia-smi mig -lgip`. The section spec for this lab uses profiles in the family of:

- `1g.10gb`
- `2g.20gb`
- `4g.40gb`

Example workflow on compatible hardware:

```bash
sudo nvidia-smi mig -lgip
sudo nvidia-smi mig -cgi <profile-id>,<profile-id> -C
sudo nvidia-smi mig -lgi
sudo nvidia-smi mig -lci
```

After reconfiguration, allow the plugin/operator time to reconcile and re-check the node:

```bash
kubectl describe node "$GPU_NODE" | sed -n '/Capacity:/,/Allocatable:/p'
```

Expected result:

- full `nvidia.com/gpu` count may change or disappear depending on plugin strategy
- MIG profile resources appear as separate schedulable resource names

### Exercise 2B: Mock path — simulate MIG-shaped extended resources

If you do not have real hardware, simulate the scheduling side by labeling one disposable node and patching extended resources for the lab.

Label the node:

```bash
kubectl label node "$GPU_NODE" mig-lab=true --overwrite
```

Patch mock extended resources onto the node status:

```bash
kubectl patch node "$GPU_NODE" --subresource=status --type merge -p '{
  "status": {
    "capacity": {
      "example.com/mig-1g.10gb": "2",
      "example.com/mig-2g.20gb": "1"
    },
    "allocatable": {
      "example.com/mig-1g.10gb": "2",
      "example.com/mig-2g.20gb": "1"
    }
  }
}'
```

Verify:

```bash
kubectl describe node "$GPU_NODE" | sed -n '/Allocatable:/,/Events:/p'
```

Expected result:

```text
example.com/mig-1g.10gb: 2
example.com/mig-2g.20gb: 1
```

This does not validate driver isolation, but it does validate how the scheduler treats distinct integer extended resources.

### Exercise 3: Schedule a pod requesting a valid MIG-style resource

For Path A, create `valid-mig-pod.yaml`:

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: mig-valid
  namespace: mig-lab
spec:
  restartPolicy: Never
  nodeSelector:
    kubernetes.io/hostname: REPLACE_NODE_NAME
  containers:
    - name: cuda
      image: nvcr.io/nvidia/k8s/cuda-sample:vectoradd-cuda12.5.0
      command: ["bash", "-lc", "nvidia-smi -L && sleep 300"]
      resources:
        limits:
          nvidia.com/mig-1g.10gb: 1
```

Replace `REPLACE_NODE_NAME` with the value of `$GPU_NODE` and apply it:

```bash
sed "s/REPLACE_NODE_NAME/$GPU_NODE/" valid-mig-pod.yaml | kubectl apply -f -
kubectl -n mig-lab get pod mig-valid -w
```

For Path B, create the mock variant:

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: mig-valid
  namespace: mig-lab
spec:
  restartPolicy: Never
  nodeSelector:
    kubernetes.io/hostname: REPLACE_NODE_NAME
    mig-lab: "true"
  containers:
    - name: pause
      image: registry.k8s.io/pause:3.10
      resources:
        limits:
          example.com/mig-1g.10gb: 1
```

Apply it:

```bash
sed "s/REPLACE_NODE_NAME/$GPU_NODE/" valid-mig-pod.yaml | kubectl apply -f -
kubectl -n mig-lab get pod mig-valid -w
```

Expected output:

```text
NAME        READY   STATUS    NODE
mig-valid   1/1     Running   <gpu-node>
```

### Exercise 4: Verify isolation or resource shape

Path A:

```bash
kubectl -n mig-lab exec mig-valid -- nvidia-smi -L
kubectl -n mig-lab exec mig-valid -- nvidia-smi
```

Expected result:

- the container sees only its assigned MIG slice or a MIG-specific visible device
- reported memory should align with the selected profile family

Path B:

```bash
kubectl -n mig-lab describe pod mig-valid
kubectl describe node "$GPU_NODE" | sed -n '/Allocated resources:/,/Events:/p'
```

Expected result:

- pod is admitted because the requested mock resource exists
- node allocation reflects consumption of one `example.com/mig-1g.10gb`

### Exercise 5: Request a profile that does not exist

Path A invalid request:

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: mig-invalid
  namespace: mig-lab
spec:
  restartPolicy: Never
  nodeSelector:
    kubernetes.io/hostname: REPLACE_NODE_NAME
  containers:
    - name: cuda
      image: nvcr.io/nvidia/k8s/cuda-sample:vectoradd-cuda12.5.0
      command: ["bash", "-lc", "sleep 300"]
      resources:
        limits:
          nvidia.com/mig-3g.40gb: 1
```

Path B invalid request:

```yaml
apiVersion: v1
kind: Pod
metadata:
  name: mig-invalid
  namespace: mig-lab
spec:
  restartPolicy: Never
  nodeSelector:
    kubernetes.io/hostname: REPLACE_NODE_NAME
    mig-lab: "true"
  containers:
    - name: pause
      image: registry.k8s.io/pause:3.10
      resources:
        limits:
          example.com/mig-4g.40gb: 1
```

Apply the version matching your path:

```bash
sed "s/REPLACE_NODE_NAME/$GPU_NODE/" invalid-mig-pod.yaml | kubectl apply -f -
kubectl -n mig-lab describe pod mig-invalid
```

Expected scheduler event highlights:

```text
0/1 nodes are available: 1 Insufficient nvidia.com/mig-3g.40gb.
```

or for the mock path:

```text
0/1 nodes are available: 1 Insufficient example.com/mig-4g.40gb.
```

This is the key admission proof:

- the pod is pending because the requested resource shape does not exist
- not because Kubernetes is generically unhealthy

### Exercise 6: Observe plugin or operator state

If you are using the NVIDIA stack, inspect plugin and operator components:

```bash
kubectl -n gpu-operator get pods -o wide
kubectl -n gpu-operator logs ds/nvidia-device-plugin-daemonset --tail=50
```

Useful things to confirm:

- plugin is running on the target node
- MIG-capable resources are being enumerated
- no obvious registration or health errors exist

## Validation

Pass criteria:

- node advertises distinct MIG-style resource names after real or mock configuration
- valid pod reaches `Running`
- invalid pod remains `Pending`
- `kubectl describe pod` shows the pending reason as insufficient requested resource shape
- on real hardware, `nvidia-smi` inside the pod shows only the allocated MIG slice or corresponding visible device set

Useful validation commands:

```bash
kubectl describe node "$GPU_NODE"
kubectl -n mig-lab get pods -o wide
kubectl -n mig-lab describe pod mig-valid
kubectl -n mig-lab describe pod mig-invalid
```

## Teardown

Delete the lab pods and namespace:

```bash
kubectl delete namespace mig-lab
```

If you used the mock path, remove the mock resources and label:

```bash
kubectl patch node "$GPU_NODE" --subresource=status --type json -p='[
  {"op":"remove","path":"/status/capacity/example.com~1mig-1g.10gb"},
  {"op":"remove","path":"/status/capacity/example.com~1mig-2g.20gb"},
  {"op":"remove","path":"/status/allocatable/example.com~1mig-1g.10gb"},
  {"op":"remove","path":"/status/allocatable/example.com~1mig-2g.20gb"}
]'
kubectl label node "$GPU_NODE" mig-lab-
```

If you used the real MIG path, remove or restore the MIG layout according to your node operations policy. Example inspection commands:

```bash
sudo nvidia-smi mig -lgi
sudo nvidia-smi mig -lci
```

Do not destroy production MIG layouts casually; restoring full-GPU mode may require node draining and an agreed maintenance workflow.

## Discussion

This lab demonstrates the two most important truths about GPU scheduling in Kubernetes:

- the scheduler only understands the resource names and counts it is given
- MIG turns one physical GPU into multiple distinct schedulable resource shapes

The valid vs invalid pod comparison is operationally useful because it distinguishes:

- resource-shape mismatch
- from generic scheduler or node failure

On real hardware, the `nvidia-smi` check adds the second layer:

- not only did the scheduler admit the pod
- the runtime and plugin stack actually exposed the intended isolated GPU slice
