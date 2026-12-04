#!/usr/bin/env python3
"""Local VieNeu-TTS HTTP service for dynamic voice synthesis."""
import os
import tempfile

from fastapi import FastAPI, Response
from vieneu import Vieneu

app = FastAPI()
vieneu = Vieneu()
# Reuse the voice enrolled from the user's recording.
VOICE_NAME = "GiongCuaToi"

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
