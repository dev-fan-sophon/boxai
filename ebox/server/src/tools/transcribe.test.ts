import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-transcribe-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.GATEWAY_BASE_URL = 'http://gateway.test'
const { addAttachment, attachmentContent } = await import('../attachments.ts')
const { setGlossary } = await import('../glossary.ts')
const { createSpace } = await import('../spaces.ts')
const { transcribeTool, timestamped } = await import('./transcribe.ts')

const person = { id: 1, username: 'lan', role: 1, group: 'default', workspace: { id: 40, name: 'T', short_name: 't', status: 1, role: 'admin' as const } }
type Output = { output: { text: string }[]; isError?: boolean }
const run = (tool: ReturnType<typeof transcribeTool>, input: Record<string, unknown>) =>
  tool.execute(input as never, undefined as never, { abortSignal: undefined } as never) as Promise<Output>

test('a meeting recording is accepted as an attachment and transcribed with timestamps and the team’s words', async (t) => {
  const recording = await addAttachment(person, new File([new Uint8Array(4096)], 'hop-giao-ban.m4a', { type: 'audio/x-m4a' }))
  assert.equal(recording.status, 'ready', 'a recording has no document text to wait for')
  const part = (await attachmentContent([recording]))[0]!
  assert.match(part.type === 'text' ? part.text : '', new RegExp(`file id ${recording.id}[\\s\\S]*transcribe_audio`), 'the agent learns how to read it')

  const space = createSpace(person, { name: 'Họp' })
  setGlossary(40, [{ forms: { vi: 'Giám đốc', zh: '总监' } }, { forms: { vi: 'Phiếu chi' } }])
  let sent: FormData | undefined
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: { body: FormData }) => {
    assert.equal(url, 'http://gateway.test/v1/audio/transcriptions')
    sent = init.body
    return Response.json({ text: 'x', language: 'vietnamese', duration: 3725, segments: [{ start: 0, text: ' Chào mọi người.' }, { start: 3724.6, text: 'Giám đốc duyệt phiếu chi.' }] })
  })
  const result = await run(transcribeTool(1, { spaceId: space.id }), { file: recording.id, language: 'vi' })
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(sent?.get('model'), 'whisper-1')
  assert.equal(sent?.get('response_format'), 'verbose_json')
  assert.equal(sent?.get('prompt'), 'Giám đốc, 总监, Phiếu chi')
  assert.equal(sent?.get('language'), 'vi')
  assert.equal((sent?.get('file') as File).name, 'hop-giao-ban.m4a')
  assert.match(result.output[0]!.text, /\[00:00\] Chào mọi người\.\n\[01:02:04\] Giám đốc duyệt phiếu chi\./)

  // Someone else's attachment, or a file that is not a recording, is refused without a billed call.
  const other = await transcribeTool(2).execute({ file: recording.id } as never, undefined as never, {} as never) as Output
  assert.equal(other.isError, true)
  const note = await addAttachment(person, new File(['notes'], 'notes.txt', { type: 'text/plain' }))
  assert.equal((await run(transcribeTool(1), { file: note.id })).isError, true)
  assert.equal(fetch.mock.callCount(), 1)
})

test('a model without segments gives its text as it is', () => {
  assert.equal(timestamped({ text: ' Xin chào ' }), 'Xin chào')
})
