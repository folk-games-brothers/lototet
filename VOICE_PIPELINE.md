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
