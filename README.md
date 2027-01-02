# Lô Tô Tết

Refactored structure:

```text
lototet/
├── backend/   # Node.js + Express + Socket.IO
└── frontend/  # static HTML/CSS/JS
```

## Run

```bash
cd backend
npm install
npm start
```

Open:
- Host: http://localhost:3000
- TV: http://localhost:3000/tv.html

## Documentation

This README is the documentation overview. Every documentation page links
back here and includes the same subpage menu at the top.

- [Documentation index](./docs/README.md)
- [Architecture overview](./docs/architecture/overview.md)
- [Implementation checklist](./docs/operations/implementation-checklist.md)
- [Local cluster runbook](./docs/operations/local-cluster.md)
- [Hướng dẫn nhanh (Tiếng Việt)](./docs/development/huong-dan-nhanh.txt)
- [Testing](./docs/development/testing.md)
- [Contributing](./docs/development/contributing.md)
- [Voice pipeline](./docs/audio/voice-pipeline.md)
- [Product roadmap](./docs/product/roadmap.md)

## Run with VieNeu voice (Docker Compose)

Requirements: Docker with the Compose plugin. Start both services with:

```bash
cp .env.example .env
# Set LOTO_PUBLIC_HOST in .env to this computer's Wi-Fi/Ethernet IP.
docker compose up --build
```

Open http://localhost:3000. VieNeu is available only to the local machine on
port `5001` by default (override with `TTS_PORT`); change the app's host port
with `APP_PORT`. The first start downloads the VieNeu model and can take a while.
Model cache and game data are kept in Docker volumes.
The app port is published on all host interfaces. For QR codes and links shared
with phones/TVs, `LOTO_PUBLIC_HOST` must be the computer's LAN IP (not a Docker
`172.x` bridge address); devices must be on the same Wi-Fi/LAN.

The TTS container uses the local-only `voice-data/my_voice.wav` reference and
enrolls it once at startup as `GiongCuaToi`. `voice-data/` is Git-ignored and
mounted read-only. Put a 3–8 second voice reference there; this machine's M4A
was converted to an 8-second, mono, 48 kHz WAV. VieNeu/model warm-up may take a
few minutes on first start.
Stop both services with Ctrl+C; use `docker compose down` to stop them later.
Persistent volumes remain.
