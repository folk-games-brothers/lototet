> **Overview:** [Project README](../README.md)<br>
> **Pages:** [Docs index](README.md) · [Architecture](architecture/overview.md) · [Checklist](operations/implementation-checklist.md) · [Local cluster](operations/local-cluster.md) · [Testing](development/testing.md) · [Contributing](development/contributing.md) · [Song selection](audio/README.md) · [Voice pipeline](audio/voice-pipeline.md) · [Roadmap](product/roadmap.md)

# Lô Tô Tết Documentation

Documentation index and recommended starting point. Use the root
[`README.md`](../README.md) for project introduction and
the [local cluster runbook](operations/local-cluster.md) for day-to-day cluster operations.

## Architecture and operations

| Guide | What it covers |
|---|---|
| [Architecture overview](architecture/overview.md) | Original deployment, isolated split verification, service boundaries, NodePort/ClusterIP, observability and rollback |
| [Implementation checklist](operations/implementation-checklist.md) | Phase-by-phase verified status and remaining acceptance work |
| [Local cluster runbook](operations/local-cluster.md) | Start/stop k3d, safe context selection, access checks and implemented service toggles |

## Development and product

| Guide | What it covers |
|---|---|
| [Hướng dẫn nhanh (Tiếng Việt)](development/huong-dan-nhanh.txt) | Setup, server startup and local test commands |
| [Testing](development/testing.md) | Unit, integration, E2E, load smoke and local test commands |
| [Contributing](development/contributing.md) | Branch, commit, pull-request, test and rollback expectations |
| [Roadmap](product/roadmap.md) | Product features and planned work |

## Audio

| Guide | What it covers |
|---|---|
| [Song selection](audio/README.md) | Find and verify lyric cues by rhyme, number, animal association, Sino-Vietnamese reading, aliases or regional pronunciation |
| [Voice pipeline](audio/voice-pipeline.md) | Existing audio workflow, tools, parameters and known pitfalls |
| `voice-data/` | Local, Git-ignored audio files; do not commit them |

## Suggested reading order

1. [Project README](../README.md)
2. [Local cluster runbook](operations/local-cluster.md) if starting the lab
3. [Architecture overview](architecture/overview.md)
4. [Implementation checklist](operations/implementation-checklist.md)
5. The relevant [testing](development/testing.md), [contributing](development/contributing.md) or [voice](audio/voice-pipeline.md) guide
