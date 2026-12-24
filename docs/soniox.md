# Soniox live interpretation

Connect to `wss://you-box.com/v1/soniox/realtime` with `Authorization: Bearer <BoxAI key>` after enabling the route. Browser clients can use the existing `realtime, openai-insecure-api-key.<BoxAI key>` WebSocket subprotocols. Never send a Soniox key from a client. The fixed model for routing, key permissions and billing is `soniox-stt-rt-v5`.

Send one JSON text frame within 10 seconds. Use `{}` for transcription alone. For translated captions, add `translation` and omit `voice`. For speech as well, select a Soniox `tts-rt-v2` voice:

```json
{
  "language_hints": ["vi", "zh"],
  "enable_speaker_diarization": true,
  "translation": {"type": "two_way", "language_a": "vi", "language_b": "zh"},
  "voice": "Daniel"
}
```

For one direction use `"translation": {"type": "one_way", "target_language": "vi"}`. Check [translation](https://soniox.com/docs/translation/supported-languages) and [voice](https://soniox.com/docs/tts/concepts/supported-languages) support separately.

1. Wait for `{"ready":true}`. Stream raw mono PCM16 little-endian at 16 kHz in binary frames, e.g. 3,200 bytes every 100 ms. Send silence during pauses. Maximum frame: 32,000 bytes. Stay within five seconds of real time and reconnect before one hour.
2. Each `tokens` array carries [Soniox captions](https://soniox.com/docs/stt/rt/real-time-translation). Append `is_final` tokens once and replace provisional text on each update. Separate original and translation by `translation_status`; `language` and `speaker` identify the language and speaker where available. Treat `<end>` and `<fin>` as boundaries.
3. Decode `audio` as base64 PCM16 little-endian, **24 kHz** mono. Queue chunks in order. `stream_id` and `language` identify the utterance. `audio_end` ends that utterance, not the session. Only confirmed translations are spoken.
4. Send an empty text frame to finish input. Keep reading until `{"finished":true}` so queued speech can play. On `{"error":"..."}` or disconnect, start a new session. Audio already relayed counts toward usage.

## Operator setup

Create a dedicated Custom channel (type 8), base URL `https://stt-rt.soniox.com`, with a server-side Soniox key authorized for both STT and TTS. Assign `soniox-stt-rt-v5` to the intended group, enable a model route to that channel and allow outbound WSS to `stt-rt.soniox.com` and `tts-rt.soniox.com`. Test with this socket, not chat completions.

Configure `ModelRatio` and an explicit positive `AudioCompletionRatio` for this model. `AudioRatio` defaults to 1. BoxAI measures input and spoken output separately, rounding each cumulative duration up to 120 ms units. At group ratio 1, one hour is 30,000 units: input costs `30000 × ModelRatio × AudioRatio` quota; output also multiplies by `AudioCompletionRatio`. Reservations grow in six-second blocks; settlement uses actual forwarded PCM, including on disconnect. No audio means a refund. This duration tariff is separate from [Soniox's invoice](https://soniox.com/pricing), which also accounts for text tokens.
