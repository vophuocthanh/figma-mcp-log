# Kiểm tra trên Figma thật (khoảng 10–15 phút)

Test tự động (`make test`) chạy với Figma giả. Danh sách này thử những API mà bản giả không chứng minh được. Chạy trước mỗi lần phát hành.

**Chuẩn bị:** một file Figma design trống tên `MCP Test`, plugin **Figma MCP Log** đang mở và có chấm xanh. Gõ từng prompt cho AI, nhìn vào canvas, rồi đánh dấu.

## Đọc

- [ ] **Kết nối** — *"Liệt kê các page của file Figma đang mở."* → thấy tên page, đúng page hiện tại (`list_pages`).
- [ ] **Text nhiều kiểu chữ** — tự gõ một text "Build **faster** today", in đậm chữ *faster*, chọn nó. *"Đọc design context dạng css của text đang chọn."* → có `segments`, đoạn "faster" có `fontWeight: 700`.
- [ ] **Tìm trên mọi page** — tạo page thứ hai có một frame tên `Primary`. *"Tìm mọi layer tên Primary trên tất cả các page."* → kết quả có `page` (`find_nodes` + `all_pages`).

## Tạo và sửa

- [ ] **Cây layer một lần gọi** — *"Tạo một card 320px, auto-layout dọc, padding 16, gap 8, bo góc 12, bên trong có tiêu đề, mô tả và một nút; nút kéo giãn hết chiều ngang."* → card đúng, nút FILL, **không có lỗi kiểu `Expected number`** (lỗi x/y đã sửa).
- [ ] **Batch** — *"Dùng batch tạo 5 frame xếp dọc, frame sau nằm trong frame đầu."* → một lần gọi, 5 frame.
- [ ] **Thuộc tính layer** — *"Đặt opacity 50%, xoay 15 độ, khoá layer card."* (`set_node_props`).
- [ ] **Undo** — *"Tạo một hình chữ nhật đỏ."* rồi bấm **Undo AI** trong cửa sổ plugin → hình biến mất, các layer cũ còn nguyên. Rồi *"Chọn card"* (`set_selection`) → nút Undo **không** sáng lên.

## Design system

- [ ] **Variant** — *"Tạo 2 component Button Size=Small và Size=Large rồi gộp thành component set, thêm property TEXT Label gắn vào chữ của nút."* → component set có variant và property Label.
- [ ] **Instance** — *"Tạo instance Button rồi đổi Size thành Large, Label thành Buy."* (`set_instance_properties`).
- [ ] **Token ra code** — tạo collection `theme` có mode Light/Dark và vài biến màu. *"Export tokens dạng tailwind."* → có `tokens.css` với `@theme` và `[data-theme="Dark"]`.
- [ ] **Token vào Figma** — sửa một màu trong `tokens.json` rồi *"Import tokens từ tokens.json."* → giá trị trong Figma đổi. Thêm một biến sai mode rồi import lại → báo lỗi và **không biến nào bị tạo dở**.

## Prototype, vector, ghi chú

- [ ] **Reactions** — *"Bấm nút trong card thì chuyển sang frame B với smart animate."* → bấm Present thấy chuyển cảnh.
- [ ] **SVG** — *"Đưa icon SVG này vào Figma: `<svg viewBox='0 0 24 24'><path d='M4 12h16M12 4v16' stroke='black'/></svg>`."* (`create_vector_from_svg`).
- [ ] **Boolean** — *"Gộp 2 hình tròn chồng nhau bằng union."*
- [ ] **Ghi chú AI** — *"Ghi chú lên card: cần review spacing."* → thấy annotation có 🤖 trong Dev Mode.

## Design ↔ code

- [ ] **Xuất asset** — *"Export icon vừa tạo ra SVG vào project."* → có file trong `assets/icons/`.
- [ ] **So ảnh** — chụp màn hình một frame cao hơn 2000px (ví dụ landing page), lưu vào project. *"So ảnh page.png với frame Landing."* → toạ độ vùng lệch khớp vị trí thật trên frame (lỗi scale đã sửa).
- [ ] **Chờ chọn** — *"Đợi tôi chọn một frame rồi mô tả nó."*, sau đó click một frame → AI tiếp tục (`wait_for_selection`).

## Plugin và chế độ khác

- [ ] **Bảng selection** — chọn một icon → **Copy** ra SVG. Chọn một section lớn → hiện "too large to copy as SVG", Figma không bị khựng.
- [ ] **FigJam** — mở một bảng FigJam, chạy plugin. *"Tạo 3 sticky và nối chúng bằng connector."*
- [ ] **Chỉ đọc** — khởi động server với `FIGMA_MCP_READONLY=1`. *"Tạo một frame."* → AI báo không có tool tạo.

Nếu một mục hỏng, ghi lại prompt, lỗi trả về và ảnh chụp canvas.
