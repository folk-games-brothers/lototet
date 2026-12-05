#!/usr/bin/env python3
"""Local VieNeu-TTS HTTP service for dynamic voice synthesis."""
import os
import tempfile
from pathlib import Path

from fastapi import FastAPI, Response
from vieneu import Vieneu

app = FastAPI()
vieneu = Vieneu()
# Enroll the user's local reference once at startup; keep the recording mounted
# read-only and avoid writing it or derived voice data into the image.
VOICE_NAME = os.environ.get("VIENEU_VOICE_NAME", "GiongCuaToi")
VOICE_REF_AUDIO = Path(os.environ.get("VIENEU_VOICE_REF_AUDIO", "/voice-data/my_voice.wav"))
if not VOICE_REF_AUDIO.is_file():
    raise RuntimeError(f"VieNeu reference audio not found: {VOICE_REF_AUDIO}")
vieneu.add_voice(VOICE_NAME, str(VOICE_REF_AUDIO), denoise=True)

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/tts")
def tts(text: str):
    if not text or not text.strip():
        return Response(status_code=400, content="missing text")
    audio = vieneu.infer(text.strip(), voice=VOICE_NAME)
    fd, path = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        vieneu.save(audio, path)
        with open(path, "rb") as f:
            data = f.read()
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
    return Response(content=data, media_type="audio/wav")
