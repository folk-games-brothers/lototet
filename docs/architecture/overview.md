> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Architecture](overview.md) · [Checklist](../operations/implementation-checklist.md) · [Local cluster](../operations/local-cluster.md) · [Testing](../development/testing.md) · [Contributing](../development/contributing.md) · [Voice pipeline](../audio/voice-pipeline.md) · [Roadmap](../product/roadmap.md)

# Loto Tết - Architecture and Optimization Plan

**Design review:** [Proposed service split](#proposed-service-split) · [Existing deployment](#existing-deployment) · [Local access](#access-urlshosts-local-k3d).
The original `k3d-loto` cluster remains on the Phase 1–4 topology. The split
is installed and being acceptance-tested only on disposable `k3d-loto-verify`;
Sections 5–14 describe the original two-pod baseline for approximately 20 players.

## 1. Current State

- Realtime app: Node.js + Socket.IO (`backend/src/server.js`), static frontend (`frontend/`).
- Live state is held in Node.js. SQLite on the app PVC stores snapshots, finances and history; JSON is a migration input.
- TTS is a separate service (`backend/tts_service.py`, VieNeu) via `TTS_SERVICE_URL`.
- `voice-data/` is a local folder (gitignored), served by the app at `/voice-data`.
- Local dev run: `backend/scripts/start-local.sh`.

## 2. Current Machine Configuration (verified)

| Item | Value |
|---|---|
| OS | macOS 27.2.1 (Build 26B131) |
| Architecture | `arm64` (Apple Silicon) |
| CPU | Apple M4 (10 cores) |
| RAM | 16 GB |
| Disk | 228 GB, ~61 GB free (enough for local images/models/PVCs) |
| Project path | `/Users/tranthaiminhtan/homelab_practice/lototet` |
| `voice-data` | Available at `/Users/tranthaiminhtan/homelab_practice/lototet/voice-data` |
| Docker CLI | `29.10.2` installed (**daemon must be running before deploy**) |
| kubectl | `v1.36.1` installed |
| Helm | `v4.1.3` installed |
| k3d | v5.9.0, cluster `loto`, context `k3d-loto` |

### Machine-specific constraints
- 16 GB RAM is enough for k3d + app + tts + lightweight observability, but resource limits must be set and heavy stacks should not run at the same time.
- Docker Desktop daemon must be running; otherwise `docker`/`k3d` will not work.
- Cluster/container management UI: use **Docker Desktop** for containers/runtime; use **Headlamp** for Kubernetes UI (optional but installed). Kubernetes app deployment is managed via `kubectl`/`helm`.
- Local `voice-data` already exists, so mount it directly (do not copy into images).

## 3. Original migration baseline

| Area | Current (baseline) | After migration |
|---|---|---|
| Run mode | `start-local.sh` (Node + TTS run locally) | Helm deploy to k3d (1 replica) |
| App runtime | Node.js + Socket.IO local/container process | `app` Deployment + Service on k3d |
| TTS runtime | VieNeu/FastAPI run locally (script) | `tts` Deployment + internal Service on k3d |
| Realtime game state | In-memory in Node process | Still in-memory in Node process (1 replica) |
| Persistent data | JSON files in `DATA_DIR` | SQLite file in `DATA_DIR` (PVC `/app/data`) |
| Configuration | Local env/script | `values.yaml` + ConfigMap/Secret (Helm) |
| `voice-data` | Local folder, served via `/voice-data` | Mount local `/Users/tranthaiminhtan/homelab_practice/lototet/voice-data` into `app` and `tts` pods (`/voice-data`) |
| TTS cache | No standard file cache | File cache on PVC (hash key `text + voice_ref/version + settings`) |
| App -> TTS connection | `TTS_SERVICE_URL` local | `TTS_SERVICE_URL` points to in-cluster `tts` Service (`http://tts:5001`) |
| Observability | Scattered logs (`docker logs`/terminal) | Prometheus + Grafana + Loki (Phase 4) |
| Frontend | Static + Socket.IO, reads local `/voice-data` | Keep static + Socket.IO, still reads mounted `/voice-data` |

## 4. Simple Infrastructure Architecture (flowchart)

### Proposed service split

**Four application pods** plus one optional Test Console pod in namespace `loto`.
All five were installed in the isolated verification cluster; the original
`k3d-loto` cluster was left unchanged. The frontend pod also acts as the web
gateway; it does not need a separate proxy pod. The Console scales to zero
independently. Monitoring, Headlamp and Kubernetes system pods are excluded.

| Workload | Boundary | Service |
|---|---|---|
| `frontend` | Serves HTML, CSS, all browser JS and voice clips; reverse-proxies game APIs and Socket.IO | NodePort `31000`, Service port `3000` |
| `backend` | Express, Socket.IO, admin auth, game state, draws, ticketing and finance logic; JS modules call each other in-process | ClusterIP `3000` |
| `db` | Internal persistence API; sole owner of the SQLite file and its PVC | ClusterIP `8080` |
| `tts` | VieNeu/FastAPI, read-only voice references and persistent TTS cache | ClusterIP `5001` |
| `test-console` | Starts and observes one isolated test session at a time; never plays against the live backend | NodePort `31002`, Service port `3002` |

This is the verified topology for the M4 / 16 GiB lab, not a capacity
guarantee. Keep the Test Console off by default after testing. The isolated
Console completed a 20-player, 60-ticket real-TV round at the original 10 s
roll and 9 s post-landing interval: 38 draws, $300,000 (test currency) prize
and $300,000 paid, with its separate SQLite ledger verified. The split-cluster
live-DB 20-player round is a separate acceptance check. During the five-pod
run the k3d node stayed below 60% memory and around 8% CPU at a sampled
post-settlement point; the VieNeu pod used about 2.7 GiB.

**Internal calls use ClusterIP; browser entry points use NodePort.** Resolve Services by DNS, never by hard-coded IP, pod address or NodePort. A NodePort Service also has a ClusterIP, so internal clients use its normal Service port without a second Service.

#### Proposed web access

| Browser entry point on macOS | NodePort (TCP) | Internal Service DNS and port |
|---|---:|---|
| [Admin](http://localhost:3000/) · [Player](http://localhost:3000/play.html) · [TV](http://localhost:3000/tv.html) · [Voice test](http://localhost:3000/voice-test.html) | 31000 | `frontend.loto.svc.cluster.local:3000` |
| [Grafana](http://localhost:3001/) | 31001 | `grafana.monitoring.svc.cluster.local:80` |
| [Test Console](http://localhost:3002/test-console.html) (enabled for testing) | 31002 | `test-console.loto.svc.cluster.local:3002` |
| [Headlamp](http://localhost:4466/) | 31466 | `headlamp.kube-system.svc.cluster.local:80` |

On macOS, k3d nodes run inside Docker. Publish each host port to the corresponding **node** port, e.g. `-p "127.0.0.1:3000:31000@server:0"` at cluster creation. Apply the same mapping pattern to the other rows. Helm alone does not publish Docker ports. Check existing mappings and back up PVC data before planning any cluster replacement. No `kubectl port-forward` is needed once mapped.

- Keep all four host bindings on loopback by default. For phones or a TV on the LAN, publish **only the gateway** on the trusted LAN interface and set `LOTO_PUBLIC_HOST` accordingly. This also makes the admin login reachable. NodePort listens on cluster nodes; loopback binding limits Docker host publishing, not access from other node networks.
- Share one gateway origin for HTML, scripts, `/api/` and `/socket.io/`. Keep all other game Services, DB, TTS, Prometheus and Loki **ClusterIP only**. Do not proxy internal metrics or test controls through the game gateway.

```mermaid
flowchart TB
    B["Browser · localhost:3000<br/>Admin / · Player /play.html · TV /tv.html"]
    B -->|"k3d host mapping"| NP["NodePort 31000"]:::edge
    subgraph K["k3d · namespace loto · one replica per workload"]
      NP -->|"HTTP + Socket.IO"| FE["frontend :3000<br/>Static pages, assets and reverse proxy"]:::fe
      FE -->|"ClusterIP · API + WebSocket / polling"| BE["backend :3000<br/>Node.js + Socket.IO + game logic"]:::be
      BE -->|"ClusterIP · persistence API"| DB["db :8080<br/>SQLite single writer"]:::data
      DB --> DATA[("SQLite PVC<br/>/app/data/loto.db")]:::data
      BE -->|"ClusterIP · speech request"| TT["tts :5001<br/>VieNeu / FastAPI"]:::speech
      TT --> CACHE[("TTS cache PVC")]:::data
    end
    VD[/"Local voice-data · read only"/] -.-> FE & TT
    classDef edge fill:#FFEDD5,stroke:#EA580C,color:#7C2D12
    classDef fe fill:#DBEAFE,stroke:#2563EB,color:#172554
    classDef be fill:#DCFCE7,stroke:#15803D,color:#14532D
    classDef data fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef speech fill:#F3E8FF,stroke:#9333EA,color:#581C87
    class VD speech
    linkStyle 0,1 stroke:#C2410C,stroke-width:4px;
    linkStyle 2 stroke:#15803D,stroke-width:3px;
    linkStyle 3,4,6 stroke:#A16207,stroke-width:3px;
    linkStyle 5 stroke:#7E22CE,stroke-width:3px;
    linkStyle 7,8 stroke:#0F766E,stroke-width:3px,stroke-dasharray:7 4;
```

**Line legend:** 🟠 **Thick orange** = browser access via NodePort · 🟢 **Green** = frontend to backend · 🟡 **Dark amber** = DB and PVC access · 🟣 **Purple** = TTS requests · **Dashed teal** = read-only `voice-data` mounts. Internal URLs use Service DNS: `http://backend:3000`, `http://db:8080` and `http://tts:5001`.

| Browser page | Scripts requested through the gateway |
|---|---|
| Admin `/` | `announcer.js`, `host.js` |
| Player `/play.html` | `player.js` |
| TV `/tv.html` | `audio.js`, `announcer.js`, `mascot.js`, `tv.js` plus vendor Matter.js |
| Voice test `/voice-test.html` | Static page served by `frontend` |

All six frontend JS files are served from the same pod and execute in the browser. Keep the existing page paths, audio URLs and Socket.IO path. Keep backend JS modules together; do not add network calls for draw timing, ticket generation or prize calculation.

#### Test Console and monitoring

```mermaid
flowchart LR
    DEV["Operator"] -->|"localhost:3002 → NodePort 31002"| C["test-console :3002<br/>ui-server.js + test-console.html"]
    C -->|"Run Real-Time Test"| R["Paced batch runner + sandbox app<br/>Child processes in the console pod"]
    R -->|"test state only"| TMP[("Temporary SQLite · emptyDir")]
    DEV -->|"Console opens session TV · same origin"| TV["TV tab · real browser"]
    TV -->|"Socket.IO through Console proxy"| R
    DEV -->|"localhost:3001 → NodePort 31001"| GF["Grafana :80"]
    DEV -->|"localhost:4466 → NodePort 31466"| HL["Headlamp :80"]
    GF -->|"ClusterIP · PromQL"| PR["prometheus-server :80 → :9090"]
    GF -->|"ClusterIP · LogQL"| LK["Loki :3100"]
    PR -->|"scrape /metrics"| SV["Application pods"]
        SV -->|"stdout / stderr"| PT["Alloy"]
        PT -->|"push"| LK
    classDef ops fill:#FCE7F3,stroke:#BE185D,color:#831843
    class GF,HL,PR,LK,PT ops
    linkStyle 0,3,5,6 stroke:#C2410C,stroke-width:4px;
    linkStyle 1,4 stroke:#15803D,stroke-width:3px;
    linkStyle 2 stroke:#A16207,stroke-width:3px;
    linkStyle 7,9 stroke:#1D4ED8,stroke-width:3px,stroke-dasharray:7 4;
    linkStyle 8,10,11 stroke:#BE185D,stroke-width:3px;
```

**Line legend:** 🟠 **Thick orange** = web access via NodePort · 🟢 **Green** = test execution and sandbox connections · 🔵 **Dashed blue** = metrics scrape and query · **Pink** = log collection and query · 🟡 **Dark amber** = isolated test storage.

- **Planned rename:** `frontend/test-dashboard.html` → `frontend/test-console.html`. Update `backend/test/ui-server.js`, links and startup messages together. Bind the console to the pod interface on port 3002, not pod loopback. Require authentication before enabling its NodePort. Keep test runs isolated from live storage and cluster credentials.
- **Grafana diagnosis:** probe Admin, Player and TV through the gateway, check their JS responses and run browser smoke tests for rendering and Socket.IO. Show these separately from API readiness, DB read/write readiness and TTS health. Show missing samples as **Unknown**, not **Up**. A successful metrics scrape does not prove that a page works.

#### Grafana dashboard organization

**Implemented and verified on `k3d-loto-verify` only.** Organize by service/workload, not
by fixed pod names. The **Application** dashboard shows Health, Traffic and
Resources in that order on one page. The Health grid always shows all
services. The service and pod filters apply to Traffic, Resources and
Container restarts only. Operators should be able to scroll
through the dashboard without opening a Service Detail page. Keep **Logs**
on a separate dashboard. There is no Monitoring Platform dashboard;
Prometheus rules, scrapes and datasource health checks still run.

| Section | Layout | Signals |
|---|---|---|
| **1 — Health** | One compact Grafana Canvas grid, with grouped tiles for Frontend, Backend, Database, TTS, Test Console and Headlamp. Canvas uses Zoom to content to fit the panel without stretching tiles. Container restarts over 15 minutes sit beside the grid. | One square per check at the end of the selected time range (now by default), not a history strip. `OK` is green, `Down` red, `Unknown` amber and `Off` gray. |
| **2 — Traffic** | HTTP request rate, 5xx and latency by service; active and new Socket.IO connections for the realtime backend. | Zero traffic is different from missing telemetry. HTTP request rate does not represent open sockets. |
| **3 — Resources** | CPU and memory working set vs. requests/limits, and OOM by service; optionally filter by pod. | Use stable workload labels. Node capacity and observability-stack health are outside this dashboard. |

The **Frontend** group has tiles for gateway `/health`, Admin (page + JS),
Player (page + JS), TV (page + JS), and Socket.IO (client JS + Engine.IO
handshake). A grouped row is `Down` if any required check fails, `Unknown` if
none has failed but a required check has no data, and `OK` only if all pass.
Keep the underlying results available for diagnosis. These are HTTP and
handshake checks, not substitutes for browser E2E.

The **Backend** group has tiles for API `/health` and `/ready` (DB
dependency). Do not show a Backend-to-TTS status until there is a probe of
that path. A successful metrics scrape alone does not establish that an
 operator-facing page works.

The **Headlamp** tile reports Deployment readiness from kube-state-metrics.
The pod's readiness probe checks `GET /`; the tile does not verify browser
login or RBAC. Zero desired replicas is `Off`; missing replica telemetry is
`Unknown`. Prometheus ingests only Headlamp's desired and ready replica
metrics from `kube-system` for this view.

##### Logs dashboard

Show a separate chronological log panel for each selected component, with
entries identifiable by service, pod and container. Preserve the selected
time range when opening Logs from Application. Each panel displays oldest to
newest and opens at the bottom, where the newest log is. Grafana refreshes
the selected time range every 30 seconds by default; the Test Console
instead scrolls to the bottom of its own log as each event arrives.

- **Component** starts with `Frontend`, `Backend`, `TTS`, `Database` and
  `Test Console` individually checked. There is no combined `All` option
  or merged stream. Unchecking a component hides its panel without
  changing the queries for the remaining panels. Each current component
  maps to a stable service label, not a pod name.
- **Pod** and **Container** are optional filters scoped to the selected
  components. `All` here means all pods/containers **within each panel**.
- **Level** defaults to `All`: include classified and unclassified entries,
  including older entries with no level label. Only offer named categories
  actually present in the selected log scope and time range (e.g. `Debug`,
  `Info`, `Warn`, `Error`). Selecting a category shows only entries with
  that level; unclassified entries remain in `All`, not a named category.
- Use explicit structured level fields or recognizable log prefixes.
  Do not infer a category from arbitrary words in the message. Keep
  request/player/socket IDs in log content, not Loki labels.

**Existing baseline on the isolated split cluster:** per-service request, error,
latency and Socket.IO metrics; DB operation metrics and a dependency-aware
backend readiness check; TTS health/cache metrics; kube-state/container
resource scrapes; stable service/pod labels; Alloy-to-Loki logs; and periodic
Admin/Player/TV/Socket.IO synthetic checks. The DB health signal must use its
Prometheus scrape (whose handler runs `SELECT 1`): the DB NetworkPolicy
deliberately permits its API only from the backend and Prometheus pods.
Dashboard and datasource queries were exercised against live Prometheus and
Loki. Keep this separate from a cutover: `k3d-loto` still runs the original
topology.

The Database tile and alert use `loto_db_ready` from Prometheus directly,
not the Grafana datasource probe. Scrape loss is a monitoring alert; on the
Database tile a missing readiness sample is `Unknown`. Check Backend
`/ready` and verify a read through the authenticated DB API before diagnosing
a database outage. Ignore samples from unhealthy probe exporters and exclude
intentionally disabled workloads from service-health alerts.

#### Run Real-Time Test

The isolated Test Console runs a separate child app with a fresh temporary
SQLite database. Its real-time runner observes a browser TV's physics and
landing events and leaves the application's roll/pause timers unchanged. The
fast smoke runner remains a separate CI option; do not substitute it for the
real-TV acceptance run.

**Real-Time + Voice** exercises the same BotSing draw logic as the main
game against temporary data: the isolated backend picks a number and
recording, the shared TV lands the ball masked as `?` before the number
song, and the runner matches the plan to the revealed result. The TV
reports the result and landing together at reveal. During the continuation
the backend reserves the next number and the cage starts the next spin.
The final continuation clip can bring that ball into the tray as `?` without
publishing it; the number song follows after the continuation and landing,
without an added pause. The Console keeps grouped
greetings for scripted arrivals, only in the lobby. Plain Real-Time
still tests ordinary physics without BotSing or TTS.

| Step | What happens after clicking **Run Real-Time Test** |
|---|---|
| 1. Prepare | Start an isolated app child process bound to pod loopback with a fresh SQLite database. Notify the operator to open the session TV and enable audio with a click if required. Wait for the TV to register before starting the game. |
| 2. Players join and lock | Default to 20 players: five solo players, three batches of two, then three batches of three. Players in a batch act concurrently, but each waits for acknowledgements and pauses 1–3 seconds between actions. Finish the whole batch before starting the next. Cycle ticket counts through 1, 2, 3 and 4 (five players per count with 20 players) and verify 50 locked tickets plus the sandbox ledger before drawing. |
| 3. Draw at game speed | Use the real auto-draw flow. Plain Real-Time keeps the configured roll time and pause after landing; BotSing uses its continuous audio handoff. The TV runs physics and reports the result and landing. The runner only observes: it never emits `draw:physics-result` or shortens a timer. |
| 4. Finish and report | Stop at the configured winner limit or normal game completion. Check payout, duplicate draws and ticket totals against the sandbox DB. Show timestamps for rolling, result, landing and next draw. A lost TV connection or missing event fails the run rather than forcing a result. |

Serve the test TV and its Socket.IO connection through the authenticated
Console, not through the live frontend. The earlier fixed-three-ticket
20-player acceptance completed with 60 locked tickets and a ledger-verified
payout. `off` waits for pod termination;
the pod has only a bounded `emptyDir`, so its runner and test DB cannot survive.
Keep **Quick Smoke** separate for CI. The split app's actual TV path also
completed a physics draw with six successful media `play()` calls, two
successful local voice-asset responses and no browser errors. Cold TTS was
4.881 s, warm-cache TTS was 0.006 s, and both returned the same valid 92,160
frame WAV. A full check of all 67 available audio clips remains a separate
scenario because a real round may finish earlier.

#### Optional service controls (implemented)

Use the guarded operator script from the repository root. It accepts only the
two local k3d contexts and verifies replica and EndpointSlice convergence:

```bash
# Start Docker Desktop first, then from the repository root:
./scripts/service.sh test-console status
./scripts/service.sh test-console on
./scripts/service.sh test-console off

./scripts/service.sh headlamp status
./scripts/service.sh headlamp on
./scripts/service.sh headlamp off
```

- `on` applies that component's separate Helm release/values, waits for its Deployment to become Ready, then prints its URL.
- `off` for Test Console first cancels/finishes the active run, terminates and waits for all sandbox app/runner child processes, exports any requested report, then scales the Console Deployment to zero and verifies there are no ready endpoints. Its temporary SQLite database is ephemeral (`emptyDir`) and is discarded with the pod; do not leave a sandbox DB process or separate temp-DB workload running.
- `off` for Headlamp scales its Deployment to zero and verifies there are no ready endpoints. It does not delete persistent data.
- `status` reports Helm release, desired/ready replicas, endpoint availability and URL.
- Turning a workload off may leave its NodePort reserved; the URL will not serve traffic until it is started again. Do not treat an open TCP port as proof the service is healthy.
- These controls are for the local lab only. Keep Test Console isolated from production/live data. Keep Headlamp's RBAC scope documented and do not expose its NodePort to an untrusted network.

#### State ownership and rollout

1. **Separate the frontend first.** Proxy the existing API, TTS proxy route and Socket.IO path to the backend ClusterIP, including WebSocket upgrades and polling. Verify page assets, admin login, TV playback and reconnection. Leave the existing DB mount unchanged during this step.
2. **Move the DB with a single writer.** SQLite has no network listener. Wrap `sqlite-store.js` in an internal API with one pod and `Recreate`. Use a bounded client in the backend and restrict DB ingress to the backend plus the metrics scraper, with service credentials for writes. Quiesce writes, take a WAL-safe backup, release the app mount, then mount the existing PVC only in `db`. Commit related ticket, balance and history changes atomically before broadcasting. Do not retry financial commands without a unique command ID and deduplication.
3. **Verify and retain rollback.** Keep the existing TTS workload and cache PVC. Compare 20-player latency, duplicate charges, cold/warm TTS and TV playback against the baseline. To roll back the DB split, stop the DB writer before returning the PVC to the compatible app; restore the backup only if needed. Keep the previous frontend route available until the new route is verified.

**Current DB adapter caveat:** the existing synchronous game-engine store
contract is preserved with a worker-thread HTTP bridge. Each remote operation
can block the backend event loop for up to five seconds; on ambiguous DB
failure it fails closed rather than retrying a financial write. The current
isolated acceptance produced no DB failures. This is a deliberate compatibility
bridge, not the desired long-term async API; revisit it before materially
increasing load or replicas.

### Existing deployment

The current `app` pod still serves all browser files, handles Socket.IO and opens SQLite directly. TTS already runs separately. The following URLs and commands apply to this deployment only.

```mermaid
flowchart LR
    U["Players / Admin / TV<br/>Browser"]:::user -->|"http://localhost:3000<br/>(kubectl port-forward svc/app 3000:3000)<br/>HTTP + Socket.IO"| APP_SVC["Service: app<br/>ClusterIP :3000"]:::svc

    subgraph MAC["Local machine - macOS Apple M4 16GB"]
      subgraph K3D["k3d cluster - namespace loto"]
        APP_SVC -->|"targetPort 3000<br/>/health"| APP["Deployment: app<br/>Node.js + Socket.IO<br/>container :3000<br/>1 replica / Recreate"]:::app
        APP -->|"http://tts:5001<br/>(TTS_SERVICE_URL)"| TTS_SVC["Service: tts<br/>ClusterIP :5001"]:::svc
        TTS_SVC -->|"targetPort 5001<br/>/health"| TTS["Deployment: tts<br/>VieNeu / FastAPI<br/>container :5001<br/>1 replica"]:::tts

        APP -->|read/write persistent data| DB[("PVC: app-data<br/>SQLite /app/data/loto.db")]:::storage
        TTS -->|read/write audio cache| CACHE[("PVC: tts-cache<br/>/app/cache/tts")]:::storage
      end

      VD[/"Local voice-data<br/>/Users/.../lototet/voice-data/"/]:::local -->|mount /voice-data| APP
      VD -->|mount /voice-data| TTS

      subgraph OBS_STACK["Observability (Phase 4)"]
        PROM["Prometheus<br/>:9090 /metrics scrape"]:::obs
        GRAF["Grafana<br/>:3001 dashboard"]:::obs
        LOKI["Loki<br/>:3100 logs"]:::obs
      end

      PROM -. "scrape /metrics" .-> APP
      APP -. "container logs" .-> PT["Promtail"]:::obs
      TTS -. "container logs" .-> PT
      PT -. "push" .-> LOKI
      GRAF -. query .-> PROM
      GRAF -. query .-> LOKI
    end

    classDef user fill:#E3F2FD,stroke:#1E88E5,color:#0D47A1,stroke-width:2px;
    classDef svc fill:#FFF3E0,stroke:#FB8C00,color:#E65100,stroke-width:2px;
    classDef app fill:#E8F5E9,stroke:#43A047,color:#1B5E20,stroke-width:2px;
    classDef tts fill:#F3E5F5,stroke:#8E24AA,color:#4A148C,stroke-width:2px;
    classDef storage fill:#FFFDE7,stroke:#F9A825,color:#F57F17,stroke-width:2px;
    classDef local fill:#E0F7FA,stroke:#00ACC1,color:#006064,stroke-width:2px;
    classDef obs fill:#FCE4EC,stroke:#D81B60,color:#880E4F,stroke-dasharray: 5 5,stroke-width:2px;

    style MAC fill:#F3F7FF,stroke:#546E7A,stroke-width:2px,color:#263238
    style K3D fill:#F1F8E9,stroke:#7CB342,stroke-width:2px,color:#33691E
    style OBS_STACK fill:#FFF1F5,stroke:#D81B60,stroke-width:2px,color:#880E4F

    linkStyle 0,1 stroke:#C2410C,stroke-width:4px;
    linkStyle 2,3 stroke:#7E22CE,stroke-width:3px;
    linkStyle 4,5 stroke:#A16207,stroke-width:3px;
    linkStyle 6,7 stroke:#0F766E,stroke-width:3px,stroke-dasharray:7 4;
    linkStyle 8,12 stroke:#1D4ED8,stroke-width:3px,stroke-dasharray:7 4;
    linkStyle 9,10,11,13 stroke:#BE185D,stroke-width:3px;
```

**Line legend:** 🟠 **Thick orange** = current browser access via port-forward (not NodePort) · 🟣 **Purple** = TTS requests · 🟡 **Dark amber** = PVC access · **Dashed teal** = `voice-data` mounts · 🔵 **Dashed blue** = metrics · **Pink** = logs.

### Access URLs/Hosts (local k3d)

| Component | URL/Host | Port | Access method | Notes |
|---|---|---:|---|---|
| App (web game + admin + TV) | `http://localhost:3000` | 3000 | `kubectl -n loto port-forward svc/app 3000:3000` | Main URL for usage/testing |
| App health | `http://localhost:3000/health` | 3000 | Via app port-forward | Readiness/liveness check |
| TTS health (internal) | `http://tts:5001/health` | 5001 | In-cluster (or debug port-forward: `kubectl -n loto port-forward svc/tts 5001:5001`) | Called by app via `TTS_SERVICE_URL=http://tts:5001`; no public exposure needed |
| Grafana (Phase 4) | `http://localhost:3001` | 3001 | `kubectl -n monitoring port-forward svc/grafana 3001:80` | Only when observability is installed |
| Prometheus (Phase 4) | `http://localhost:9090` | 9090 | `kubectl -n monitoring port-forward svc/prometheus-server 9090:80` | Only when observability is installed |
| Loki (Phase 4) | No browser URL | 3100 | ClusterIP only; queried by Grafana at `http://loki.monitoring.svc.cluster.local:3100` | Open logs in Grafana → Explore → Loki or the dashboard Logs panel. No NodePort or routine port-forward. |
| Headlamp (cluster UI) | `http://localhost:4466` | 4466 | `kubectl -n kube-system port-forward svc/headlamp 4466:80` | Kubernetes UI for cluster/workload inspection |

### Login / credentials (local lab)

| Service | Username | Password / Token | Notes |
|---|---|---|---|
| App (Loto web) | _(none)_ | _(none)_ | Player/TV pages have no login |
| App admin (Loto) | _(none)_ | Set via env/secret (`ADMIN_PASSWORD_HASH`/`ADMIN_PASSWORD_SALT`) | Do not store plaintext password in docs/repo |
| Grafana | `admin` | `admin` | Local lab default set in Helm values; change if exposed beyond local machine |
| Prometheus | _(none)_ | _(none)_ | No auth by default (local port-forward only) |
| Loki | _(none)_ | _(none)_ | API endpoint; no auth by default |
| Headlamp | _(none)_ | Kubernetes token | Get token: `kubectl --context k3d-loto -n kube-system create token headlamp` |

> Note: For local k3d, port-forward is the simplest option. If a fixed LAN URL is needed, use Ingress/NodePort and set `LOTO_PUBLIC_HOST` accordingly.

## 5. Principles

- Backend is the source of truth (tickets/results/config).
- **Priority:** important data (tickets/results/config) is stored in **server-side SQLite**.
- Prefer simplicity, stability, and debuggability.
- Frontend remains static + Socket.IO.
- `voice-data` stays local; add/edit/delete files or folders must be reflected immediately.

## 6. Selected Technologies

| Area | Choice |
|---|---|
| Database | **SQLite** |
| TTS cache | **File cache on disk/PVC** (hash key `text + voice_ref/version + settings`) |
| Deployment | **Helm chart on Kubernetes (k3d)** |
| K8s lab environment | **k3d**, 1 replica |
| `voice-data` media | **Direct mount from local machine into pods** (hostPath/bind mount) |
| Observability (Phase 4) | **Prometheus + Grafana + Loki** (installed via Helm) |
| Cluster UI | **Headlamp** (installed via Helm) |

## 7. State and Data Boundary

### Stored in SQLite (persistent data)
- Tickets, game history, results, game configuration.
- Required admin/session data (if any).
- Metadata needed for post-restart recovery (not realtime ticks).

### Kept in memory (running state)
- Current running game state, timers, locks/dedup guards in process.
- Current socket connections.

### On pod/app restart
- Persistent data in SQLite is preserved (PVC).
- In-memory running game state may be lost; rule: the running game ends or is only minimally recovered from saved data.
- Keep **1 replica** to avoid state conflicts.

## 8. SQLite

- Suitable for 1 app / 1 replica, small data.
- Provides transactions/queries/indexes; safer than JSON for writes.
- DB file on PVC: `/app/data/loto.db`.
- Only 1 app process/replica writes to the DB.
- Migration path: **current JSON -> SQLite**.

### Write safety configuration
- Enable `WAL` + `busy_timeout`.
- Single writer (1 app replica).
- Fixed DB path via env/config (`DATA_DIR=/app/data`, `DB_PATH=/app/data/loto.db`).

### Migration & backup
- One-time migration script: JSON -> SQLite (idempotent, with logs/verification).
- Before cutover to SQLite: stop writes (short maintenance window), back up JSON, verify record counts/checksums.
- Backup: copy SQLite snapshot when the app is not writing (or use a safe backup mechanism).
- Restore: replace DB file + restart app.
- For schema changes: use versioned migrations.

#### Cutover procedure (JSON -> SQLite, k3d/PVC)
1. **Preflight**: backup JSON (`game-state.json`, `finance.json`, `history.json`); confirm app stopped or no writes.
2. **Copy JSON into pod/PVC** (or mount it) and run migration:
   ```bash
   POD=$(kubectl --context k3d-loto -n loto get pod -l app.kubernetes.io/component=app -o jsonpath='{.items[0].metadata.name}')
   kubectl --context k3d-loto -n loto cp backend/data/. "$POD":/tmp/jsondata/
   kubectl --context k3d-loto -n loto exec "$POD" -- sh -c 'DATA_DIR=/tmp/jsondata DB_PATH=/app/data/loto.db SCHEMA_PATH=/app/backend/src/db/schema.sql node --experimental-sqlite scripts/migrate-json-to-sqlite.mjs'
   ```
3. **Verify counts** (docs/state/finances/history/tickets) from migration output.
4. **Restart app** to load migrated DB:
   ```bash
   kubectl --context k3d-loto -n loto rollout restart deploy/loto-app
   kubectl --context k3d-loto -n loto rollout status deploy/loto-app --timeout=120s
   ```
5. **Smoke test**: `/health`, `/api/state`, create/draw flow.

#### Backup / restore procedure (SQLite WAL)
- **Backup (safe, online snapshot)**:
  ```bash
  kubectl --context k3d-loto -n loto exec deploy/loto-app -- sh -c "node --experimental-sqlite -e \"const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/app/data/loto.db');db.exec(\\\"VACUUM INTO '/tmp/loto-backup.db'\\\");db.close();\""
  kubectl --context k3d-loto -n loto cp <pod>:/tmp/loto-backup.db ./loto-backup.db
  ```
- **Do NOT** copy only `loto.db` while app is running in WAL mode (WAL/SHM contain live data).
- **Restore** (maintenance window):
  1. Scale app to 0 / stop writes: `kubectl -n loto scale deploy/loto-app --replicas=0`
  2. Copy backup into PVC path as `/app/data/loto.db` (remove stale `-wal`/`-shm`).
  3. Scale app to 1: `kubectl -n loto scale deploy/loto-app --replicas=1`
  4. Verify `/health` and `/api/state` counts/data.

## 9. Helm Deployment (k3d)

### Suggested structure
```text
helm/loto/
  Chart.yaml
  values.yaml
  templates/
    app-deployment.yaml
    app-service.yaml
    tts-deployment.yaml
    tts-service.yaml
    pvc-data.yaml
    pvc-tts-cache.yaml
    configmap.yaml
    secret.yaml

helm/monitoring/
  grafana-values.yaml
  lototet-dashboard.json
  headlamp-rbac.yaml
```

### Setup commands for this machine
```bash
# 1) Install k3d (if missing)
brew install k3d

# 2) Create k3d cluster and mount local voice-data
k3d cluster create loto \
  --agents 0 \
  --volume "/Users/tranthaiminhtan/homelab_practice/lototet/voice-data:/voice-data@all"

# 3) Build local images
docker build -f backend/Dockerfile -t lototet-app:local .
docker build -f backend/Dockerfile.tts -t lototet-tts:local .

# 4) Import images into k3d
k3d image import lototet-app:local lototet-tts:local -c loto

# 5) Deploy
helm upgrade --install loto ./helm/loto -n loto --create-namespace
```

### Deployment rules
- Namespace: `loto`.
- `app` and `tts` are separate Deployments/Services.
- `app` calls TTS via internal Service (`TTS_SERVICE_URL=http://tts:5001`).
- `app` runs **1 replica**, `strategy: Recreate` (fits RWO PVC + SQLite + in-memory state).
- `tts` defaults to 1 replica.
- PVCs for app data (SQLite) and TTS cache.
- `voice-data` is mounted from local into both `app` and `tts`; do not copy into images.
- Configure via `values.yaml` + ConfigMap/Secret (do not commit real secrets).

### Local access (k3d)
- Simplest: `kubectl -n loto port-forward svc/app 3000:3000`.
- If a fixed LAN URL is needed: configure Ingress/NodePort + `LOTO_PUBLIC_HOST`.

### Health / Resources / Images
- `app`: HTTP `readinessProbe`/`livenessProbe` (`/health`); add endpoint if missing.
- `tts`: HTTP `startupProbe` + `readinessProbe`/`livenessProbe` (`/health`).
- Probe separation: startup for model loading (tts), readiness for traffic, liveness for stuck process.
- `imagePullPolicy: IfNotPresent` for locally imported images.

Suggested resources for 16GB RAM machine (starting point, tune by observation):

| Service | Request | Limit |
|---|---:|---:|
| `app` | 128Mi RAM / 100m CPU | 512Mi RAM / 1 CPU |
| `tts` | 1Gi RAM / 500m CPU | 4Gi RAM / 2 CPU |

> Note: `tts` runs CPU in container; prioritize stability on this machine. Do not run heavy observability at the same time when testing TTS load.

### Minimum Config/Secret
- Config: `PORT=3000`, `TTS_SERVICE_URL=http://tts:5001`, `DATA_DIR=/app/data`, `DB_PATH=/app/data/loto.db`, `TTS_CACHE_DIR=/app/cache/tts`, `VIENEU_VOICE_REF_AUDIO=/voice-data/loto-voice-maygira.mp3`, `LOTO_PUBLIC_HOST` (if needed).
- Secret: sensitive admin/session values (if any), storage access keys (only if used later).

## 10. Voice-data (local mount, immediate reflect)

1. Ensure Docker daemon is running.
2. Create k3d cluster with local folder mount (absolute path):
   ```bash
   k3d cluster create loto \
     --agents 0 \
     --volume "/Users/tranthaiminhtan/homelab_practice/lototet/voice-data:/voice-data@all"
   ```
3. In Helm chart, mount `/voice-data` into both `app` and `tts` pods.
4. App/TTS read from `/voice-data`.

Rules:
- Local/dev k3d only on this machine.
- Do not use `subPath` for folders that must reflect added/removed child files.
- Ensure local folder read permissions (non-root containers); mount read-only if read-only is enough.
- Docker Desktop must be allowed to access the project/voice-data path.

## 11. TTS Cache

- Cache rendered TTS audio on disk (PVC).
- Cache path via env (`TTS_CACHE_DIR=/app/cache/tts`) and PVC mount.
- Cache key: hash of `text + voice_ref (path or content version/hash) + settings`.
- Add cleanup policy (TTL/size limit) to avoid filling PVC.

## 12. Frontend

- `localStorage`: only lightweight UI/session convenience data.
- Audio: preload only necessary files, lazy-load number clips, cache static assets.
- UI: static + Socket.IO.

## 13. Implementation Roadmap

### Phase 1 - Helm + k3d
- Install `k3d` (`brew install k3d`).
- Create Helm chart `helm/loto`.
- Build app/tts images, import into k3d.
- Deploy `app` + `tts` with probes, resource limits, `values.yaml`.
- Smoke test: app opens, TTS `/health` is OK, basic flow works.

### Phase 2 - Voice-data mount
- Mount local `voice-data` into k3d/pods (`app` + `tts`).
- Verify add/edit/delete files/folders are reflected immediately.

### Phase 3 - SQLite
- Design schema + JSON -> SQLite migration script.
- Switch app persistent reads/writes to SQLite.
- Verify data, backup/restore, finalize migration procedure.

### Phase 4 - Cache & observability
- Add TTS file cache on PVC + cleanup policy.
- Add `/metrics` for backend.
- Install Prometheus + Grafana + Loki via Helm.
- Basic alerts: app down, TTS down, error rate.

#### Grafana will show (Phase 4 scope)
| Source | Dashboard/Panel | Notes |
|---|---|---|
| Prometheus | App up/down, TTS up/down | Health/probe or `up` metric |
| Prometheus | Backend request rate, error rate, latency | From backend `/metrics` |
| Prometheus | Node CPU & RAM (local machine) | From `prometheus-node-exporter` |
| Prometheus | TTS proxy requests/errors, socket connections, uptime | From backend `/metrics` (implemented) |
| Loki | Centralized app/tts logs, filter by service/level/time | For debugging |
| Alerts | App down, TTS down, high 5xx rate | Prometheus alert rules (`lototet-basic`) |

#### Provisioned dashboard / config
- Grafana dashboard is auto-provisioned: **LotoTet / LotoTet Overview** (`helm/monitoring/lototet-dashboard.json`, `helm/monitoring/grafana-values.yaml`).
- Prometheus alert rules: `LotoAppDown`, `LotoTTSDown`, `LotoAppHigh5xxRate`.
- Headlamp UI installed (`kube-system`) + RBAC manifest: `helm/monitoring/headlamp-rbac.yaml` (local lab).

#### Data freshness (not hard real-time)
- **Prometheus**: pull/scrape metrics every **15s** (recommended for local lab). Dashboard auto-refresh every **15-30s**.
- **Loki**: logs are pushed/collected near real-time (seconds), visible after ingest.
- Grafana is for monitoring/troubleshooting (near real-time), not sub-second realtime control.

## 14. Rollout / Rollback Checklist

### Preflight
- Docker daemon is running; `kubectl`, `helm`, `k3d` are ready.
- Back up existing JSON/DB.
- Build images, import into k3d.
- Verify `voice-data` mount, PVCs, env/secret.

### Deploy
- `helm upgrade --install loto ./helm/loto -n loto --create-namespace`
- Wait for pods Ready (`app`, `tts`).

### Verify
- Health endpoints are OK.
- Smoke test: create game, TTS works, new `voice-data` file is visible immediately.
- Verify SQLite data reads/writes.

### Rollback
- `helm rollback loto <revision> -n loto`.
- Keep PVC/data.
- If DB migration fails: restore SQLite/JSON backup using the finalized procedure.
