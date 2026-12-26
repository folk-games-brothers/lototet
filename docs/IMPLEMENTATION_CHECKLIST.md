# Loto Tết - Implementation Checklist

Short tracking board for the optimization plan. Source: `docs/OPTIMIZATION_README.md`.

## Status Legend

| Status | Meaning |
|---|---|
| `DONE` | Completed |
| `DOING` | In progress |
| `TODO` | Not started |
| `BLOCKED` | Waiting on manual action/decision |

## Phase 0 - Plan

| ID | Task | Status | Note |
|---|---|---|---|
| P0-1 | Review current architecture and machine constraints | DONE | M4/16GB, Docker/Helm/kubectl installed |
| P0-2 | Finalize optimization design doc (EN) + flowchart + access URLs | DONE | `docs/OPTIMIZATION_README.md` |

## Phase 1 - Helm + k3d

| ID | Task | Status | Note |
|---|---|---|---|
| P1-1 | Install k3d on machine | DONE | `k3d v5.9.0` installed via brew |
| P1-2 | Start Docker Desktop daemon | DONE | Docker daemon running |
| P1-3 | Create Helm chart `helm/loto` (app+tts+PVC+config/secret) | DONE | `helm lint` + `helm template` passed; added app `/health` |
| P1-4 | Build images + import into k3d | DONE | Built `lototet-app:local`, `lototet-tts:local`; imported to k3d |
| P1-5 | Deploy with Helm to k3d (`loto` namespace) | DONE | `helm upgrade --install` revision 1 deployed |
| P1-6 | Smoke test (app opens, `/health`, basic game flow) | DONE | App `/health`=200, TTS `/health`=`{"status":"ok"}` |

## Phase 2 - Voice-data mount

| ID | Task | Status | Note |
|---|---|---|---|
| P2-1 | Mount local `voice-data` into k3d/pods (`app`,`tts`) | DONE | k3d volume mounted; visible in app+tts pods (58 entries) |
| P2-2 | Verify voice-data reflect + TTS ref audio | DONE | Local add/delete reflected immediately in app+tts pods |

## Phase 3 - SQLite

| ID | Task | Status | Note |
|---|---|---|---|
| P3-1 | Design SQLite schema + JSON->SQLite migration script | DONE | `backend/src/db/schema.sql` + `backend/scripts/migrate-json-to-sqlite.mjs` (idempotent, verified) |
| P3-2 | Switch persistent data read/write to SQLite | DONE | `server.js` uses `SqliteStore`; JSON auto-import on empty DB; verified in k3d |
| P3-3 | Backup/restore test + migration cutover procedure | DONE | Verified VACUUM INTO backup+count check in k3d pod; procedure documented in plan |

## Phase 4 - Cache & Observability

| ID | Task | Status | Note |
|---|---|---|---|
| P4-1 | Add TTS file cache on PVC + cleanup policy | DONE | `tts_service.py` file cache (hash key+mtime/size), TTL/size cleanup; chart env added |
| P4-2 | Add backend `/metrics` | DONE | `/metrics` Prometheus text endpoint; verified locally + in k3d |
| P4-3 | Install Prometheus + Grafana + Loki (Helm) | DONE | Installed in `monitoring`; Prometheus target UP; Grafana/Loki running; dashboard provisioned |
| P4-4 | Basic alerts (app down, TTS down, error rate) | DONE | Prometheus rules loaded: LotoAppDown/LotoTTSDown/LotoAppHigh5xxRate |

## Current Focus

- Next: monitor cluster resources on 16GB machine; optional dashboard tuning.
