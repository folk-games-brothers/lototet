# Lô Tô Tết

Refactored structure:

```text
lototet/
├── backend/   # Node.js + Express + Socket.IO
└── frontend/  # static HTML/CSS/JS
```

## Run (local)

Requirements:
- Node.js + npm
- Python venv for VieNeu TTS (default: `~/.venvs/lototet-vieneu-mps/bin/python`)
- Voice reference file: `voice-data/loto-voice1.mp3`

Start both services in the correct order (TTS first, then backend):

```bash
./backend/scripts/start-local.sh
```

The script will:
- start VieNeu TTS on `127.0.0.1:23333`
- wait for `GET /health` to be ready
- start backend on `http://localhost:3000` with `TTS_SERVICE_URL=http://127.0.0.1:23333`

Open:
- Host: http://localhost:3000/
- TV: http://localhost:3000/tv.html
- Player: http://localhost:3000/play.html

Stop with `Ctrl+C` (the script stops both TTS and backend).

### Manual start (debug)

```bash
# Terminal 1 (TTS)
cd backend
VIENEU_VOICE_REF_AUDIO=../voice-data/loto-voice1.mp3 \
~/.venvs/lototet-vieneu-mps/bin/python -m uvicorn tts_service:app --host 127.0.0.1 --port 23333
```

```bash
# Terminal 2 (backend)
cd backend
PORT=3000 TTS_SERVICE_URL=http://127.0.0.1:23333 node src/server.js
```

## Voice clips

Pipeline for rendered clips: [VOICE_PIPELINE.md](VOICE_PIPELINE.md).
