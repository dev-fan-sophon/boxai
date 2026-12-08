---
title: BoxAI MCP
summary: Give any MCP-capable agent BoxAI image, video, speech, music, sound-effect and transcription tools.
section: clients
order: 25
audience: [user, developer]
updated: 2026-12-07
status: published
---

BoxAI MCP is a remote MCP server at `https://you-box.com/mcp` (Streamable HTTP). You add only the URL: the server follows the MCP authorization spec (OAuth 2.1 with dynamic client registration and PKCE), so your client opens a BoxAI sign-in in the browser the first time. Approving creates a key named `MCP · <app>` in [Keys](/keys), where you can limit or revoke it. No key is copied.

The [install page](/mcp-server) has setup for Claude Code, Codex, Cursor, VS Code, Gemini CLI, Claude and other clients. [BoxAI Connect](/docs/clients/connect) adds this server to every agent automatically after you sign in.

## Quick setup

Claude Code:

```bash
claude mcp add --transport http --scope user boxai https://you-box.com/mcp
```

Then type `/mcp`, pick `boxai`, choose **Authenticate** and approve in the browser.

Codex:

```bash
codex mcp add boxai --url https://you-box.com/mcp
codex mcp login boxai
```

A client without browser sign-in can send a BoxAI API key as `Authorization: Bearer sk-…` instead.

## Tools

| Tool                    | What it does                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `list_media_models`     | Lists the image, video, speech, music, sound-effect and transcription models your key can use, with defaults. Free.                   |
| `generate_image`        | Text-to-image, or image editing when `reference_images` URLs are given.                                                               |
| `generate_video`        | Text-to-video or image-to-video (`first_frame`, `last_frame`, `reference_images`). Waits about 100 seconds, then returns a `task_id`. |
| `get_task`              | Waits for a video task and returns its link. Free.                                                                                    |
| `generate_speech`       | Text-to-speech.                                                                                                                       |
| `generate_music`        | Music from a prompt, 3–600 seconds.                                                                                                   |
| `generate_sound_effect` | Short sound effects.                                                                                                                  |
| `transcribe_audio`      | Speech-to-text from a public audio or video URL (up to 25 MB).                                                                        |
| `get_balance`           | Remaining balance and usage. Free.                                                                                                    |

## Results

Every output is saved to your Studio library. Tools return a link (`url`), a `media_id` and `expires_at`, never raw file bytes. Ask your agent to download files it needs to keep after the link expires.

## Billing

Each generation is billed to your account at the regular API price. Failed video tasks are refunded. Each app you approve gets its own key, so you can set a quota or revoke one app without affecting the others.
