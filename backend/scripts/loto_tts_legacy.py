#!/usr/bin/env python3
"""Tạo giọng đọc lô tô bằng VieNeu backend legacy / remote.

Backend legacy (`standard`, `fast`, `turbo`) và `remote` nhận đúng cặp
`ref_audio` + `ref_text` để clone giọng trực tiếp; `ref_text` là nội dung
đọc trong file mẫu. Không truyền prompt mô tả cảm xúc / `style` / `emotion`.

Cài đặt backend legacy:
    pip install "vieneu[legacy]"      # kèm llama-cpp-python / lmdeploy tuỳ mode

Ví dụ:
    python3 backend/scripts/loto_tts_legacy.py \
      --ref-audio voice-data/loto-voice1.mp3 \
      --ref-text "Đã đến lúc nói lên câu giá từ. Đường tình yêu hai lối đi..." \
      --gen-text "Em ơi có bao nhiêu? Sáu mươi năm cuộc đời..." \
      --mode standard \
      --out voice-data/loto-26.mp3

Ví dụ gọi server remote:
    python3 backend/scripts/loto_tts_legacy.py \
      --mode remote --api-base http://127.0.0.1:23333/v1 \
      --ref-audio voice-data/loto-voice1.mp3 \
      --ref-text "..." --gen-text "..." --out voice-data/loto-26.mp3
"""

import argparse
import sys

from vieneu_common import VOICE_DIR, add_output_args, ensure_wav, log, save_audio

MODES = ("standard", "fast", "turbo", "remote")
DEFAULT_GEN_TEXT = "Con mấy gì ra, con mấy gì ra, con mấy gì đuây"


def build_tts(args):
    from vieneu import Vieneu  # import muộn để --help vẫn chạy khi thiếu package

    try:
        if args.mode == "remote":
            if not args.api_base:
                raise SystemExit("--mode remote cần --api-base (ví dụ http://host:23333/v1)")
            log(f"[model] VieNeu remote: {args.api_base}")
            return Vieneu(mode="remote", api_base=args.api_base)

        log(f"[model] VieNeu mode={args.mode}")
        return Vieneu(mode=args.mode)
    except ImportError as exc:
        raise SystemExit(
            f"Thiếu dependency cho mode '{args.mode}': {exc}\n"
            "Backend legacy cần: pip install 'vieneu[legacy]' "
            "(kèm llama-cpp-python / lmdeploy tuỳ mode)."
        )


def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="Render giọng đọc lô tô bằng VieNeu legacy/remote (clone bằng ref_audio + ref_text).",
    )
    parser.add_argument(
        "--ref-audio",
        default=str(VOICE_DIR / "loto-coraconmay.m4a"),
        help="File thu mẫu giọng (m4a/wav/mp3...). Mặc định: voice-data/loto-coraconmay.m4a",
    )
    parser.add_argument(
        "--ref-text",
        required=True,
        help="Nội dung đọc trong file thu mẫu (bắt buộc với backend legacy).",
    )
    parser.add_argument(
        "--gen-text",
        default=DEFAULT_GEN_TEXT,
        help="Câu cần tổng hợp.",
    )
    parser.add_argument(
        "--mode",
        default="standard",
        choices=MODES,
        help="Backend VieNeu. Mặc định: standard.",
    )
    parser.add_argument(
        "--api-base",
        default=None,
        help="Địa chỉ server cho --mode remote, ví dụ http://127.0.0.1:23333/v1",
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
    tts = build_tts(args)

    try:
        log(f"[gen] {len(args.gen_text)} ký tự")
        audio = tts.infer(
            args.gen_text,
            ref_audio=str(ref_wav),
            ref_text=args.ref_text,
            apply_watermark=not args.no_watermark,
        )
        if audio is None or len(audio) == 0:
            raise RuntimeError("Model trả về audio rỗng.")

        out = save_audio(tts, audio, args.out, args.mp3_bitrate, args.mp3_sr)
        duration = len(audio) / float(getattr(tts, "sample_rate", 24000))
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
