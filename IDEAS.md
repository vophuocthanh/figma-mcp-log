# Gợi ý tối ưu và tính năng mới

Dựa trên bộ tool ban đầu (44 tool, nay là 69, xem [FEATURES.md](FEATURES.md)). Mỗi gợi ý có độ khó (🟢 dễ, 🟡 vừa, 🔴 khó) và lý do. Mình đã đọc `tools.go`, `code.js` và README để chọn, **chưa chạy thử** từng ý.

Cách thêm một tool mới rất rẻ: viết handler trong `plugin/code.js` (object chứa `create_frame`, `set_fills`…) rồi thêm một dòng `registerBridged[...]` trong `internal/tools/tools.go`. Server không cần logic riêng.

---

## A. Tối ưu cái đang có

> **Trạng thái: 6/6 đã làm (2026-10-15).** Mỗi mục bên dưới có dòng "✅ Đã làm" ghi lại việc thực tế, kể cả chỗ khác với gợi ý ban đầu. Test: `make test` (Go + 7 test plugin trong `test/plugin.test.js`). Chưa thử trong Figma thật, chỉ test với Figma giả và build Go, nên hãy mở lại plugin và thử một lượt.

### 1. ✅ 🟢 Thêm thuộc tính còn thiếu cho node
**✅ Đã làm:** tool `set_node_props` (`opacity`, `rotation`, `visible`, `locked`, `clips_content`, `blend_mode`, `constraints`, `layout_sizing_horizontal/vertical`). Nếu `layout_sizing` bị Figma từ chối (ví dụ FILL khi cha không có auto-layout), lỗi giải thích cần đặt auto-layout cho cha trước.

Hiện chỉ `create_line` có `rotation`, và `opacity` chỉ đi kèm fill/stroke. Chưa có cách chỉnh trực tiếp:
`opacity` của cả layer, `rotation`, `visible`, `locked`, `clipsContent`, `blendMode`, `constraints`, và `layoutSizing` (FILL/HUG/FIXED) của con trong auto-layout.
- **Gợi ý:** một tool `set_node_props` nhận danh sách thuộc tính này.
- **Vì sao:** `layoutSizing: FILL` là thứ AI cần nhiều nhất khi dựng responsive. Thiếu nó thì AI phải đặt kích thước cứng, ra thiết kế dễ vỡ.

### 2. ✅ 🟢 Gộp nhiều thao tác thành một lần gọi (batch)
**✅ Đã làm:** tool `batch` với `steps: [{tool, args}]`, tham chiếu `"$N.path"`, dừng ở lỗi đầu tiên và trả các bước đã xong cùng bước lỗi. Khác gợi ý: không chạy được `get_screenshot`, `download_assets`, `import_image` trong batch (ba tool này có xử lý ở phía server Go). Chuỗi bắt đầu bằng `$` + số cần viết `$$` (ví dụ giá `$$1.99`). Chưa đo mức tăng tốc thực tế.

Mỗi tool là một vòng AI → server → plugin. Dựng một card cần 10–20 lần gọi.
- **Gợi ý:** `batch` nhận mảng `[{tool, args}]` và chạy tuần tự trong plugin, trả kết quả từng bước. Cho phép tham chiếu node vừa tạo (ví dụ `$1.id`).
- **Vì sao:** giảm số lượt gọi và token, dựng màn hình nhanh hơn rõ rệt. Đây là tối ưu có lợi nhất về tốc độ.

### 3. ✅ 🟡 Cho tool tạo layer nhận nhiều thuộc tính hơn
**✅ Đã làm:** `create_frame` / `create_rectangle` / `create_ellipse` nhận `auto_layout`, `corner_radius`, `stroke`, `layout_sizing_*`, `children` (frame, rectangle, ellipse, line, text, lồng nhau). `create_text` và `create_line` nhận `layout_sizing_*`. Kết quả trả về kèm `children` với id từng con. Giới hạn: schema chỉ đầy đủ ở cấp con đầu tiên, các cấp sâu hơn là object tự do (SDK không nhận kiểu đệ quy).

`create_frame` / `create_rectangle` chỉ nhận vị trí, kích thước, màu, parent. Muốn auto-layout, bo góc hay viền, AI phải gọi thêm 2–3 tool nữa.
- **Gợi ý:** thêm tham số tuỳ chọn `auto_layout`, `corner_radius`, `stroke`, `children` (tạo cả cây một lượt).
- **Vì sao:** `create_frame` kèm `children` gần như thay thế được batch cho trường hợp phổ biến.

### 4. ✅ 🟡 `get_design_context` hướng tới code
**✅ Đã làm:** tham số `format: "css"` (mặc định vẫn là dạng thô). Trả flex layout, `fill`/`hug`/px, màu hex/rgba, gradient, border, radius, shadow, blur, typography, tên variable và style đang gắn, component gốc của instance. Khác gợi ý: **không dùng `getCSSAsync()`**, mình tự chuyển đổi để kết quả cố định và kiểm tra được; chưa so với `getCSSAsync` nên chưa biết cái nào đầy đủ hơn. Chưa xử lý text có nhiều kiểu chữ trong một layer (trả `mixed`).

Hiện trả cây node thô, độ sâu mặc định 2. AI phải tự suy ra CSS.
- **Gợi ý:** thêm chế độ trả ra giá trị đã chuẩn hoá (padding, gap, flex-direction, màu hex, font-size/weight/line-height, bo góc, shadow), và gắn tên variable/style nếu node đang dùng. Figma có `getCSSAsync()` có thể tận dụng.
- **Vì sao:** README hứa mạnh nhất ở mảng Figma → Code, đây là nơi đầu ra tốt hơn mang lại nhiều nhất.

### 5. ✅ 🟡 Trả lỗi dễ hiểu và có gợi ý
**✅ Đã làm:** lỗi "node không làm được việc này" giờ ghi `node "<tên>" (<id>, <TYPE>) ... . <gợi ý>`; id không tồn tại, style/variable/collection không tìm thấy và font thiếu cũng có hướng dẫn tiếp theo. Chỉ sửa phía plugin; lỗi kết nối phía server Go giữ nguyên.

Lỗi hiện tại là chuỗi thô từ plugin (ví dụ `node X cannot be resized`).
- **Gợi ý:** kèm tên và loại node, và gợi ý bước kế tiếp (ví dụ "node là TEXT, dùng `set_characters`").
- **Vì sao:** AI tự sửa lỗi nhanh hơn, ít vòng lặp thử sai.

### 6. ✅ 🟢 Trạng thái trong cửa sổ plugin
**✅ Đã làm:** một dòng dưới ô kết nối: `Running: <lệnh>…`, `Last: <lệnh> ✓/✗ · N commands`, kèm `last error: …` (đỏ, rê chuột xem đủ). Cửa sổ cao thêm 22px cho dòng này. Nếu AI gọi nhiều lệnh song song, dòng chỉ hiện lệnh mới nhất, còn số đếm vẫn đúng.

Giờ chỉ hiện "Connected". Có thể thêm: dòng "AI đang làm: create_text…", số lệnh đã chạy, lỗi gần nhất.
- **Vì sao:** người dùng biết AI đang làm gì thay vì nhìn canvas đổi mà không rõ nguyên do.

---

## B. Tính năng mới

> **Trạng thái: 10/10 mục đã có bản làm (2026-10-15)**, mục #14 mới làm một phần (xem bên dưới). Test: `make test` (Go + 16 test plugin). Phần plugin chỉ được thử với Figma giả; các API Figma được dùng (undo, annotations, FigJam, reactions, variants, createNodeFromSvg…) chưa kiểm chứng trên Figma thật, nên hãy thử từng nhóm một lượt.

### 7. ✅ 🟢 Hoàn tác và nhóm thay đổi (undo)
**✅ Đã làm:** tool `undo` và nút **Undo AI** trong cửa sổ plugin. Plugin tạo một mốc `commitUndo()` trước mỗi lệnh có sửa file, nên một lệnh hoặc một `batch` là một bước hoàn tác; lệnh đọc không tạo mốc. Chỉ lùi một bước. **Chưa chắc:** mình dựa vào mô tả của `commitUndo`/`triggerUndo` mà chưa thử trong Figma thật, nên chưa biết có lùi đúng một lệnh trong mọi trường hợp không. Hãy thử: nhờ AI tạo một frame, bấm Undo AI, xem frame có biến mất.

Plugin có `figma.commitUndo()` / `triggerUndo()`. Hiện chưa dùng.
- **Gợi ý:** mỗi lần AI hoàn thành một chuỗi thao tác thì commit một mốc undo, và thêm tool `undo`. Hoặc nút "Hoàn tác lượt AI vừa làm" trên UI plugin.
- **Vì sao:** an toàn khi cho AI sửa file thật. Hiện một lệnh `remove_nodes` sai chỉ cứu được bằng Ctrl+Z từng bước.

### 7b. ✅ 🟢 Chế độ chỉ đọc
**✅ Đã làm:** `FIGMA_MCP_READONLY=1` (xem README). Chỉ đăng ký tool không sửa file Figma, ẩn cả prompt `design_workflow`. Có test kiểm tra mọi tool còn lại đều nằm trong danh sách cho phép.

Cờ cấu hình (biến môi trường) để server chỉ đăng ký các tool đọc (`get_*`, `find_nodes`, `get_screenshot`, `download_assets`).
- **Vì sao:** an tâm khi chỉ muốn lấy design về code, không muốn AI lỡ sửa file.

### 8. ✅ 🟡 Quản lý page
**✅ Đã làm:** `list_pages`, `create_page` (tuỳ chọn chuyển sang luôn), `rename_page`, `set_current_page`. Cửa sổ plugin tự làm mới vùng chọn khi đổi page.

Chưa có tool tạo/đổi tên/chuyển page, nên `create_*` luôn rơi vào page hiện tại.
- **Gợi ý:** `list_pages`, `create_page`, `set_current_page`.
- **Vì sao:** dựng design system hoặc nhiều màn hình thì cần tách page.

### 9. ✅ 🟡 Prototype và tương tác
**✅ Đã làm:** `set_reactions` (trigger, action, transition) và đọc lại: `get_design_context` kiểu thô trả `reactions`, kiểu css trả `interactions` có tên frame đích. Chưa làm: trigger bàn phím/gamepad, action đặt biến, điều kiện, scroll-to.

Chưa đụng tới `reactions` (click → chuyển frame).
- **Gợi ý:** `set_reactions` (trigger, action, destination, transition) và đọc lại được trong `get_design_context`.
- **Vì sao:** AI dựng flow nhiều màn hình có thể nối luôn luồng bấm, và khi đọc design về code biết nút nào dẫn tới đâu.

### 10. ✅ 🟡 Ghép/biến đổi vector
**✅ Đã làm:** `create_boolean`, `flatten_nodes`, `create_vector_from_svg`. SVG nhận dưới dạng chuỗi, chưa đọc thẳng từ file trong project.

Chưa có boolean operation (union, subtract…), flatten, hay vẽ path từ chuỗi SVG.
- **Gợi ý:** `create_boolean`, `flatten_nodes`, `create_vector_from_svg`.
- **Vì sao:** `create_vector_from_svg` cho phép AI chèn icon vào Figma từ SVG có sẵn. Hiện chỉ làm được chiều ngược lại (xuất icon ra).

### 11. ✅ 🟡 Component nâng cao
**✅ Đã làm:** `create_component_set`, `add_component_property` (BOOLEAN, TEXT, INSTANCE_SWAP), `bind_component_property`, `set_instance_properties`; `set_node_props` thêm `name` để đặt tên variant; `get_local_components` trả property. Chưa làm: sửa override sâu trong instance theo kiểu riêng (dùng các tool `set_*` trên node con của instance), variant property có nhiều giá trị tạo tự động.

Đã có tạo component, instance, swap, detach. Còn thiếu: tạo component set với variant, component property (text/boolean/instance-swap), sửa override trong instance.
- **Vì sao:** làm design system thật sự cần variant; hiện chỉ làm được component đơn.

### 12. ✅ 🟡 Đồng bộ token ra file code
**✅ Đã làm:** `export_tokens` (json, css, tailwind v4) và `import_tokens` (json → variables, chạy lại thì cập nhật). Giới hạn: tên biến CSS lấy từ tên variable nên hai collection trùng tên sẽ trùng biến; FLOAT mặc định thêm `px`; BOOLEAN không có dạng CSS; Tailwind chỉ ra khối `@theme` v4, chưa ra `tailwind.config.js` kiểu v3.

README nói "pull design tokens into your theme config" nhưng việc đó đang do AI tự viết từ `get_variable_defs`.
- **Gợi ý:** tool `export_tokens` xuất thẳng ra `tokens.json`, CSS variables, hoặc Tailwind config, theo từng mode (light/dark). Ngược lại, `import_tokens` đọc JSON rồi tạo variables.
- **Vì sao:** deterministic, không phụ thuộc AI viết đúng, và chạy lại được khi design đổi.

### 13. ✅ 🟡 So sánh thiết kế với trang web đã code
**✅ Đã làm:** `compare_images`. Chụp frame Figma, thu ảnh chụp trang về cùng kích thước (lấy trung bình điểm ảnh nên ảnh retina 2x vẫn so được), báo % pixel khác, vùng lệch nhiều nhất theo toạ độ frame và ảnh diff. Bắt buộc ảnh chụp trang cùng vùng và cùng tỉ lệ khung hình (lệch quá 2% thì từ chối thay vì cho kết quả sai). Chưa làm: tự chụp trang web (AI vẫn phải tự chụp bằng công cụ khác), căn chỉnh lệch vài pixel.

Nhờ AI chụp `get_screenshot` rồi tự nhìn. Có thể thêm tool `compare_images(figma_node, ảnh_trang_web)` trả về độ lệch (pixel diff, vùng sai khác).
- **Vì sao:** README khuyên "screenshot and compare", nhưng so bằng mắt AI không đo được lệch vài pixel.

### 14. 🟡 (một phần) Lắng nghe sự kiện từ Figma
**Làm một phần:** tool `wait_for_selection`: AI gọi, plugin chờ người dùng chọn rồi trả vùng chọn (có link), tối đa 300 giây. Giải quyết luồng "tôi chọn frame, bảo AI làm tiếp". **Chưa làm:** đẩy sự kiện chủ động lên AI (MCP notification), theo dõi node bị sửa. Lý do: MCP client hỗ trợ push không đều, còn polling bằng `wait_for_selection` chạy được ở mọi client.

Plugin hiện chỉ trả lời lệnh. Có thể đẩy sự kiện lên (đổi selection, node bị sửa) qua MCP notification hoặc tool `wait_for_selection`.
- **Gợi ý:** luồng "tôi chọn một frame, bảo AI làm tiếp" mà không phải copy link.
- **Vì sao:** UI đã theo dõi selection rồi, nên dữ liệu có sẵn trong plugin. Cái khó là MCP client hỗ trợ push không đều.

### 15. 🟡 (một phần) Hỗ trợ FigJam và Slides
**Làm một phần:** manifest thêm `figjam`; thêm `create_sticky`, `create_shape_with_text`, `create_connector` (chỉ chạy trong FigJam, ở file Figma thường báo lỗi dễ hiểu) và `create_section` (chạy cả hai). Các tool chung như `find_nodes`, `get_selection`, `move_nodes` chạy được trong FigJam. **Chưa làm:** Slides, bảng (table), code block, stamp, và đọc FigJam kiểu `get_design_context` cho sticky/connector.

Manifest chỉ có `editorType: ["figma"]`. Thêm `"figjam"` mở ra tool cho sticky, connector, section.
- **Vì sao:** thêm một nhóm người dùng, nhưng cần bộ tool riêng vì API khác.

### 16. ✅ 🟢 Comment và ghi chú
**✅ Đã làm:** `set_node_note` và `get_node_notes`. Ghi chú lưu cùng node (plugin data) và hiện thành annotation có tiền tố 🤖 để người nhìn thấy; xoá ghi chú chỉ xoá annotation do AI tạo. Đọc comment vẫn không làm được (Plugin API không có).

`read comments` không có trong Plugin API (chỉ REST API, cần token) nên **không làm được**. Thay vào đó có thể dùng `setPluginData` / annotation để AI ghi chú lên node.
- **Vì sao:** để lại dấu vết "AI đã sửa chỗ này" hoặc đánh dấu node cần người xem lại.

---

## C. Chất lượng và phân phối

> **Trạng thái: #17 đến #20 đã làm (2026-10-15).** `make test` chạy 34 test plugin/UI cộng test Go.

### 17. ✅ 🟡 Test cho phần plugin
**Một phần đã làm:** `test/plugin.test.js` chạy `plugin/code.js` với một Figma giả (`node --test test/plugin.test.js`, hoặc `make test`). Hiện có 32 test plugin (cộng 2 test cho UI) cho `batch`, `set_node_props`, `create_*` kèm `children`, `get_design_context` kiểu css, undo, page, reactions, vector, component, tokens, `wait_for_selection`, FigJam, ghi chú. Phía Go có test cho chế độ chỉ đọc, định dạng token, so sánh ảnh. Các tool gốc (text, fill, stroke, effect, style, variable, component, export, ảnh, tìm node…) giờ cũng có test trong `test/core.test.js`. Giới hạn: Figma giả chỉ mô phỏng phần API mà plugin dùng, nên test chứng minh logic của plugin đúng, không chứng minh Figma thật hành xử y hệt.

### 18. ✅ 🟢 Đổi cổng được
**✅ Đã làm**, nhưng cách khác gợi ý một chút. Server vốn đã nhận `FIGMA_MCP_PORT` / `--port`; chỗ chặn là plugin cứng cổng 2000 và Figma chỉ cho plugin nối các địa chỉ liệt kê trong manifest, mà plugin không đọc được biến môi trường. Giải pháp: manifest khai báo 10 cổng 2000–2009, cửa sổ plugin thử cả 10 cùng lúc và nối vào cổng có server. Server in cảnh báo nếu chọn cổng ngoài khoảng. Có 2 test cho logic kết nối của UI. Giới hạn: không dùng được cổng tuỳ ý ngoài 2000–2009 (muốn mở rộng thì sửa danh sách ở cả `manifest.json` và `ui.html`).

Cổng 2000 cố định; trùng app khác thì bridge không lên. Cho đặt qua biến môi trường (và khai báo thêm trong `devAllowedDomains` của manifest).

### 19. ✅ 🟢 Build đa nền tảng
**✅ Đã làm:** `make release` tạo `dist/release/` gồm 6 binary (darwin, linux, windows × amd64, arm64), `plugin.zip` và `SHA256SUMS`, gắn số phiên bản từ `npm/package.json`. Đã chạy thử trên máy này: build đủ 6 bản. Mình chưa chạy thử binary của hệ điều hành khác. `npm/build.sh` (dùng khi phát hành npm) vẫn giữ nguyên.

`Makefile` hiện build cho máy đang dùng. Thêm target `release` cross-compile (darwin/linux/windows × amd64/arm64) vào `dist/`.

### 20. ✅ 🟢 Dọn dấu vết repo gốc
**✅ Đã làm một phần:** module Go và 8 file import, badge/link tải plugin trong README, URL trong `npm/package.json` đều đổi thành `github.com/vophuocthanh/figma-mcp-console` (mình giả định tên repo là `figma-mcp-console`; sai thì đổi lại bằng sed một lượt). **Chưa đổi:** `git remote origin` (vẫn là `hoangann2000/figma-mcp-console`), và tên gói npm `figma-mcp-console` (các lệnh `npx -y figma-mcp-console@latest` trong README vẫn tải gói của repo gốc, không phải bản của bạn, cho tới khi bạn publish gói riêng).

Module Go, badge, link tải plugin vẫn trỏ về `hoangann2000/figma-mcp-console`. Khi bạn có repo riêng thì đổi một lượt (module path + 4 file import + README + `npm/package.json`).

---

## Nên làm trước

| Thứ tự | Việc | Lý do |
|---|---|---|
| ✅ | #1–#13, #16–#20 | đã làm xong (xem trạng thái từng mục) |
| 1 | **Thử trong Figma thật** từng nhóm: undo, FigJam, reactions, variants, annotation | phần lớn mới được thử với Figma giả |
| 2 | #14 đẩy sự kiện (nếu client của bạn hỗ trợ MCP notification) | `wait_for_selection` đang là cách thay thế |
| 3 | #15 Slides, bảng/code block FigJam | phần còn lại của FigJam |
| 4 | thử các tool gốc trong Figma thật | test với Figma giả đã bao phủ cả tool gốc (32 test plugin), nhưng Figma thật có thể khác ở chi tiết |

## Chưa kiểm chứng
- Mình chưa kiểm tra từng API Figma được nhắc tới (`commitUndo`, `getCSSAsync`, `reactions`…) có hoạt động trong chế độ `documentAccess: dynamic-page` của manifest này hay không.
- Chưa đo thời gian một vòng gọi tool, nên mức lợi của batch là suy luận.
