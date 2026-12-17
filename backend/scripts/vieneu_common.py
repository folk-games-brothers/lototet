#!/usr/bin/env python3
"""Tiện ích dùng chung cho các script render giọng bằng VieNeu.

Chỉ xử lý file I/O (ref_audio -> WAV, audio -> WAV/MP3), không chứa logic model.
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

# repo: <root>/backend/scripts/vieneu_common.py -> <root>
# container: /scripts/vieneu_common.py -> / (voice-data được mount ở /voice-data)
ROOT = Path(__file__).resolve().parent.parent.parent
VOICE_DIR = Path(os.environ.get("LOTO_VOICE_DIR") or (ROOT / "voice-data"))

# Các đuôi mà soundfile/libsndfile đọc trực tiếp được.
DECODABLE = {".wav", ".flac", ".ogg", ".aiff", ".aif", ".au"}


def log(message):
    print(message, file=sys.stderr)


def ensure_wav(path):
    """Trả về đường dẫn WAV đọc được bởi soundfile.

    `.m4a` (AAC) không được libsndfile hỗ trợ nên phải transcode bằng ffmpeg.
    Nếu môi trường không có ffmpeg, dùng file `.wav` cùng tên nếu đã có sẵn.
    """
    src = Path(path).expanduser()
    if not src.is_file():
        raise FileNotFoundError(f"Không thấy file ref_audio: {src}")

    if src.suffix.lower() in DECODABLE:
        return src

    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg:
        out = Path(tempfile.mkdtemp(prefix="vieneu-ref-")) / (src.stem + ".wav")
        log(f"[ref] transcode {src.name} -> WAV 48 kHz mono bằng ffmpeg")
        subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-i", str(src),
             "-vn", "-ac", "1", "-ar", "48000", str(out)],
            check=True,
        )
        return out

    sibling = src.with_suffix(".wav")
    if sibling.is_file():
        log(f"[ref] không có ffmpeg trong môi trường này, dùng WAV có sẵn: {sibling}")
        return sibling

    raise RuntimeError(
        f"Không đọc được {src.name} (định dạng {src.suffix}). "
        "Cần ffmpeg để chuyển sang WAV, hoặc tạo trước file "
        f"{sibling.name} rồi chạy lại."
    )


def save_audio(tts, audio, out_path, mp3_bitrate="160k", mp3_sr=44100):
    """Ghi audio ra `.wav` hoặc `.mp3` (MP3 cần ffmpeg)."""
    out = Path(out_path).expanduser()
    out.parent.mkdir(parents=True, exist_ok=True)

    if out.suffix.lower() != ".mp3":
        tts.save(audio, str(out))
        return out

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        # Container vieneu không cài ffmpeg: ghi WAV cùng tên thay vì làm hỏng cả lượt render.
        fallback = out.with_suffix(".wav")
        log(f"[out] không có ffmpeg, ghi WAV thay vì MP3: {fallback}")
        tts.save(audio, str(fallback))
        return fallback

    fd_tmp = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    tmp_wav = Path(fd_tmp.name)
    fd_tmp.close()
    try:
        tts.save(audio, str(tmp_wav))
        subprocess.run(
            [ffmpeg, "-y", "-loglevel", "error", "-i", str(tmp_wav),
             "-codec:a", "libmp3lame", "-b:a", mp3_bitrate,
             "-ac", "1", "-ar", str(mp3_sr), str(out)],
            check=True,
        )
    finally:
        tmp_wav.unlink(missing_ok=True)
    return out


def add_output_args(parser):
    """Thêm các tham số đầu ra dùng chung."""
    parser.add_argument(
        "--out",
        default=str(VOICE_DIR / "loto-conmay.wav"),
        help="File đầu ra (.wav hoặc .mp3). Mặc định: voice-data/loto-conmay.wav",
    )
    parser.add_argument("--mp3-bitrate", default="160k", help="Bitrate MP3. Mặc định 160k.")
    parser.add_argument("--mp3-sr", type=int, default=44100, help="Sample rate MP3. Mặc định 44100.")
