> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Architecture](../architecture/overview.md) · [Checklist](implementation-checklist.md) · [Local cluster](local-cluster.md) · [Testing](../development/testing.md) · [Contributing](../development/contributing.md) · [Voice pipeline](../audio/voice-pipeline.md) · [Roadmap](../product/roadmap.md)

# Local Cluster Operations

Operator entry point for starting/stopping the local k3d lab and accessing its
services. Read this file before using `kubectl`, Helm, or service toggle
commands.

## Current lab

- Cluster: `loto`; kubectl context: `k3d-loto`
- Namespaces: `loto`, `monitoring`, `kube-system`
- Current workloads: `app` + `tts`; SQLite is used by the app from its PVC.
- The four-service split is being verified separately in `loto-verify`
  (`k3d-loto-verify`). That disposable cluster has loopback-only NodePorts for
  the app, Grafana, Test Console and Headlamp. It is not the `loto` cluster.
- During this verification, target commands explicitly at
  `--context k3d-loto-verify`. Do not start, upgrade, or migrate `loto` as part
  of the isolated acceptance run. Its PVCs are not used by `loto-verify`.
- Use `kubectl port-forward` unless the cluster was created with the relevant
  loopback port mappings. Headlamp and Test Console are optional releases.
- Starting the cluster does not deploy images or perform Helm upgrades.

## Start the cluster

1. Start Docker Desktop and wait until its engine is ready.
2. From the repository root, start and check the existing cluster:

   ```bash
   k3d cluster start loto
   kubectl --context k3d-loto wait --for=condition=Ready nodes --all --timeout=180s
   kubectl --context k3d-loto get pods -A
   ```

3. Check application and observability workloads. Continue only when required
   pods are Ready; investigate `Pending`, `CrashLoopBackOff`, or `OOMKilled`:

   ```bash
   kubectl --context k3d-loto -n loto get pods
   kubectl --context k3d-loto -n monitoring get pods
   kubectl --context k3d-loto -n kube-system get pods
   ```

4. Start local-only port-forwards in separate terminal tabs (skip Headlamp
   unless enabled):

   ```bash
   kubectl --context k3d-loto -n loto port-forward svc/app 3000:3000
   kubectl --context k3d-loto -n monitoring port-forward svc/grafana 3001:80
   kubectl --context k3d-loto -n kube-system port-forward svc/headlamp 4466:80
   ```

   Keep these processes running while using the corresponding pages. Stop each
   with `Ctrl-C`. Port-forwards can disconnect after cluster or pod restarts;
   restart the command if that happens.

5. Verify access:

   | Service | URL | Verification |
   |---|---|---|
   | Admin | <http://localhost:3000/> | <http://localhost:3000/health> returns healthy JSON |
   | Player | <http://localhost:3000/play.html> | Page loads and connects |
   | TV | <http://localhost:3000/tv.html> | Page loads; enable browser audio if needed |
   | Grafana | <http://localhost:3001/> | `/api/health` returns HTTP 200 |
   | Headlamp | <http://localhost:4466/> | UI loads; Kubernetes token may be required |

Grafana local lab credentials are documented in
[the architecture overview](../architecture/overview.md#login--credentials-local-lab).
Do not expose these local defaults to an untrusted network.

## Stop the lab

Stopping the cluster preserves its Kubernetes resources and PVC data. It does
not delete the cluster.

1. Stop the port-forward processes with `Ctrl-C` in each terminal.
2. Stop the k3d cluster:

   ```bash
   k3d cluster stop loto
   ```

3. Docker Desktop may then be quit manually if no other Docker workloads need
   it.

Do not use `k3d cluster delete`, `helm uninstall`, PVC deletion, or volume
cleanup as a stop procedure. Those actions can destroy local state.

## Optional service on/off controls

Run from the repository root with Bash, Helm, kubectl and jq. Explicitly set
`KUBE_CONTEXT` or pass `--context` after the action. Only `k3d-loto-verify`
and `k3d-loto` are accepted. Check the selected cluster and existing releases:

```bash
export KUBE_CONTEXT=k3d-loto-verify  # or k3d-loto for the main local lab
kubectl --context "$KUBE_CONTEXT" get nodes
./scripts/service.sh headlamp status
./scripts/service.sh test-console status
```

`status` is read-only. `helm=absent` means no matching Helm release was found;
check for unmanaged resources before installing. `on` installs or resumes one
replica. `off` sets `replicaCount=0` through Helm, keeping the release, Service
and NodePort reserved. The script checks desired and Ready replicas, remaining
pods and Ready EndpointSlice addresses. The displayed URLs require either
loopback mappings or the port-forwards below. Keep both UIs on a trusted lab
network; a NodePort can also be reachable through node interfaces.

### Headlamp (`headlamp` release in `kube-system`)

The standalone `helm/headlamp` chart uses NodePort `31466` → Service `80` →
container `4466`. The runtime account has no chart-granted RBAC. A separate
`loto-headlamp-viewer` account can get/list/watch namespaces, pods, services,
events and common workload controllers across namespaces. It cannot read
Secrets, exec into pods or change workloads through this binding.

Do **not** apply `helm/monitoring/headlamp-rbac.yaml` or use the legacy
`headlamp` account: that binding grants cluster-admin. If an old installation
exists, review its ownership, values and RBAC before migrating separately.
The script refuses to upgrade Headlamp with a different runtime account.

```bash
helm template headlamp helm/headlamp -n kube-system
./scripts/service.sh headlamp on
kubectl --context "$KUBE_CONTEXT" -n kube-system port-forward svc/headlamp 4466:80
```

For a fresh standalone install, the equivalent of the first `on` is
`helm --kube-context "$KUBE_CONTEXT" -n kube-system install headlamp helm/headlamp --set replicaCount=1 --wait --timeout 3m`.
Use `./scripts/service.sh headlamp status` to verify the release after installation.

On macOS, in another shell with the same `KUBE_CONTEXT`, copy a short-lived
token for <http://localhost:4466/> and clear the clipboard after pasting:

```bash
kubectl --context "$KUBE_CONTEXT" -n kube-system create token loto-headlamp-viewer --duration=15m | pbcopy
# After signing in:
pbcopy </dev/null
./scripts/service.sh headlamp off
```

### Test Console (`test-console` release in `loto`)

Set `IMAGE_TAG` to the tag of the locally built `lototet-app` image. Import
it into the selected k3d cluster. Provision
Secret `console-auth` in the existing `loto` namespace with a nonempty `token`
key. Example for a **new** Secret, using a private token file without a trailing
newline outside the repo:

```bash
k3d image import "lototet-app:${IMAGE_TAG:?set IMAGE_TAG first}" -c "${KUBE_CONTEXT#k3d-}"
kubectl --context "$KUBE_CONTEXT" -n loto create secret generic console-auth \
  --from-file=token="$HOME/.config/loto/console-token"
./scripts/service.sh test-console on --image-tag "$IMAGE_TAG"
kubectl --context "$KUBE_CONTEXT" -n loto port-forward svc/test-console 3002:3002
```

Later toggles reuse
the release's image and values. Open <http://localhost:3002/test-console.html>
(NodePort `31002`). Use only the isolated sandbox. Before shutdown, finish or
cancel the run and save any needed report from the Console. Shutdown terminates
the pod, including its runner and sandbox app; the pod's SQLite `emptyDir` is
discarded. There is no separate DB to stop. Stop port-forwards with `Ctrl-C`.

On `loto-verify`, the Console release can opt into **Real-Time + Voice** with
`voice.enabled=true`. This uses the `/voice-data` node mount read-only
for authorized BotSing recordings and the TTS service for speech.
The Console serves only supported BotSing audio paths and can reach only
TTS and cluster DNS. Every media request is authenticated and scoped to
the current voice session. Do not apply this option to the original cluster
as part of verification. To check actual playback in the isolated Console,
use `VOICE_CHECK=1 node backend/test/sandbox-browser.js --verify-cluster`
when the Console is idle.

The main TV at `:3000/tv.html` is served by `loto-frontend`, not by Test
Console. With `split.enabled=true`, use `split.frontendImageTag` and
`split.backendImageTag` for independent frontend/backend rollouts without
rolling the database. The
read-only `node scripts/verify-tv-speech.js` checks the main TV's VieNeu
bubble on `loto-verify` without connecting it to the game socket.
When validating changes to shared TV assets, build the frontend and Console
from the same source revision and update both when idle. The Console browser
check on `loto-verify` rejects mismatched TV assets; a rollout of the
Console alone does not update the TV on port 3000.

```bash
./scripts/service.sh test-console off
./scripts/service.sh test-console status
./scripts/service.sh test-console on   # resume with the installed image
```

To reverse a toggle use the opposite action. This cannot restore ephemeral
reports or sandbox data. On timeout, inspect `status`, `kubectl --context
"$KUBE_CONTEXT" -n <namespace> get pods` and `helm --kube-context
"$KUBE_CONTEXT" -n <namespace> history <release>` before retrying. Review the
last good revision before any Helm rollback. Avoid manual scaling or uninstall.

## Deploying code changes (manual, current lab)

For application image changes, build/import the image and use a reviewed Helm
upgrade or rollout procedure. A rollout restarts the app and can lose in-memory
game state even though SQLite PVC data remains. Do not deploy/restart during a
live game without confirming the impact and taking a suitable backup.

See the [architecture overview](../architecture/overview.md) for the target
NodePort design, observability architecture, backup/restore and rollback plan.
See the [implementation checklist](implementation-checklist.md) for
implementation status.

## Isolated split verification access

The `loto-verify` k3d cluster is disposable and binds these NodePorts to host
loopback only:

| Service | Local URL | In-cluster Service |
|---|---|---|
| Frontend/Admin/Player/TV | <http://localhost:3000/> | `frontend:3000` |
| Grafana | <http://localhost:3001/> | `grafana.monitoring:80` |
| Test Console | <http://localhost:3002/test-console.html> | `test-console:3002` |
| Headlamp | <http://localhost:4466/> | `headlamp.kube-system:80` |

Confirm the selected cluster and every application pod before running tests:

```bash
kubectl --context k3d-loto-verify get nodes
kubectl --context k3d-loto-verify -n loto get pods,svc,pvc
kubectl --context k3d-loto-verify -n monitoring get pods
```

Keep verification game mutations on this cluster. Use `scripts/verify-e2e.sh`
for the authenticated browser regression, `node scripts/verify-round.js` for
the paced 20-player TV scenario, `node scripts/verify-tv-audio.js` for a real
voice-backed TV physics draw, and `node scripts/verify-split-ledger.js` after
the full split-app round to reconcile SQLite game, ticket, finance and history
records. These scripts refuse a different cluster or non-loopback binding. Do
not run them against `k3d-loto` or a shared game.

### Refresh Grafana dashboards on `loto-verify`

- [Application](http://localhost:3001/d/loto-overview/application):
  Health, Traffic and Resources on one page.
- [Logs](http://localhost:3001/d/loto-logs/logs): all components checked by
  default in this order: Frontend, Backend, TTS, Database, Test Console.
  One panel per selected component, with optional level filters.

Render first and record the current dashboard ConfigMap and the Prometheus,
Alloy and Grafana Helm revisions. Then run:

```bash
./scripts/monitoring-deploy.sh --render
./scripts/monitoring-deploy.sh --refresh-dashboards k3d-loto-verify
```

The refresh checks the game gateway and Engine.IO endpoint before and after
updating monitoring. It does not upgrade application workloads or Loki.
Verify the dashboard and datasource queries and check active Prometheus rules
after the refresh. If rules have not reloaded, confirm the mounted rule file
with `promtool check rules /etc/config/alerting_rules.yml` in the Prometheus
container before reloading. To roll back, restore the saved dashboard ConfigMap
and roll back only the changed monitoring releases to their recorded revisions.
