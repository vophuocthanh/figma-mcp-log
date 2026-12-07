# Figma MCP Log — Tính năng

## Tổng quan

Cho AI (Claude, Codex, Cursor, VS Code Copilot…) đọc và chỉnh sửa file Figma **không cần Figma API token**, không dính rate limit.

```
AI client ──(MCP stdio)──▶ server Go (figma-mcp) ──(WebSocket localhost:2000)──▶ plugin Figma ──▶ file đang mở
```

- **Server Go** (`cmd/figma-mcp`, `internal/`): nói chuyện MCP với AI, đăng ký 69 tool.
- **Bridge** (`internal/bridge`): một cổng cục bộ `localhost:2000` dùng chung. Server MCP nào chạy trước sẽ giữ cổng, các server sau tự nối vào. Nếu chủ cổng thoát, session khác tiếp quản trong ~1 giây.
- **Plugin Figma** (`plugin/`): chạy trong Figma Desktop, thực thi lệnh bằng Plugin API rồi trả kết quả.
- **npm** (`npm/`): phát hành qua `npx figma-mcp-log`, có lệnh `install-plugin` để tải plugin về máy. Gói chính (~40 KB) chỉ chứa `run.js` và plugin; binary nằm trong 6 gói con `figma-mcp-log-<os>-<cpu>` (~4 MB mỗi gói), npm chỉ tải gói khớp với máy người dùng.

## 69 tool MCP

### Đọc thông tin

| Tool                   | Làm gì                                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_files`           | Liệt kê các file Figma đang mở plugin                                                                                                                                            |
| `get_metadata`         | Thông tin file / page hiện tại                                                                                                                                                   |
| `get_selection`        | Các node đang được chọn                                                                                                                                                          |
| `get_design_context`   | Chi tiết một node và con của nó. `format: "css"` trả giá trị đã chuẩn hoá cho code (xem bên dưới); text nhiều kiểu chữ có thêm `segments` cho từng đoạn                                                                                |
| `find_nodes`           | Tìm layer theo tên/kiểu, khỏi phải duyệt cả cây. `all_pages: true` tìm trên mọi page, kết quả kèm `page`                                                                                                                                  |
| `get_screenshot`       | Chụp PNG của node / vùng chọn / cả page để AI tự kiểm tra                                                                                                                        |
| `list_available_fonts` | Font có sẵn trên máy                                                                                                                                                             |
| `list_pages`           | Các page của file, page nào đang mở                                                                                                                                              |
| `wait_for_selection`   | Chờ người dùng chọn một thứ trong Figma rồi trả vùng chọn (tên, id, link). Có sẵn vùng chọn thì trả ngay, trừ khi `only_new`. Chờ tối đa 300 giây, hết hạn trả `timed_out: true` |
| `get_node_notes`       | Đọc ghi chú của một node, hoặc liệt kê mọi node trong page hiện tại có ghi chú AI (`all_pages: true` để tìm mọi page)                                                                                                |

### Tạo layer

| Tool                                                 | Làm gì                                                                                                                                             |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_frame`, `create_rectangle`, `create_ellipse` | Vẽ hình, đặt vào `parent_id`. Nhận thêm `auto_layout`, `corner_radius`, `stroke`, `layout_sizing_*` và `children` để dựng cả cây trong một lần gọi |
| `create_line`                                        | Vẽ đường thẳng                                                                                                                                     |
| `create_text`                                        | Tạo text (có `max_width` để tự xuống dòng, `layout_sizing_*`)                                                                                      |
| `import_image`                                       | Đưa ảnh vào Figma làm fill                                                                                                                         |
| `clone_node`                                         | Nhân bản node                                                                                                                                      |

### Sửa layer

| Tool                                                           | Làm gì                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_characters`                                               | Đổi nội dung text                                                                                                                                                          |
| `set_fills`, `set_strokes`, `set_effects`, `set_corner_radius` | Màu, viền, đổ bóng/blur, bo góc                                                                                                                                            |
| `set_auto_layout`                                              | Auto-layout: hướng, khoảng cách, padding                                                                                                                                   |
| `move_nodes`, `resize_nodes`, `remove_nodes`                   | Di chuyển, đổi kích thước, xoá                                                                                                                                             |
| `group_nodes`, `ungroup_nodes`, `append_children`              | Gom nhóm, tách nhóm, đưa node vào container                                                                                                                                |
| `set_node_props`                                               | Thuộc tính layer: `name`, `opacity`, `rotation`, `visible`, `locked`, `clips_content`, `blend_mode`, `constraints`, `layout_sizing_horizontal/vertical` (FIXED, HUG, FILL) |
| `set_selection`                                                | Chọn node để người dùng thấy kết quả                                                                                                                                       |

### Gộp nhiều thao tác

| Tool    | Làm gì                                                                                                                                                                                                                                                                                                                                                                                |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `batch` | Chạy nhiều tool trong một lần gọi, theo thứ tự, dừng ở lỗi đầu tiên. Chuỗi `"$N.path"` trong `args` được thay bằng kết quả bước N (ví dụ `"$1.id"`). Trả kết quả từng bước đã chạy và bước lỗi (nếu có); các bước trước đó vẫn được áp dụng. Không dùng được trong batch: `batch`, `get_screenshot`, `download_assets`, `import_image`, `list_files`. Viết `$$1.99` để có chữ `$1.99` |

### Page

`create_page` (có thể chuyển sang luôn), `rename_page`, `set_current_page`. Các tool `create_*` luôn tạo vào page hiện tại.

### Prototype

| Tool            | Làm gì                                                                                                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_reactions` | Đặt tương tác cho layer: trigger (click, hover, press, drag, mouse enter/leave, sau N giây) → hành động (điều hướng, overlay, swap, back, close, mở URL), kèm transition (dissolve, smart animate, move/push/slide). Thay toàn bộ tương tác cũ. `get_design_context` kiểu css trả lại dưới tên `interactions` |

### Vector

`create_boolean` (union, subtract, intersect, exclude), `flatten_nodes`, `create_vector_from_svg` (đưa icon SVG của project vào Figma).

### Component

`create_component`, `get_local_components` (kèm property của component), `create_instance`, `swap_component`, `detach_instance`, và:

| Tool                      | Làm gì                                                                                                                        |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `create_component_set`    | Gộp các component thành component set có variant (đặt tên từng cái dạng `Size=Large` trước, dùng `set_node_props` để đổi tên) |
| `add_component_property`  | Thêm property BOOLEAN, TEXT hoặc INSTANCE_SWAP, trả về `key`                                                                  |
| `bind_component_property` | Gắn property vào layer trong component (hiện/ẩn, nội dung text, instance thay thế)                                            |
| `set_instance_properties` | Đổi giá trị property và chọn variant trên một instance                                                                        |

### Style

`get_local_styles`, `create_paint_style`, `create_text_style`, `create_effect_style`, `apply_style`

### Variables / design tokens

`get_variable_defs`, `create_variable_collection`, `add_variable_mode` (ví dụ dark mode), `create_variable`, `set_variable_value`, `set_bound_variable`, và:

| Tool            | Làm gì                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `export_tokens` | Ghi variables ra file trong project: `json` (mặc định), `css` (CSS custom properties) hoặc `tailwind` (khối `@theme` của Tailwind v4). Mode đầu tiên của mỗi collection nằm trong `:root` (hoặc `@theme`), các mode khác trong `[data-theme="<tên mode>"]`. Alias thành `var(--...)`. Tên `color/bg/primary` thành `--color-bg-primary`. Chạy lại là cập nhật. Chọn một collection bằng `collection`, đổi đường dẫn bằng `path` |
| `import_tokens` | Đọc file json (cùng định dạng `export_tokens`) rồi tạo hoặc cập nhật collection, mode, variable trong Figma. Chạy lại thì cập nhật tại chỗ. Giá trị `{tên}` thành alias                                                                                                                                                                                                                                                         |

Định dạng json: `{"collections": [{"name", "modes": [...], "variables": [{"name", "type": "COLOR|FLOAT|STRING|BOOLEAN", "values": {"<mode>": "#rrggbb" | số | chuỗi | true/false | "{biến khác}"}}]}]}`. Màu có độ trong suốt viết `#rrggbbaa`.

### FigJam và section

| Tool                                                          | Làm gì                                                                                                      |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `create_sticky`, `create_shape_with_text`, `create_connector` | Chỉ chạy trong file FigJam: sticky note, hình có chữ (hộp flowchart, thoi, database…), mũi tên nối hai node |
| `create_section`                                              | Tạo section (khung có tên trên canvas), chạy cả trong Figma và FigJam; đưa layer vào bằng `append_children` |

Plugin giờ khai báo `editorType: ["figma", "figjam"]` nên chạy được trong cả hai loại file. Figma Slides chưa hỗ trợ.

### Ghi chú trên node

| Tool            | Làm gì                                                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set_node_note` | Để lại ghi chú trên node: lưu cùng node và hiện thành annotation có tiền tố 🤖 (tắt bằng `annotate: false`). `note: ""` xoá ghi chú, chỉ xoá annotation do AI tạo, không đụng annotation của người |

### Hoàn tác

| Tool   | Làm gì                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `undo` | Hoàn tác thay đổi gần nhất của AI. Trước mỗi lệnh có sửa file, plugin tạo một mốc undo, nên một lệnh (hoặc một `batch`) là một bước. Chỉ lùi một bước |

Trong cửa sổ plugin có nút **Undo AI**, hiện sau khi AI sửa gì đó, bấm để hoàn tác bước vừa rồi.

### Xuất tài nguyên về project và đối chiếu với code

| Tool              | Làm gì                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `download_assets` | Xuất node thành SVG / PNG / JPG (scale 0.5–4x) và lưu vào thư mục project. Mặc định `assets/icons/<tên>.svg` hoặc `assets/images/<tên>.<đuôi>`; đường dẫn chỉ được nằm trong project                                                                                                                                                                                                                                            |
| `compare_images`  | So thiết kế với trang đã code: chụp frame Figma, thu ảnh chụp trang của bạn về cùng kích thước rồi báo % pixel khác nhau, các vùng lệch nhiều nhất (theo toạ độ frame, đơn vị px Figma) và ảnh diff (vùng khác tô đỏ, lưu ra file bằng `diff_path`). Ảnh chụp trang phải cùng vùng và cùng tỉ lệ khung hình với frame (lệch hơn 2% thì từ chối). `threshold` (mặc định 16/255 mỗi kênh màu) bỏ qua sai khác nhỏ do khử răng cưa |

Mô tả tool dặn AI chọn SVG cho icon/logo thuần vector, PNG scale 2 cho ảnh raster hoặc có blur/shadow, JPG chỉ cho ảnh lớn.

## Đọc design để ra code: `get_design_context` với `format: "css"`

Mỗi node trả về `css` với giá trị đã chuẩn hoá thay vì thuộc tính thô của Figma:

- **Kích thước:** px, hoặc `"fill"` / `"hug"` khi node nằm trong auto-layout. Node trong frame không auto-layout có `position: absolute` kèm `left`/`top`.
- **Layout:** `display: flex`, `flexDirection`, `gap`, `padding` (gộp "t r b l"), `justifyContent`, `alignItems`, `flexWrap`.
- **Giao diện:** màu hex hoặc `rgba()`, gradient (loại + stops), `border`, `borderRadius`, `boxShadow` (có inset), `filter`/`backdropFilter` cho blur, `opacity`, `transform: rotate`, `overflow`, `mixBlendMode`.
- **Text:** `characters`, `fontFamily`, `fontWeight` (số), `fontStyle`, `fontSize`, `lineHeight`, `letterSpacing`, `textAlign`, `textDecoration`, `textTransform`, `color`.
- **Tên token:** `tokens.variables` (variable đang gắn vào node) và `tokens.styles` (style đang dùng), để AI dùng đúng tên biến trong code thay vì chép giá trị. Instance có thêm `component` (tên component gốc).
- Layer ẩn có `hidden: true`. Không truyền `format` thì vẫn trả dạng thô như trước.

## Lỗi có gợi ý

Lỗi từ plugin nêu rõ tên, id và loại node, kèm bước nên làm tiếp. Ví dụ: `node "Hero" (12:34, GROUP) has no fills. Target a shape, frame or text node; ...`. Id không tồn tại thì nhắc dùng `get_selection` / `find_nodes`. Font thiếu thì nhắc `list_available_fonts`.

## Prompt có sẵn

- `design_workflow` (tham số `brief`): quy trình 7 bước để AI thiết kế một màn hình: xem file → tạo frame gốc → dựng bố cục bằng auto-layout → tô style → chụp màn hình kiểm tra → sửa → chọn kết quả và xuất asset.

## Chế độ chỉ đọc

Đặt biến môi trường `FIGMA_MCP_READONLY=1` khi chạy server thì chỉ các tool không sửa file Figma được đăng ký: đọc (`get_*`, `find_nodes`, `list_*`, `wait_for_selection`), `get_screenshot`, và các tool chỉ ghi file vào project (`download_assets`, `export_tokens`, `compare_images`). Prompt `design_workflow` cũng bị ẩn. Ví dụ với Claude CLI:

```
claude mcp add figma-console -e FIGMA_MCP_READONLY=1 -- npx -y figma-mcp-log@latest
```

## Cổng kết nối

Bridge mặc định nghe cổng 2000. Nếu cổng bị app khác chiếm, chạy server với `FIGMA_MCP_PORT=2001` (hoặc `--port 2001`), được chọn từ 2000 đến 2009. Cửa sổ plugin thử cả 10 cổng cùng lúc và nối vào cổng nào có server trả lời; khi không phải 2000 thì dòng trạng thái ghi `Connected · <file> (port 2003)`. Giới hạn 2000–2009 là do Figma chỉ cho plugin kết nối các địa chỉ khai báo trong `devAllowedDomains` của manifest; server in cảnh báo nếu bạn chọn cổng ngoài khoảng này.

## Nhiều file, nhiều project

- Mở plugin ở nhiều file Figma cùng lúc. Khi có hơn một file, mọi tool nhận thêm tham số `file` (tên file, không phân biệt hoa thường, hoặc file key).
- Mỗi project code chạy một session AI riêng, tất cả dùng chung một bridge. Asset xuất ra nằm đúng thư mục của project đang chạy.

## Cửa sổ plugin (UI)

- Chấm xanh/đỏ báo trạng thái kết nối, hiện tên file (`Connected · <file>`).
- Tự thử kết nối lại; bấm vào dòng trạng thái để thử lại ngay.
- **Danh sách "Selected"** theo dõi vùng chọn trực tiếp:
  - Frame: nút **Copy** lấy tên + link Figma, dán thẳng vào prompt.
  - Phần tử khác (vector, instance…): copy dạng **SVG**.
  - Có **Copy all**, bộ lọc theo loại (có lọc Instance), cửa sổ tự đổi chiều cao theo số dòng.
- **Dòng trạng thái AI** dưới ô kết nối: `Running: <lệnh>…` khi đang chạy, `Last: <lệnh> ✓/✗ · N commands` khi xong, và `last error: …` (chỉ lỗi gần nhất, rê chuột để xem đầy đủ).
- Nếu Figma không đưa `fileKey`, UI hỏi URL file một lần và nhớ theo từng file; nút **File URL** để đổi lại.

## Ghi chú kỹ thuật

- Manifest bật `enablePrivatePluginApi` (để lấy `fileKey`), chỉ cho phép kết nối `ws://localhost:2000`, không gọi mạng ngoài.
- Chỉ chạy trên **Figma Desktop**, vì app web không chạy được plugin development.
- Build: `make build` tạo `dist/plugin.zip` và `dist/figma-mcp` cho máy đang dùng. `make release` build cho macOS, Linux, Windows (amd64 và arm64) vào `dist/release/`, kèm `plugin.zip` và `SHA256SUMS`; số phiên bản lấy từ `npm/package.json`.
- Test: `make test` chạy Go (`go test ./...`) và test plugin bằng Figma giả trong `test/` (`plugin.test.js` cho tính năng mới, `core.test.js` cho các tool gốc, `ui.test.js` cho logic kết nối của cửa sổ plugin; `fake.js` là Figma giả dùng chung).

## Giới hạn / lưu ý

- Plugin phải **mở và giữ cửa sổ** trong từng file muốn AI sửa.
- Font chưa cài trên máy thì tạo text sẽ lỗi (thông báo lỗi có nêu tên font).
- Cổng 2000 cố định, cổng bị app khác chiếm thì bridge không lên được.
- Undo dựa vào `commitUndo`/`triggerUndo` của Figma; mình chưa thử trong Figma thật nên chưa chắc nó lùi đúng một lệnh trong mọi trường hợp. Chỉ lùi được một bước, các lệnh đọc không tạo mốc.
- Sự kiện từ Figma chưa được đẩy chủ động lên AI (MCP client hỗ trợ push không đều). `wait_for_selection` là cách thay thế.
- `export_tokens`: giá trị FLOAT mặc định thêm đơn vị `px` trong css/tailwind (dùng `float_unit: "none"` cho opacity, font-weight); BOOLEAN bị bỏ qua; hai variable cùng tên ở hai collection sẽ trùng tên biến CSS; variable từ thư viện ngoài (alias tới biến không có trong file) làm export báo lỗi.
- Tool FigJam, `create_vector_from_svg`, `set_reactions`, component property và annotation chạy theo API của Figma, mình mới thử với Figma giả nên chưa kiểm chứng trên Figma thật.
- `children` lồng nhau: cấp đầu có schema đầy đủ, các cấp sâu hơn là object tự do cùng dạng (schema generator của MCP SDK không nhận kiểu đệ quy). Plugin xử lý mọi độ sâu.
- Cổng bridge chỉ nằm trong 2000–2009 (xem phần cổng ở trên); cổng khác thì plugin không tìm thấy.
- Link repo, badge và link tải plugin trỏ về `vophuocthanh/figma-mcp-log`; đường dẫn module Go vẫn là `github.com/vophuocthanh/figma-mcp-console` (chỉ là tên nội bộ). Gói npm là `figma-mcp-log` (tài khoản `thanhdev2003`); gói `figma-mcp-console` trên npm là của repo gốc.
