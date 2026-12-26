# Loto Tết - Optimization Plan (finalized)

This document summarizes the optimization plan for `lototet` (target: ~20 players, 1 replica), aligned with the current machine configuration.

## 1. Current State

- Realtime app: Node.js + Socket.IO (`backend/src/server.js`), static frontend (`frontend/`).
- Game state is currently kept in-memory in the Node process; data is stored as JSON files in `DATA_DIR`.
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
| k3d | **Not installed** (must be installed before Phase 1) |

### Machine-specific constraints
- 16 GB RAM is enough for k3d + app + tts + lightweight observability, but resource limits must be set and heavy stacks should not run at the same time.
- Docker Desktop daemon must be running; otherwise `docker`/`k3d` will not work.
- Cluster/container management UI: use **Docker Desktop** for containers/runtime; use **Headlamp** for Kubernetes UI (optional but installed). Kubernetes app deployment is managed via `kubectl`/`helm`.
- Install `k3d` before creating the cluster.
- Local `voice-data` already exists, so mount it directly (do not copy into images).

## 3. Current -> Target Mapping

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
      PROM -. "scrape /metrics (Phase 4)" .-> TTS
      LOKI -. collect logs .-> APP
      LOKI -. collect logs .-> TTS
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

    linkStyle default stroke:#37474F,stroke-width:2.5px;
    linkStyle 0 stroke:#1E88E5,stroke-width:2.5px;
    linkStyle 6,7 stroke:#00ACC1,stroke-width:2.5px;
    linkStyle 8,9,10,11,12,13 stroke:#C2185B,stroke-width:2.5px;
```

**Color legend:** blue = users, orange = Services, green = app, purple = TTS, yellow = storage PVCs, teal = local mounted folder, pink dashed = observability components (Phase 4). Frame colors: gray-blue = local machine, light green = k3d cluster, pink = observability group. Link colors: blue = user access, teal = local voice-data mount, pink = observability, dark gray = in-cluster/service flow.

### Access URLs/Hosts (local k3d)

| Component | URL/Host | Port | Access method | Notes |
|---|---|---:|---|---|
| App (web game + admin + TV) | `http://localhost:3000` | 3000 | `kubectl -n loto port-forward svc/app 3000:3000` | Main URL for usage/testing |
| App health | `http://localhost:3000/health` | 3000 | Via app port-forward | Readiness/liveness check |
| TTS health (internal) | `http://tts:5001/health` | 5001 | In-cluster (or debug port-forward: `kubectl -n loto port-forward svc/tts 5001:5001`) | Called by app via `TTS_SERVICE_URL=http://tts:5001`; no public exposure needed |
| Grafana (Phase 4) | `http://localhost:3001` | 3001 | `kubectl -n monitoring port-forward svc/grafana 3001:80` | Only when observability is installed |
| Prometheus (Phase 4) | `http://localhost:9090` | 9090 | `kubectl -n monitoring port-forward svc/prometheus-server 9090:80` | Only when observability is installed |
| Loki (Phase 4) | `http://localhost:3100` | 3100 | `kubectl -n monitoring port-forward svc/loki 3100:3100` | Only when observability/log debugging is installed |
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
