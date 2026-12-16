# 🤖 Hướng Dẫn & Master Prompt Tạo File Excel Chuẩn Vocaburn

Tài liệu này giúp bạn giao việc cho một AI khác (ChatGPT, Claude, Gemini...) để **tự động tạo dữ liệu từ vựng** và xuất ra file `.xlsx` chuẩn xác 100%, có thể **import trực tiếp vào Vocaburn** mà không bị lỗi cấu trúc hay sai định dạng hiển thị.

---

## 📁 1. Bộ Tài Liệu Đi Kèm
1. **File hướng dẫn & Prompt này**: `AI_EXCEL_GENERATION_PROMPT_GUIDE.md`
2. **File Excel mẫu chuẩn**: [`Vocaburn_Japanese_Vocab_Sample.xlsx`](./Vocaburn_Japanese_Vocab_Sample.xlsx)

---

## 🚀 2. Cách Sử Dụng (3 Bước Đơn Giản)

1. **Bước 1**: Mở AI bạn muốn dùng (khuyên dùng Claude / ChatGPT / Gemini bản hỗ trợ đọc & xuất file `.xlsx`).
2. **Bước 2**: Đính kèm file **`Vocaburn_Japanese_Vocab_Sample.xlsx`** vào khung chat, sau đó **copy toàn bộ phần Master Prompt ở Mục 3** bên dưới dán vào, và thay phần `[DANH SÁCH TỪ VỰNG / CHỦ ĐỀ BẠN MUỐN TẠO]` bằng danh sách từ của bạn.
3. **Bước 3**: Tải file `.xlsx` mà AI xuất ra, vào Vocaburn → **Decks** → **Import Excel** → Chọn file vừa tải và bấm Import.

---

## 📋 3. MASTER PROMPT (Copy nguyên khối gửi cho AI)

```markdown
Bạn là chuyên gia biên soạn dữ liệu flashcard tiếng Nhật cho hệ thống **Vocaburn** (FSRS v6).
Tôi có đính kèm file Excel mẫu `Vocaburn_Japanese_Vocab_Sample.xlsx`. Hãy đọc kỹ cấu trúc các sheet và dữ liệu mẫu trong file đó, sau đó tạo cho tôi một file `.xlsx` mới (giữ nguyên cấu trúc 6 sheets, tên cột, và cài đặt từ file mẫu) cho danh sách từ vựng / chủ đề sau:

[DANH SÁCH TỪ VỰNG / CHỦ ĐỀ BẠN MUỐN TẠO]

---

### QUY TẮC CẤU TRÚC WEBSITE VOCABURN (BẮT BUỘC TUÂN THỦ)

#### 1. Cấu trúc 6 Sheets chuẩn
- **`Info`**: Giữ nguyên cấu trúc 5 cột (`Key`, `Value`, `Tên Tiếng Việt`, `Tùy Chọn Hợp Lệ`, `Hướng Dẫn & Giải Thích Chi Tiết`). Chỉ cập nhật `title`, `description`, `tags` cho phù hợp với bộ thẻ mới. Giữ nguyên `custom_columns` và `insight_columns`.
- **`Data`**: Chứa danh sách thẻ flashcard. Mỗi dòng là 1 thẻ. **Không được đổi tên hoặc xóa các cột header chuẩn**.
- **`Practice`**: Giữ nguyên cấu hình 4 chế độ luyện tập (`mcq`, `typing`, `audio_mcq`, `audio_typing`) như file mẫu.
- **`AI_Prompts`**: Giữ nguyên như file mẫu.
- **`Audio`**: Giữ nguyên cấu hình TTS (`ja-JP` cho `front`, `vi-VN` cho `back`) như file mẫu.
- **`Collaborators`**: Giữ nguyên (có thể để trống).

#### 2. Quy tắc từng cột trong Sheet `Data`
- `id`: Để trống (hệ thống tự sinh).
- `unit`: Tên bài học con (ví dụ: `Unit 1: Thiên tai & Phòng chống`).
- `front`: Từ vựng tiếng Nhật (ưu tiên Kanji nếu có, ví dụ: `防災`).
- `back`: Nghĩa tiếng Việt ngắn gọn, rõ ràng (ví dụ: `Phòng chống thiên tai`).
- `pos`: Từ loại (`N`, `V`, `Adj-i`, `Adj-na`, `Adv`, ...).
- `cách đọc`: Hiragana/Katakana (ví dụ: `ぼうさい`).
- `hán việt`: Âm Hán Việt viết HOA (ví dụ: `PHÒNG TAI`). Nếu là từ thuần Nhật hoặc Katakana thì để trống.
- `nghĩa`: Giải thích nghĩa chi tiết hơn nếu cần.
- `câu ví dụ`: Câu ví dụ tiếng Nhật tự nhiên (có thể bọc `<ruby>漢字<rt>かんじ</rt></ruby>`).
- `cách đọc câu ví dụ`: Phiên âm Hiragana của câu ví dụ.
- `nghĩa câu ví dụ`: Nghĩa tiếng Việt của câu ví dụ.
- `english`: Nghĩa tiếng Anh tương đương.
- `từ vựng`: Từ khóa gốc (thường giống `front`).
- **4 CỘT NÂNG CAO (`cụm_từ`, `Từ đồng nghĩa`, `Từ trái nghĩa`, `họ_từ`) — PHẢI TUÂN THỦ 100% QUY TẮC SAU**:
  1. **Mỗi mục 1 dòng riêng biệt** (ngăn cách bằng xuống dòng `\n` trong ô Excel). **TUYỆT ĐỐI KHÔNG** viết 2 từ trên cùng 1 dòng.
  2. **KHÔNG có dấu bullet đầu dòng** (cấm dùng `•`, `-`, `*` ở đầu dòng).
  3. **Bọc `<ruby>` cho 100% chữ Kanji** theo dạng `<ruby>漢字<rt>かんじ</rt></ruby>`. Không được để sót bất kỳ chữ Kanji nào chưa có `<ruby>`.
  4. **Định dạng chuẩn từng loại từ**:
     - **Từ có Kanji**: `<ruby>被災<rt>ひさい</rt></ruby> / BỊ TAI: chịu thiên tai` (Hán Việt viết HOA sau dấu ` / `, rồi `: `, rồi nghĩa tiếng Việt, không bọc ngoặc đơn quanh nghĩa).
     - **Từ Katakana (hoặc Kanji + Katakana)**: Ghi từ gốc tiếng Anh trực tiếp sau ` / `, **KHÔNG** bọc ngoặc đơn quanh từ tiếng Anh. Ví dụ:
       - `ストレス / stress: căng thẳng`
       - `<ruby>防災<rt>ぼうさい</rt></ruby>グッズ / PHÒNG TAI goods: bộ đồ dự phòng thiên tai`
     - **Từ thuần Hiragana** (không Kanji, không Katakana): **KHÔNG** có phần ` / `, chỉ ghi `ゆっくり: chậm rãi`.
  5. Nếu cột nào không có dữ liệu thì để trống `""`.

Hãy xuất ra file `.xlsx` hoàn chỉnh để tôi tải về và import trực tiếp vào Vocaburn.
```

---

## ✅ 4. Checklist Kiểm Tra Nhanh Trước Khi Import
- [ ] File có đủ 6 sheets (`Info`, `Data`, `Practice`, `AI_Prompts`, `Audio`, `Collaborators`) không?
- [ ] Trong sheet `Data`, các cột `front` và `back` có bị trống dòng nào không?
- [ ] Trong 4 cột `cụm_từ`, `Từ đồng nghĩa`, `Từ trái nghĩa`, `họ_từ`:
  - Có bị dính bullet (`•`, `-`, `*`) đầu dòng không?
  - Có bị 2 từ nằm chung 1 dòng không?
  - Tất cả chữ Kanji đã có `<ruby>...</ruby>` chưa?
