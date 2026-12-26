#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

PORT="${PORT:-3000}"
TTS_HOST="${TTS_HOST:-127.0.0.1}"
TTS_PORT="${TTS_PORT:-23333}"
TTS_SERVICE_URL="${TTS_SERVICE_URL:-http://${TTS_HOST}:${TTS_PORT}}"
VIENEU_VOICE_REF_AUDIO="${VIENEU_VOICE_REF_AUDIO:-$ROOT_DIR/voice-data/loto-voice1.mp3}"
PYTHON_BIN="${PYTHON_BIN:-$HOME/.venvs/lototet-vieneu-mps/bin/python}"

if [[ ! -x "$PYTHON_BIN" ]]; then
  echo "[start-local] Python venv not found: $PYTHON_BIN" >&2
  echo "[start-local] Set PYTHON_BIN to your python path." >&2
  exit 1
fi

if [[ ! -f "$VIENEU_VOICE_REF_AUDIO" ]]; then
  echo "[start-local] Voice ref not found: $VIENEU_VOICE_REF_AUDIO" >&2
  exit 1
fi

cleanup() {
  if [[ -n "${TTS_PID:-}" ]] && kill -0 "$TTS_PID" 2>/dev/null; then
    echo "[start-local] Stopping TTS service (pid $TTS_PID)..."
    kill "$TTS_PID" 2>/dev/null || true
    wait "$TTS_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

echo "[start-local] Starting TTS on ${TTS_HOST}:${TTS_PORT}..."
(
  cd "$BACKEND_DIR"
  VIENEU_VOICE_REF_AUDIO="$VIENEU_VOICE_REF_AUDIO" \
    "$PYTHON_BIN" -m uvicorn tts_service:app --host "$TTS_HOST" --port "$TTS_PORT"
) &
TTS_PID=$!

echo "[start-local] Waiting for TTS health..."
for i in {1..60}; do
  if curl -fsS "http://${TTS_HOST}:${TTS_PORT}/health" >/dev/null 2>&1; then
    echo "[start-local] TTS is ready."
    break
  fi
  if ! kill -0 "$TTS_PID" 2>/dev/null; then
    echo "[start-local] TTS process exited before becoming ready." >&2
    exit 1
  fi
  sleep 1
  if [[ "$i" -eq 60 ]]; then
    echo "[start-local] TTS health check timed out after 60s." >&2
    exit 1
  fi
done

echo "[start-local] Starting backend on port ${PORT} (TTS_SERVICE_URL=${TTS_SERVICE_URL})..."
cd "$BACKEND_DIR"
PORT="$PORT" TTS_SERVICE_URL="$TTS_SERVICE_URL" node --experimental-sqlite src/server.js
