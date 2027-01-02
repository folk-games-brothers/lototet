> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Architecture](../architecture/overview.md) · [Checklist](../operations/implementation-checklist.md) · [Local cluster](../operations/local-cluster.md) · [Testing](../development/testing.md) · [Contributing](../development/contributing.md) · [Voice pipeline](voice-pipeline.md) · [Roadmap](../product/roadmap.md)

# Voice pipeline — lô tô

Mục tiêu:
- giữ giai điệu bài gốc
- đổi timbre sang `loto-sing-voice`
- output: `voice-data/*.mp3`, mono 44.1 kHz / 160 kbps

Tool:
- `yt-dlp --js-runtimes node`
  - tải audio YouTube
- `demucs -n htdemucs_6s`
  - tách `vocals.wav`
- `ffmpeg`
  - cắt / `atempo` / nối / encode MP3
- `say -v Linh` (macOS)
  - tạo lời tiếng Việt
- Edge TTS
  - dùng được thì dùng, đang bị chặn thì bỏ
- WORLD + DTW(MFCC) + TD-PSOLA
  - bẻ F0 theo melody
- `Seed-VC/inference.py`
  - zero-shot SVC, đổi timbre
- Whisper
  - check lời thôi, dễ hallucinate với hát

Luồng:
1. yt-dlp → `full.wav`
2. demucs → `vocals.wav`
3. cắt khúc
   - mốc lấy từ phụ đề `vi-orig`
4. tạo lời phụ bằng `say`
5. lấy melody
   - F0: WORLD dio + stonemask
   - căn thời gian: DTW trên MFCC
   - bẻ pitch: PSOLA trên WAV 44.1k
6. ghép thành `source.wav`
7. Seed-VC
   - `--source source.wav`
   - `--target loto-sing-voice.mp3`
   - `--f0-condition True`
   - `--diffusion-steps 40`
   - `--fp16 True`
   - `--auto-f0-adjust False`
8. hậu xử lý
   - cắt đoạn dẫn: 0.45s / 0.95s
   - nhấn âm đầu: ×1.5, ramp về 1.0
   - số 80: `say -r 130` + `atempo=0.85`
     - đọc chậm, không hát
   - hát chậm hơn (khi cần): `atempo=0.85`
9. encode
   - `libmp3lame -b:a 160k -ac 1 -ar 44100`

Môi trường:
- `~/.venvs/seed-vc311`
- `~/.cache/lototet/seed-vc`
- `~/.venvs/lototet-vieneu-mps`
- patch Apple Silicon:
  - F0 `.float()` trước khi lên MPS
  - `soundfile.write` thay `torchaudio.save`
- model cache: ~2.4 GB
- venv Seed-VC: ~1.2 GB

Bẫy đã gặp:
- Seed-VC bỏ âm đầu nếu âm đó đứng mép file
  - luôn chừa lead-in rồi cắt sau
- Whisper hallucinate khi nghe hát
  - check bằng RMS / energy
- VieNeu: sinh lời, không dùng cho bước hát
- số đọc bị mất dấu (vd: “bảy” nghe thành “bay”)
  - nguyên nhân: ép contour F0 (pyworld/shape tay) lên TTS ngắn → làm mất dấu hỏi/ngã/huyền
  - cách làm: giữ **ngữ điệu TTS tự nhiên** cho cụm số, không ép F0
  - đọc chậm cho rõ: `say -v Linh -r 130` (hoặc 135)
  - chỉ dùng Seed-VC để đổi timbre (2-pass nếu cần), `--auto-f0-adjust False`
  - ngắt nhịp bằng khoảng lặng giữa 2 lần đọc (vd 0.45–0.5s), không chỉnh pitch bằng tay
  - mẫu ok: `voice-data/loto-27/nguoiyeu-loto27.mp3` (“hai mươi bảy” ×2, rõ dấu)
- file đọc số gốc có khoảng lặng/nhiễu nền đầu file (vd `voice-data/loto-46/46.m4a` ~0.88s ở ~-44 dB trước khi đọc) → khi ghép nối tiếp nghe thành **khoảng lặng giữa bài hát và số**
  - chuẩn bị trước khi vào Seed-VC: đo RMS 10ms tìm onset thật, cắt đầu file (chừa ~0.05s) và cắt đuôi thừa
  - hoặc nếu đã convert xong: tìm onset trong VC wav rồi encode với `-ss` bắt đầu sát onset (chừa ~0.05s), giữ độ dài bằng phần đọc thật
  - kiểm tra mối nối bằng RMS 20ms: nếu vùng dưới ~-45 dB kéo dài quá ~50ms, kiểm tra lặng dư ở hai đầu; giữ đuôi tiếng và phụ âm tự nhiên.
  - lưu ý: phần đuôi vocal bài hát thường fade tự nhiên ~0.3s (Demucs tail) — đó không phải khoảng lặng do pipeline.

## Đánh giọng cuối / đọc số — tránh giọng trầm

- Ưu tiên giọng cao, sáng, dứt khoát cho phần đọc số/callout cuối; không để giọng trầm/ù.
- Nếu bản Seed-VC chuẩn (`--auto-f0-adjust True`, F0 ~205–210 Hz) vẫn nghe trầm — nhất là khi file đọc gốc trầm (vd `28.m4a` F0 ~153 Hz):
  - Thêm `--semi-tone-shift 2` khi chạy Seed-VC (có thể +3–4 nếu vẫn còn trầm); đây là dịch giọng đều, không bẻ contour F0 nên không làm mất dấu.
  - Hậu kỳ (bản nhẹ giọng — ưu tiên hiện tại): `equalizer=f=3500:t=q:w=0.8:g=1.5`, `highshelf=f=7500:g=2`, `equalizer=f=250:t=q:w=0.8:g=-2`, **không đẩy thêm gain** (hoặc tối đa +1 dB trước limiter); bản `g=3 / +4` + gain +2–5 dB trước đây bị chê gắt/to sau đoạn ghép.
  - Mục tiêu: F0 trung vị sau xử lý ~230–250 Hz; phần đọc số **nhẹ hơn phần hát khoảng 1–2 LUFS** (vd `loto-84`: hát -16.7 LUFS, đọc số -18.3 LUFS); true peak ≤ -1.5 dBTP.
  - Khi ghép nối tiếp bài hát + đọc số: **nối trực tiếp bằng `concat`, không chèn thêm 0.25 giây im lặng**. Chỉ bỏ phần lặng thừa, không cắt mất âm cuối bài hoặc âm đầu câu gọi số.
- Kiểm tra nhanh F0: giải mã bằng `ffmpeg -f f32le -ac 1 -ar 44100` rồi chạy `librosa.pyin(..., fmin=60, fmax=700, sr=44100)`, lấy median F0.
- Ví dụ đã áp dụng: `voice-data/loto-28-1/28-loto-clean.mp3` (F0 208 → 237 Hz) và bản ghép `voice-data/loto-28-1/LGo3j1LGdEY-1m30-1m49-vocal-loto-28.mp3`.

File tham chiếu:
- `voice-data/phu-bo-vien-khuc1-sing-4.mp3`
- `voice-data/phu-bo-vien-khuc2-doc.mp3`
  - khúc 2 + "tám mươi nguyên" đọc chậm
- `voice-data/loto-sing-sau-rieng-20.mp3`
  - hát sầu riêng 0-19s
  - + "hai mươi nguyên" ×2, ngắt ~0.5s
- `voice-data/loto-sing-sau-rieng-20-doc.mp3`
  - hát sầu riêng 0-20s
  - + "hai mươi nguyên" đọc thường
  - không Seed-VC / không atempo / không pitch
- `voice-data/loto-sing-sau-rieng-20-doc-2.mp3`
  - hát sầu riêng 0-20s
  - + "hai mươi nguyên" đọc thường
  - cùng timbre: Seed-VC, không hát / không atempo
- `voice-data/loto-sing-sau-rieng-20-doc-3.mp3`
  - hát sầu riêng 1-20s (bỏ 1s đầu)
  - + "hai mươi nguyên" đọc nhanh 1.18x
  - cùng timbre: Seed-VC
- `voice-data/loto-sing-sau-rieng-20-doc-4.mp3`
  - hát sầu riêng 0-20s
  - + "hai mươi nguyên" đọc chậm 0.85x
  - cùng timbre: Seed-VC
- `voice-data/loto-sing-sau-rieng-20-doc-5.mp3`
  - hát sầu riêng 1-19s (bỏ 1s đầu + 1s cuối)
  - + "hai mươi nguyên" đọc chậm 0.85x
  - nối crossfade 80ms, fade-in 15ms
  - cùng timbre: Seed-VC
- `voice-data/loto-sing-sau-rieng-20-doc-6.mp3`
  - hát sầu riêng 0-9s
  - + "hai mươi nguyên" đọc chậm 0.85x
  - nối crossfade 80ms
  - cùng timbre: Seed-VC
- `voice-data/loto-sing-sau-rieng-20-hat.mp3`
  - hát sầu riêng 0-9s
  - + "hai mươi nguyên" hát ×2, ngắt 0.4s
  - melody lấy từ cụm cuối 6.3-9s
  - nối crossfade 80ms, cùng timbre: Seed-VC
- `voice-data/eladonche-voice-singvc-25-2.mp3`

Repo:
- `voice-data/` bị gitignore
- note này để ở root để commit được
