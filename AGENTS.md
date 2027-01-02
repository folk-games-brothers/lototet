# Repository guidance for AI agents

- Start with [`docs/README.md`](docs/README.md) to find canonical project docs.
- For local k3d lifecycle, follow [`docs/operations/local-cluster.md`](docs/operations/local-cluster.md).
- Before any audio/vocal task, read
  [`docs/audio/voice-pipeline.md`](docs/audio/voice-pipeline.md). Do not commit
  local `voice-data/` assets.
- Treat architecture proposals as proposals; check the implementation checklist
  and current Helm/code before claiming a service is deployed.
- Never target a live/shared game with load tests. Use the documented isolated
  test setup.
- For audio, only process user-provided material or material the user is
  authorized to use; do not fetch protected music from external sources.
