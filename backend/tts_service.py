#!/usr/bin/env python3
"""Local VieNeu-TTS HTTP service for dynamic voice synthesis."""
import hashlib
import os
import tempfile
import time
from collections import Counter
from pathlib import Path

from fastapi import FastAPI, Response
from vieneu import Vieneu

app = FastAPI()
requests = Counter()
cache_events = Counter()
duration_ms = 0.0


@app.middleware("http")
async def instrument(request, call_next):
    global duration_ms
    if request.url.path != "/tts":
        return await call_next(request)
    start = time.monotonic()
    status = 500
    try:
        response = await call_next(request)
        status = response.status_code
        cache = response.headers.get("x-tts-cache")
        if cache in ("HIT", "MISS"):
            cache_events[cache] += 1
        return response
    finally:
        requests[status] += 1
        duration_ms += (time.monotonic() - start) * 1000
        print(f"tts status={status}")


@app.get("/metrics")
async def metrics():
    lines = [
        f'loto_http_requests_total{{method="GET",path="/tts",status="{code}"}} {count}'
        for code, count in requests.items()
    ]
    lines.extend([
        f"loto_http_request_duration_ms_sum {duration_ms}",
        f"loto_http_request_duration_ms_count {sum(requests.values())}",
        f'loto_tts_cache_hits_total {cache_events["HIT"]}',
        f'loto_tts_cache_misses_total {cache_events["MISS"]}',
    ])
    return Response(content="\n".join(lines) + "\n", media_type="text/plain")


vieneu = Vieneu()

# Enroll the user's local reference once at startup; keep the recording mounted
# read-only and avoid writing it or derived voice data into the image.
VOICE_NAME = os.environ.get("VIENEU_VOICE_NAME", "GiongCuaToi")
VOICE_REF_AUDIO = Path(os.environ.get("VIENEU_VOICE_REF_AUDIO", "/voice-data/my_voice.wav"))
if not VOICE_REF_AUDIO.is_file():
    raise RuntimeError(f"VieNeu reference audio not found: {VOICE_REF_AUDIO}")
vieneu.add_voice(VOICE_NAME, str(VOICE_REF_AUDIO), denoise=True)

CACHE_DIR = Path(os.environ.get("TTS_CACHE_DIR", "/app/cache/tts"))
CACHE_MAX_BYTES = int(os.environ.get("TTS_CACHE_MAX_BYTES", str(512 * 1024 * 1024)))  # 512MB default
CACHE_TTL_SECONDS = int(os.environ.get("TTS_CACHE_TTL_SECONDS", str(7 * 24 * 3600)))  # 7 days
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _voice_ref_fingerprint() -> str:
    st = VOICE_REF_AUDIO.stat()
    # include content hash prefix for correctness when file changes but name stays same
    h = hashlib.sha256()
    h.update(str(VOICE_REF_AUDIO).encode())
    h.update(str(st.st_size).encode())
    h.update(str(st.st_mtime_ns).encode())
    # small content sample/hash for stronger key without reading huge files every time
    with VOICE_REF_AUDIO.open('rb') as f:
        h.update(f.read(1024 * 1024))
    return h.hexdigest()


def _cache_key(text: str) -> str:
    raw = "|".join([
        "v1",
        text.strip(),
        VOICE_NAME,
        str(VOICE_REF_AUDIO),
        _voice_ref_fingerprint(),
        "denoise=1",
    ])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _cache_path(key: str) -> Path:
    return CACHE_DIR / f"{key}.wav"


def _cleanup_cache() -> None:
    try:
        files = [p for p in CACHE_DIR.glob("*.wav") if p.is_file()]
    except OSError:
        return
    now = time.time()
    total = 0
    kept = []
    for p in files:
        try:
            st = p.stat()
        except OSError:
            continue
        age = now - st.st_mtime
        if CACHE_TTL_SECONDS > 0 and age > CACHE_TTL_SECONDS:
            try:
                p.unlink()
            except OSError:
                pass
            continue
        kept.append((st.st_mtime, st.st_size, p))
        total += st.st_size
    if CACHE_MAX_BYTES <= 0 or total <= CACHE_MAX_BYTES:
        return
    # evict oldest first
    kept.sort(key=lambda x: x[0])
    for _, size, p in kept:
        if total <= CACHE_MAX_BYTES:
            break
        try:
            p.unlink()
            total -= size
        except OSError:
            pass


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/tts")
def tts(text: str):
    if not text or not text.strip():
        return Response(status_code=400, content="missing text")
    text = text.strip()

    key = _cache_key(text)
    cp = _cache_path(key)
    if cp.is_file():
        try:
            data = cp.read_bytes()
            if data:
                return Response(content=data, media_type="audio/wav", headers={"X-TTS-Cache": "HIT"})
        except OSError:
            pass

    audio = vieneu.infer(text, voice=VOICE_NAME)
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        vieneu.save(audio, path)
        with open(path, "rb") as f:
            data = f.read()
        try:
            cp.write_bytes(data)
            _cleanup_cache()
        except OSError:
            pass
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    return Response(content=data, media_type="audio/wav", headers={"X-TTS-Cache": "MISS"})
