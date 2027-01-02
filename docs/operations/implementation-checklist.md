> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Architecture](../architecture/overview.md) · [Checklist](implementation-checklist.md) · [Local cluster](local-cluster.md) · [Testing](../development/testing.md) · [Contributing](../development/contributing.md) · [Voice pipeline](../audio/voice-pipeline.md) · [Roadmap](../product/roadmap.md)

# Loto Tết - Implementation Checklist

Short tracking board for the optimization plan. Source:
[`docs/architecture/overview.md`](../architecture/overview.md).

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
| P0-2 | Finalize optimization design doc (EN) + flowchart + access URLs | DONE | `docs/architecture/overview.md` |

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

- Phase 5 is deployed to `k3d-loto-verify` only. The original `k3d-loto`
  topology and PVCs remain untouched. See the [local cluster runbook](local-cluster.md)
  before any cluster operation.
- Baseline before the split: 45/45 unit tests, 150/150 tickets in the 50-player
  isolated smoke, and 1/1 Playwright E2E.
- After the split: 54/54 unit/integration tests, isolated-cluster E2E 1/1,
  authorized DB API 200 / unauthorized 401 / unknown operation 404, cold/warm
  TTS WAV 200 with MISS/HIT cache, and local voice ranges for 76 audio assets.
- The Test Console completed a separate 20-player real-TV round: 60 tickets,
  prize 300000, payout 300000, 38 distinct draws, original 10 s roll/9 s
  post-landing interval. A split-cluster TV audio draw separately confirmed
  six successful media starts, two voice-asset responses and zero page errors.
- The split app's remote-DB round completed at original game speed: 20 unique
  players, 60 locked tickets, 26 TV-observed draws, one winner, 60000 prize
  and payout; game state, finance and history reconciled from the DB API.
- The Grafana DB probe initially exposed a stale exporter series during a
  rolling update. The probe now checks DB readiness through Prometheus (allowed
  by NetworkPolicy), the alert aggregates replicas, Prometheus was restarted
  in the disposable cluster to load the rule, and all health/alert checks now
  report healthy with no pending or firing alerts.

## Phase 5 - Service split and Grafana per-service observability

Phase 5 changes and acceptance tests were run only on disposable
`k3d-loto-verify`. No Phase 5 release was applied to `k3d-loto`.

| ID | Task | Status | Note |
|---|---|---|---|
| P5-1 | Define and implement frontend, backend, DB, and TTS service boundaries | DONE | Four app services deployed; DB authorization, persistence and 20-player remote-DB settlement/ledger reconciliation passed |
| P5-2 | Move Test Console into a separate, isolated pod | DONE | 20-player run: 60 tickets, 300000 prize/payout, 38 draws; `off` removed pod/endpoints, no PVC, `on` restored Ready |
| P5-3 | Add stable service/workload labels and Grafana service/pod variables | DONE | Three live provisioned dashboards loaded; service/pod selectors use stable labels |
| P5-4 | Implement Tier 1 health panels | DONE | DB readiness uses its authorized Prometheus scrape; five workloads, backend dependency and operator probes are healthy |
| P5-5 | Implement Tier 2 traffic panels | DONE | HTTP rates/errors/latency and Socket.IO metrics queried from live Prometheus |
| P5-6 | Implement Tier 3 resource panels | DONE | CPU/memory/requests/limits/OOM queries; five service identities and container memory series observed |
| P5-7 | Implement Tier 4 per-service log panels | DONE | Alloy tails app/probe pods; Loki heartbeat and app log range queries returned streams |
| P5-8 | Add operator-path synthetic checks for Admin, Player, TV and Socket.IO | DONE | Admin/Player/TV, assets, Engine.IO, DB scrape and backend readiness are all `1` |
| P5-9 | Add a separate observability-stack health view and alerts | DONE | Prometheus/Loki datasource health and heartbeat healthy; rules loaded; no pending/firing alerts after resolving stale rolling-update series |
| P5-10 | Validate dashboards with a paced 20-player real-time run | DONE | Split-app round: 20 players, 60 locked tickets, 26 TV-observed draws, winner settled, prize/payout 60000, durable finance/history reconciled; separate Console round ran with BotSing disabled, and real TV voice playback was checked separately |
| P5-11 | Add and document safe per-service enable/disable controls | DONE | Headlamp and Test Console both verified `on → off → on`; release and endpoint counts converged |

## Follow-up - Grafana dashboard redesign

The Phase 5 rows above record the original verification. This redesign was
deployed and verified only on `k3d-loto-verify`. See the
[dashboard layout](../architecture/overview.md#grafana-dashboard-organization).

| ID | Task | Status | Acceptance |
|---|---|---|---|
| GRAF-1 | Consolidate Application into one page | DONE | Three health timelines verified in Chromium. PromQL checked against live data and `promtool` fixtures for `OK`, `Down`, `Unknown` and `Off` without stopping test services. |
| GRAF-2 | Provision a separate Logs dashboard | DONE | Chromium loaded chained Loki variables and returned log data. Loki verified `All` includes unclassified entries, group filters isolate streams, and named level queries only return that category. |
| GRAF-3 | Verify the redesigned dashboards in `k3d-loto-verify` | DONE | All charts rendered; browser preserved the time range from Application to Logs; Prometheus/Loki healthy and no pending/firing alerts at verification. Gateway/Engine.IO checks and the read-only ledger reconciliation passed; local `npm test` 54/54 and Playwright E2E 1/1. No app or DB rollout. |
