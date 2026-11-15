---
type: lab
tier: core
disciplines:
  - site-reliability-engineering
  - ai-infrastructure-engineering
  - hpc-systems-engineering
time-to-read: 45m
prereqs:
  - cloud-infrastructure/kubernetes-at-scale.md
---

# Lab: EKS Spot Node Interruption and Pod Rescheduling

**Type**: Hands-on Lab
**Section**: cloud-infrastructure/kubernetes-at-scale.md
**Difficulty**: Intermediate
**Time**: 75-90 min
**Requirements**: AWS account; `aws` CLI; `eksctl`; `kubectl`; `helm`; IAM permissions for EKS, EC2, CloudFormation, IAM, and ECR Public

## Objective

Create an EKS cluster with both On-Demand and Spot node groups, schedule a test workload onto Spot nodes only, and then observe how pod eviction and rescheduling behave during a simulated Spot interruption. The purpose is to make Spot capacity behavior concrete: node lifecycle events, workload placement, disruption budgets, and the difference between deterministic drain testing and real EC2 interruption notices.

Current AWS guidance matters here:

- EKS managed node groups already drain Spot worker nodes automatically before interruption.
- The AWS Node Termination Handler (NTH) project states that if you are using EKS managed node groups, you do not need NTH.

This lab still installs NTH in IMDS mode for two reasons:

- to make the interruption signal path visible in the cluster
- to give you a workflow that transfers cleanly to self-managed node groups

In production, decide whether NTH is necessary based on your node-management model.

## Prerequisites

### Software

- `aws --version`
- `eksctl version`
- `kubectl version --client`
- `helm version`

### AWS prerequisites

- IAM permissions to create and delete EKS clusters and node groups
- enough EC2 quota for one small On-Demand node and three Spot nodes
- access to a region with capacity for:
  - `m5.large`
  - `m5.xlarge`
  - `m5.2xlarge`
  - `m4.xlarge`

If `m4.xlarge` is not offered in your target region, replace it with another x86 instance type in the same general size class.

### Prior Reading

- [Kubernetes at Scale](../kubernetes-at-scale.md)
- [AWS Core](../aws-core.md)

## Setup

Create a working directory:

```bash
mkdir -p ~/labs/cloud/eks-spot-interruption
cd ~/labs/cloud/eks-spot-interruption
```

Set your region and cluster name:

```bash
export AWS_REGION=us-west-2
export CLUSTER_NAME=spot-interruption-lab
export AWS_PROFILE=default
```

Confirm credentials:

```bash
aws sts get-caller-identity
```

Create `cluster.yaml`:

```yaml
apiVersion: eksctl.io/v1alpha5
kind: ClusterConfig

metadata:
  name: spot-interruption-lab
  region: us-west-2

iam:
  withOIDC: true

managedNodeGroups:
  - name: on-demand
    instanceType: m5.large
    desiredCapacity: 1
    minSize: 1
    maxSize: 2
    labels:
      workload: baseline
      lifecycle: on-demand

  - name: spot
    spot: true
    desiredCapacity: 3
    minSize: 2
    maxSize: 4
    instanceTypes:
      - m5.xlarge
      - m5.2xlarge
      - m4.xlarge
    labels:
      workload: spot
      lifecycle: spot
```

Create the cluster:

```bash
eksctl create cluster -f cluster.yaml
```

Expected output highlights:

```text
[...] creating EKS cluster "spot-interruption-lab" in "us-west-2" region
[...] created 2 managed nodegroup(s) in cluster "spot-interruption-lab"
[...] kubectl command should work with "/Users/you/.kube/config"
```

Verify node groups and labels:

```bash
aws eks describe-nodegroup --cluster-name "$CLUSTER_NAME" --nodegroup-name on-demand \
  --query 'nodegroup.capacityType' --output text

aws eks describe-nodegroup --cluster-name "$CLUSTER_NAME" --nodegroup-name spot \
  --query 'nodegroup.capacityType' --output text

kubectl get nodes -L eks.amazonaws.com/capacityType,lifecycle,node.kubernetes.io/instance-type
```

Expected output highlights:

```text
ON_DEMAND
SPOT

NAME                                         ...   eks.amazonaws.com/capacityType   lifecycle   node.kubernetes.io/instance-type
ip-...us-west-2.compute.internal             ...   ON_DEMAND                        on-demand   m5.large
ip-...us-west-2.compute.internal             ...   SPOT                             spot        m5.xlarge
```

## Exercises

### Exercise 1: Install AWS Node Termination Handler

Authenticate Helm to public ECR:

```bash
aws ecr-public get-login-password --region us-east-1 | \
  helm registry login --username AWS --password-stdin public.ecr.aws
```

Create `nth-values.yaml`:

```yaml
enableSpotInterruptionDraining: true
enableRebalanceMonitoring: true
enableScheduledEventDraining: true
emitKubernetesEvents: true
nodeSelector:
  eks.amazonaws.com/capacityType: SPOT
tolerations:
  - operator: Exists
```

Install NTH in IMDS mode:

```bash
helm upgrade --install aws-node-termination-handler \
  --namespace kube-system \
  --create-namespace \
  -f nth-values.yaml \
  oci://public.ecr.aws/aws-ec2/helm/aws-node-termination-handler
```

Validate the DaemonSet:

```bash
kubectl -n kube-system get daemonset aws-node-termination-handler
kubectl -n kube-system get pods -l app.kubernetes.io/name=aws-node-termination-handler -o wide
```

Expected output highlights:

```text
NAME                          DESIRED   CURRENT   READY   UP-TO-DATE   AVAILABLE
aws-node-termination-handler  3         3         3       3            3
```

Tail the logs in a separate terminal:

```bash
kubectl -n kube-system logs -l app.kubernetes.io/name=aws-node-termination-handler \
  --since=5m --follow
```

Expected highlights after startup:

```text
... watching IMDS paths ...
... spot interruption draining enabled ...
```

### Exercise 2: Deploy a Spot-only workload and disruption budget

Create `spot-demo.yaml`:

```yaml
apiVersion: v1
kind: Namespace
metadata:
  name: spot-lab
---
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: spot-demo
  namespace: spot-lab
spec:
  minAvailable: 2
  selector:
    matchLabels:
      app: spot-demo
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: spot-demo
  namespace: spot-lab
spec:
  replicas: 3
  selector:
    matchLabels:
      app: spot-demo
  template:
    metadata:
      labels:
        app: spot-demo
    spec:
      terminationGracePeriodSeconds: 30
      affinity:
        nodeAffinity:
          requiredDuringSchedulingIgnoredDuringExecution:
            nodeSelectorTerms:
              - matchExpressions:
                  - key: eks.amazonaws.com/capacityType
                    operator: In
                    values: ["SPOT"]
      topologySpreadConstraints:
        - maxSkew: 1
          topologyKey: kubernetes.io/hostname
          whenUnsatisfiable: DoNotSchedule
          labelSelector:
            matchLabels:
              app: spot-demo
      containers:
        - name: nginx
          image: public.ecr.aws/docker/library/nginx:1.27
          ports:
            - containerPort: 80
          resources:
            requests:
              cpu: 100m
              memory: 128Mi
            limits:
              cpu: 200m
              memory: 256Mi
```

Apply it:

```bash
kubectl apply -f spot-demo.yaml
kubectl -n spot-lab rollout status deployment/spot-demo
kubectl -n spot-lab get pods -o wide
kubectl -n spot-lab get pdb
```

Expected output highlights:

```text
deployment "spot-demo" successfully rolled out

NAME                         READY   STATUS    NODE
spot-demo-...               1/1     Running   ip-...
spot-demo-...               1/1     Running   ip-...
spot-demo-...               1/1     Running   ip-...

NAME        MIN AVAILABLE   MAX UNAVAILABLE   ALLOWED DISRUPTIONS
spot-demo   2               N/A               1
```

### Exercise 3: Watch scheduling and map nodes to EC2 instances

Open a watch for events:

```bash
kubectl get events -A --sort-by=.lastTimestamp --watch
```

In another terminal, map Spot nodes to instance IDs:

```bash
kubectl get nodes -l eks.amazonaws.com/capacityType=SPOT \
  -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.spec.providerID}{"\n"}{end}'
```

Expected output:

```text
ip-10-0-1-123.us-west-2.compute.internal   aws:///us-west-2a/i-0123456789abcdef0
ip-10-0-2-234.us-west-2.compute.internal   aws:///us-west-2b/i-0fedcba9876543210
ip-10-0-3-210.us-west-2.compute.internal   aws:///us-west-2c/i-0abc1234def567890
```

You will use one of these nodes as the interruption target.

### Exercise 4: Simulate the interruption

You have two supported paths in this lab:

- Option A:
  real Spot interruption notice from the EC2 console
- Option B:
  deterministic `kubectl drain` fallback to validate eviction and rescheduling even if you cannot use EC2 interruption testing in your account

#### Option A: Initiate a real Spot interruption from the EC2 console

AWS supports manually initiating Spot interruption testing from the EC2 console. This uses AWS Fault Injection Service under the hood.

Steps:

1. Open the EC2 console.
2. Go to `Spot Requests`.
3. Select the Spot Instance request associated with one instance in the `spot` managed node group.
4. Choose `Actions -> Initiate interruption`.
5. If prompted for service access, use the default role or let AWS create it.
6. Confirm the interruption.

Expected timing:

- a two-minute interruption notice is issued first
- the node is cordoned and drained
- after roughly two minutes, the EC2 instance is interrupted

Expected cluster signals:

- NTH logs show the interruption event and node drain attempt
- Kubernetes events show pod eviction and scheduling on remaining Spot nodes
- `kubectl -n spot-lab get pods -w -o wide` shows the interrupted node empty and replacement pods becoming `Running`

#### Option B: Deterministic drain fallback

If Option A is unavailable, simulate the same eviction path at the Kubernetes layer:

Pick one Spot node:

```bash
SPOT_NODE=$(kubectl get nodes -l eks.amazonaws.com/capacityType=SPOT -o name | head -n 1)
echo "$SPOT_NODE"
```

Drain it:

```bash
kubectl drain "${SPOT_NODE#node/}" \
  --ignore-daemonsets \
  --delete-emptydir-data \
  --grace-period=30 \
  --timeout=5m
```

Expected output highlights:

```text
node/ip-... cordoned
evicting pod spot-lab/spot-demo-...
evicting pod spot-lab/spot-demo-...
node/ip-... drained
```

This does not produce a real EC2 Spot notice, but it does validate the rescheduling and disruption-budget mechanics that matter to the workload.

### Exercise 5: Observe recovery

Watch the workload converge:

```bash
kubectl -n spot-lab get pods -o wide --watch
```

Check final state:

```bash
kubectl -n spot-lab get pods -o wide
kubectl -n spot-lab get pdb
kubectl get nodes -L eks.amazonaws.com/capacityType
```

Expected outcome:

- all three `spot-demo` pods return to `Running`
- all pods are placed on remaining `SPOT` nodes
- recovery completes within 120 seconds after the drain begins or within roughly the two-minute interruption window plus scheduling time for the console path

Example event stream during recovery:

```text
Normal   Preempting/Eviction   pod/spot-demo-...   Evicted due to node drain
Normal   Scheduled             pod/spot-demo-...   Successfully assigned spot-lab/spot-demo-... to ip-...
Normal   Pulled                pod/spot-demo-...   Container image already present on machine
Normal   Started               pod/spot-demo-...   Started container nginx
```

### Exercise 6: Return the cluster to a schedulable state

If you used the deterministic drain path, uncordon the node after validation:

```bash
kubectl uncordon "${SPOT_NODE#node/}"
```

If you used a real Spot interruption, the node may be terminated or replaced automatically by the managed node group. Verify the node group returns to desired capacity:

```bash
aws eks describe-nodegroup --cluster-name "$CLUSTER_NAME" --nodegroup-name spot \
  --query 'nodegroup.scalingConfig'
```

## Validation

Run the validation set:

```bash
kubectl -n spot-lab get deploy,po,pdb -o wide
kubectl get nodes -L eks.amazonaws.com/capacityType
kubectl -n kube-system get daemonset aws-node-termination-handler
```

Pass criteria:

- the `spot` managed node group is labeled with `eks.amazonaws.com/capacityType=SPOT`
- the `spot-demo` deployment runs only on Spot nodes
- the PodDisruptionBudget reports at least one allowed disruption before the interruption
- during interruption or drain, the affected node is cordoned and pods are evicted
- all three pods return to `Running` on remaining Spot capacity within the target window

## Teardown

Delete the cluster:

```bash
eksctl delete cluster --name "$CLUSTER_NAME" --region "$AWS_REGION"
```

If you created any extra IAM or FIS resources manually during console interruption testing, remove them after the cluster is gone.

## Discussion

This lab makes several production realities concrete:

- Spot is a lifecycle model, not just a discount
- workload safety comes from placement policy, disruption budget, and rescheduling behavior
- managed node groups already perform Spot draining, so extra tooling should be justified
- deterministic drain tests are useful, but they are not the same as a real EC2 interruption notice

In production, the next layer of rigor is to add:

- checkpoint-aware workers for stateful jobs
- metrics on interruption rate and mean recovery time
- diversified instance families and zones
- autoscaling tuned to replace lost Spot capacity quickly without burning money on baseline On-Demand overprovisioning
