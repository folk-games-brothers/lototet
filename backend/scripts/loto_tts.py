#!/usr/bin/env python3
"""Tạo giọng đọc lô tô bằng VieNeu v3 Turbo / v3 Nano.

Clone trực tiếp từ `ref_audio`: v3 Turbo/Nano mã hoá giọng (speaker embedding +
reference codes) ngay từ đoạn thu mẫu, nên KHÔNG có `ref_text` và KHÔNG có
prompt mô tả cảm xúc / `style` / `emotion`. Phong cách đọc nằm trong chính
đoạn thu.

Cần clone bằng đúng cặp `ref_audio` + `ref_text` (backend legacy) thì dùng
`loto_tts_legacy.py`.

Ví dụ:
    python3 backend/scripts/loto_tts.py \
      --ref-audio voice-data/loto-voice1.mp3 \
      --gen-text "Em ơi có bao nhiêu? Sáu mươi năm cuộc đời..." \
      --out voice-data/loto-26.mp3

Trong container (voice-data được mount read-only ở /voice-data):
    docker compose run --rm --no-deps \
      -v "$PWD/backend/scripts:/scripts:ro" \
      -v "$PWD/voice-data:/out" \
      vieneu python /scripts/loto_tts.py --ref-audio /voice-data/loto-voice1.mp3 --out /out/loto-26.wav
"""

import argparse
import sys

from vieneu_common import VOICE_DIR, add_output_args, ensure_wav, log, save_audio

MODES = ("v3turbo", "v3nano")
DEFAULT_GEN_TEXT = "Con mấy gì ra, con mấy gì ra, con mấy gì đuây"


def build_tts(mode):
    from vieneu import Vieneu  # import muộn để --help vẫn chạy khi thiếu package

    log(f"[model] VieNeu mode={mode}")
    return Vieneu(mode=mode)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Render giọng đọc lô tô bằng VieNeu v3 Turbo/Nano (clone từ ref_audio).",
    )
    parser.add_argument(
        "--ref-audio",
        default=str(VOICE_DIR / "loto-coraconmay.m4a"),
        help="File thu mẫu giọng (m4a/wav/mp3...). Mặc định: voice-data/loto-coraconmay.m4a",
    )
    parser.add_argument(
        "--gen-text",
        default=DEFAULT_GEN_TEXT,
        help="Câu cần tổng hợp.",
    )
    parser.add_argument(
        "--mode",
        default="v3turbo",
        choices=MODES,
        help="Backend VieNeu. Mặc định: v3turbo (48 kHz).",
    )
    parser.add_argument(
        "--no-denoise",
        action="store_true",
        help="Tắt khử nhiễu mẫu thu (mặc định bật).",
    )
    parser.add_argument(
        "--no-watermark",
        action="store_true",
        help="Tắt watermark của VieNeu (mặc định bật, giống service trong repo).",
    )
    add_output_args(parser)
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    ref_wav = ensure_wav(args.ref_audio)
    tts = build_tts(args.mode)

    try:
        log(f"[gen] {len(args.gen_text)} ký tự")
        audio = tts.infer(
            args.gen_text,
            ref_audio=str(ref_wav),
            denoise=not args.no_denoise,
            apply_watermark=not args.no_watermark,
        )
        if audio is None or len(audio) == 0:
            raise RuntimeError("Model trả về audio rỗng.")

        out = save_audio(tts, audio, args.out, args.mp3_bitrate, args.mp3_sr)
        duration = len(audio) / float(getattr(tts, "sample_rate", 48000))
        size_kb = out.stat().st_size / 1024
        print(f"OK  {out}")
        print(f"    {duration:.2f}s @ {getattr(tts, 'sample_rate', '?')} Hz · {size_kb:.0f} KB")
        return 0
    finally:
        close = getattr(tts, "close", None)
        if callable(close):
            close()


if __name__ == "__main__":
    sys.exit(main())
