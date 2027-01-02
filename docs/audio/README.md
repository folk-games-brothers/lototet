> **Overview:** [Project README](../../README.md)<br>
> **Pages:** [Docs index](../README.md) · [Voice pipeline](voice-pipeline.md)

# Chọn bài hát làm câu dẫn lô tô

Tài liệu này hướng dẫn tìm và kiểm chứng cue phù hợp với con số lô tô: âm/vần
cuối câu, từ chỉ số, con vật tượng trưng, cách đọc Hán-Việt, tên gọi biến thể
hoặc cách phát âm vùng miền. Chọn bài và xác minh lời **trước** khi xử lý audio theo
[voice pipeline](voice-pipeline.md).

## Sáu cách bắt số

### 1. Bắt âm ở cuối dòng

Tìm một dòng hát hoàn chỉnh có **tiếng cuối** trùng âm hoặc vần với tiếng
được chọn để gợi số. Từ khóa nằm giữa câu, trong tên bài, hoặc ở chỗ trang lời
tự ngắt không đúng nhịp hát thì không đạt cách này.

### 2. Ghép các số được hát trong lyric

Tìm bài có những **từ chỉ số được hát rõ ràng**; ghép chúng theo thứ tự để gợi
con số cần gọi. Các từ chỉ số không cần nằm cuối dòng. Đây là bắt số bằng nội
dung lyric, không phải bằng vần cuối câu.

Ví dụ: **85 — “Phú Quý Bò Viên”** có tiếng **“tám”** và **“năm”** trong lyric;
ghép thành **tám mươi lăm** để xướng số 85. Không cần ép hai tiếng đó thành
vần cuối dòng.

### 3. Tìm qua con vật tượng trưng

Nếu quy ước lô tô đang dùng gắn con số với một con vật, tìm bài có tên con
vật đó trong lyric. Chốt quy ước hoặc bảng quy đổi **trước** khi tìm; cách
gắn số với con vật có thể khác nhau giữa các nhóm. Ưu tiên con vật được gọi
tên trực tiếp, và ghi rõ đây là cue liên tưởng chứ không phải vần của số.

### 4. Tìm qua cách đọc Hán-Việt

Dùng các từ chỉ số Hán-Việt như **Nhất, Nhị, Tam, Tứ, Ngũ, Lục, Thất, Bát,
Cửu, Thập** để tìm từ/cụm từ trong lyric. Trước khi tìm, chốt cách đọc số:
đọc từng chữ số hay đọc cả số theo hàng chục. Ví dụ, 84 có thể là **Bát–Tứ**
khi đọc từng chữ số, hoặc **Bát Thập Tứ** khi đọc cả số. Chỉ dùng đúng cách
đọc đã thống nhất, không tự đổi giữa hai kiểu để ép khớp bài.

### 5. Tìm qua tên gọi biến thể của con số

Một số có thể có cách gọi khác trong lối chơi hoặc trong nhóm, chẳng hạn
**số 4 gọi là “tư”**. Chốt alias được chấp nhận trước khi tìm; tìm đúng từ
đó trong lyric và ghi rõ nó là **tên gọi biến thể**, không phải cách đọc
Hán-Việt **“tứ”** hay một vần gần tự suy ra. Nếu cue không nằm cuối câu,
ghi rõ vị trí; nếu muốn dùng làm câu chốt thì ưu tiên xác minh nó ở cuối câu
hát.

### 6. Mở rộng theo cách phát âm vùng miền

Một số cách đọc vui hoặc cách phát âm theo vùng có thể tạo thêm từ khóa để
tìm lyric. Ví dụ, trong một số lối gọi lô tô, số **8** có thể được liên tưởng
qua âm **“tém”, “túm” hoặc “tắm”**. Xem đây là biến thể để dò cue, không phải
cách đọc chuẩn phổ quát; chỉ dùng khi người gọi và khán giả dự kiến đều hiểu.

Biến thể phát âm chỉ mở rộng cách tìm, không tự động làm mọi vị trí trong lyric
thành cue hợp lệ. Nếu chọn **cách 1**, từ tương ứng vẫn phải là tiếng cuối
của dòng hát; nếu chọn cách khác, ghi rõ vị trí và vì sao cách liên tưởng
được chấp nhận.

### Quy tắc chung

- Trước khi tìm, chốt số, cách đọc và **phương pháp** sẽ dùng. Ghi rõ cue là
  vần cuối dòng, từ chỉ số trong lyric, con vật tượng trưng hay cách đọc
  Hán-Việt, tên gọi biến thể hoặc âm vùng miền.
- Với cách 1, ghi rõ **trùng âm** hay **vần gần**; chỉ dùng vần gần trong phạm
  vi người yêu cầu chấp nhận.
- Tên bài không cần chứa âm gợi số. Bằng chứng phải nằm trong lyric.
- Ưu tiên bài đúng gu và không khí chương trình sau khi đã đạt tiêu chí của
  phương pháp đã chọn. Đừng hy sinh độ rõ của cue chỉ để chọn bài đang thịnh hành.

## Cách tìm và kiểm chứng

1. **Chốt số và phương pháp.** Ghi số cần gọi, cách gọi, cue cần tìm và mức
   linh hoạt được cho phép. Không tự đổi phương pháp giữa chừng mà không nói rõ.
2. **Tìm ứng viên qua lyric.** Tìm theo cue tương ứng: tiếng/vần cuối câu;
   từ chỉ số; con vật đã quy đổi; từ/cụm Hán-Việt; hoặc alias đã thống nhất.
   Có thể thêm biến thể phát âm vùng miền đã được chấp nhận. Tên bài hoặc ca sĩ
   chỉ là manh mối để tìm nguồn lời.
3. **Kiểm tra đúng tiêu chí.** Cách 1 phải chốt ở cuối câu hát. Cách 2 phải
   có đủ từ chỉ số và thứ tự ghép rõ ràng. Cách 3 cần có quy ước số–con vật
   được thống nhất. Cách 4 cần dùng đúng lối đọc Hán-Việt đã chốt. Cách 5
   cần có alias được chấp nhận và không nhầm với cách đọc Hán-Việt. Cách 6
   cần ghi rõ đó là biến thể vùng miền/lối gọi vui và xác nhận cue được người
   nghe nhận ra. Đừng dựa vào snippet bị cắt hoặc suy diễn liên hệ không có căn cứ.
4. **Đối chiếu cách hát.** Nghe đoạn tương ứng trên nguồn được phép sử dụng
   hoặc kiểm tra asset cục bộ đã được cung cấp/cho phép. Xác nhận cue được hát
   rõ và đúng như lyric. Không tải audio có bản quyền từ nguồn ngoài nếu chưa
   được phép.
5. **Chấm độ phù hợp.** Xem độ rõ của cue, độ quen thuộc, không khí vui/trendy
   theo yêu cầu, và khả năng cắt/nối với lời xướng số.
6. **Đưa đề xuất có bằng chứng.** Ghi phương pháp, vị trí đoạn hát, cue, cách
   nối với số và nguồn đối chiếu. Nếu mới thấy trong snippet hoặc chưa nghe
   xác nhận, ghi rõ là chưa kiểm chứng.

## Ví dụ cách bắt số 84

**Cách 1 — 84, “Người lạ ơi”:** tiếng chốt **“hôn”** ở cuối dòng vần với
**“bốn”**.

Điểm quyết định là tiếng **“hôn” nằm ở cuối dòng lyric**; chữ đó không cần
xuất hiện trong tên bài. Đây là khớp vần, không phải cùng một từ.

## Mẫu trả lời

> **[Số] — [Tên bài]**<br>
> Phương pháp: [âm cuối dòng / ghép số trong lyric / con vật / Hán-Việt / alias / biến thể vùng miền].<br>
> Cue và cách nối: [tiếng, từ chỉ số, con vật, cách đọc hoặc biến thể → con số].<br>
> Vị trí: [verse/điệp khúc hoặc mốc thời gian].<br>
> Độ khớp và quy ước: [trùng âm/vần gần/ghép trực tiếp/liên tưởng; ghi bảng quy đổi nếu cần].<br>
> Nguồn lyric/audio: [liên kết hoặc asset được phép].

Nếu chưa xác minh được vị trí hoặc nguồn, ghi rõ đề xuất còn là ứng viên;
không khẳng định là đã kiểm tra.

## Những lỗi cần tránh

- Chọn theo chữ trong tên bài rồi suy ra lyric cũng có tiếng đó.
- Với cách 1, thấy từ mục tiêu đâu đó trong bài nhưng không kiểm tra nó có
  chốt câu hay không.
- Với cách 2, ghép số khi lyric không hát đủ từ chỉ số hoặc thứ tự không rõ.
- Với cách 3, tự gán con vật cho số mà không nêu quy ước/bảng quy đổi.
- Với cách 4, trộn cách đọc từng chữ số với cách đọc cả số để ép ra cue.
- Với cách 5, dùng alias chưa được nhóm chấp nhận hoặc lẫn alias với Hán-Việt.
- Với cách 6, coi phát âm vùng miền là chuẩn phổ quát hoặc dùng biến thể khán
  giả không nhận ra.
- Tin vào xuống dòng của một trang lyric mà không đối chiếu câu hát.
- Gọi một vần gần là “khớp chính xác”; nêu rõ khác biệt để người dùng quyết.
- Tự bịa vị trí, ca từ hoặc mức độ trendy khi chưa có nguồn xác nhận.

`voice-data/loto-N/` là các asset audio cục bộ, không phải mục lục lyric có
chứng cứ. Một số số có nhiều clip và một số bài được dùng lại; có thể cân nhắc
nhiều ứng viên hoặc tái sử dụng bài, nhưng mỗi lần vẫn phải xác minh đúng câu
chốt. Không commit asset trong `voice-data/`.
