# Loto Tết - Documentation

Single entry point for project docs. Open this page first, then follow the relevant link.

## Start Here

| Doc | Purpose |
|---|---|
| [Project README](../README.md) | Quick run (local/Compose) and project structure |
| [Optimization Plan](./OPTIMIZATION_README.md) | Finalized infra/design plan (k3d + Helm + SQLite + observability), machine-specific config, flowchart, URLs |
| [Implementation Checklist](./IMPLEMENTATION_CHECKLIST.md) | Phase-by-phase status board (`DONE/DOING/TODO/BLOCKED`) |

## Development & Testing

| Doc | Purpose |
|---|---|
| [Testing Guide](../TESTING.md) | How to run tests and test workflow |
| [Contributing](../CONTRIBUTING.md) | Contribution workflow/rules |
| [Roadmap](../ROADMAP.md) | Planned work and direction |

## Voice / Audio

| Doc | Purpose |
|---|---|
| [Voice Pipeline](../VOICE_PIPELINE.md) | Voice clip generation/processing pipeline |
| `voice-data/` (local, gitignored) | Local audio assets; do not commit |

## Ops / Runtime (current)

| Doc | Purpose |
|---|---|
| [Optimization Plan - Access URLs](./OPTIMIZATION_README.md#access-urlshosts-local-k3d) | App/Grafana/Prometheus/Loki/Headlamp URLs |
| [Optimization Plan - Rollout/Rollback](./OPTIMIZATION_README.md#14-rollout--rollback-checklist) | Preflight/deploy/verify/rollback checklist |
| [Optimization Plan - Backup/Restore](./OPTIMIZATION_README.md#cutover-procedure-json---sqlite-k3dpvc) | JSON->SQLite cutover + SQLite backup/restore |

## Suggested Reading Order

1. [Project README](../README.md)
2. [Optimization Plan](./OPTIMIZATION_README.md)
3. [Implementation Checklist](./IMPLEMENTATION_CHECKLIST.md)
4. [Testing Guide](../TESTING.md) (before code changes)
