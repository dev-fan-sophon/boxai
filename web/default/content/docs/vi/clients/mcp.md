---
title: BoxAI MCP
summary: Cung cấp cho mọi agent hỗ trợ MCP các công cụ tạo ảnh, video, giọng nói, nhạc, hiệu ứng âm thanh và chuyển giọng nói thành văn bản của BoxAI.
section: clients
order: 25
audience: [user, developer]
updated: 2026-12-07
status: published
---

BoxAI MCP là máy chủ MCP từ xa tại `https://you-box.com/mcp` (Streamable HTTP). Bạn chỉ cần thêm URL: máy chủ tuân theo đặc tả ủy quyền MCP (OAuth 2.1 với đăng ký client động và PKCE), nên lần đầu ứng dụng sẽ mở trang đăng nhập BoxAI trong trình duyệt. Khi bạn chấp thuận, một khóa tên `MCP · <ứng dụng>` được tạo trong [Khóa](/keys), nơi bạn có thể giới hạn hoặc thu hồi. Không cần sao chép khóa.

[Trang cài đặt](/mcp-server) có hướng dẫn cho Claude Code, Codex, Cursor, VS Code, Gemini CLI, Claude và các ứng dụng khác. [BoxAI Connect](/docs/clients/connect) tự thêm máy chủ này vào mọi agent sau khi bạn đăng nhập.

## Cài đặt nhanh

Claude Code:

```bash
claude mcp add --transport http --scope user boxai https://you-box.com/mcp
```

Sau đó gõ `/mcp`, chọn `boxai`, chọn **Authenticate** và chấp thuận trong trình duyệt.

Codex:

```bash
codex mcp add boxai --url https://you-box.com/mcp
codex mcp login boxai
```

Ứng dụng không hỗ trợ đăng nhập qua trình duyệt có thể gửi khóa API BoxAI trong header `Authorization: Bearer sk-…`.

## Công cụ

| Công cụ                 | Chức năng                                                                                                                     |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `list_media_models`     | Liệt kê các mô hình ảnh, video, giọng nói, nhạc, hiệu ứng âm thanh và phiên âm mà khóa được dùng, kèm mặc định. Miễn phí.     |
| `generate_image`        | Tạo ảnh từ văn bản, hoặc chỉnh sửa ảnh khi có URL `reference_images`.                                                         |
| `generate_video`        | Tạo video từ văn bản hoặc từ ảnh (`first_frame`, `last_frame`, `reference_images`). Chờ khoảng 100 giây rồi trả về `task_id`. |
| `get_task`              | Chờ tác vụ video và trả về liên kết. Miễn phí.                                                                                |
| `generate_speech`       | Chuyển văn bản thành giọng nói.                                                                                               |
| `generate_music`        | Tạo nhạc từ mô tả, 3–600 giây.                                                                                                |
| `generate_sound_effect` | Tạo hiệu ứng âm thanh ngắn.                                                                                                   |
| `transcribe_audio`      | Phiên âm từ URL âm thanh hoặc video công khai (tối đa 25 MB).                                                                 |
| `get_balance`           | Số dư còn lại và mức đã dùng. Miễn phí.                                                                                       |

## Kết quả

Mọi kết quả được lưu vào thư viện Studio. Công cụ trả về liên kết (`url`), `media_id` và `expires_at`, không bao giờ trả về dữ liệu tệp thô. Hãy yêu cầu agent tải về các tệp cần giữ trước khi liên kết hết hạn.

## Tính phí

Mỗi lần tạo được tính vào tài khoản của bạn theo giá API thông thường. Tác vụ video thất bại được hoàn tiền. Mỗi ứng dụng được chấp thuận có khóa riêng, nên bạn có thể đặt hạn mức hoặc thu hồi từng ứng dụng.
