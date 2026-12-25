import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-title-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.INTERNAL_SERVICE_SECRET = 'test'
process.env.EBOX_SMALL_MODEL = 'small'
process.env.EBOX_SMALL_MODEL_BACKUP = 'backup'
const { nameThread } = await import('./title.ts')
const { askForJson } = await import('./small-model.ts')
const { createThread, getThread } = await import('./store.ts')

test('a conversation still gets its short name when the first model fails', async (t) => {
  const asked: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const body = url instanceof Request ? await url.text() : String(init!.body)
    const { model } = JSON.parse(body) as { model: string }
    asked.push(model)
    if (model === 'small') return Response.json({ error: { message: 'refused' } }, { status: 400 })
    const chunk = { id: 'c', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', content: '“包装工招聘海报”' }, finish_reason: 'stop' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  })
  const request = '做一张竖版招聘海报，带公司名称和 Logo。岗位：包装工 20 名'
  const thread = createThread(1, request, 'large')
  await nameThread(thread, request)
  assert.deepEqual(asked, ['small', 'backup'])
  assert.equal(getThread(1, thread.id)?.title, '包装工招聘海报')
})

test('a question that needs JSON goes to the backup when the first answer has none', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, init?: RequestInit) => {
    const { model } = JSON.parse(url instanceof Request ? await url.text() : String(init!.body)) as { model: string }
    const content = model === 'small' ? 'Sorry, {not sure}.' : '```json\n{"todos":[]}\n```'
    const chunk = { id: 'c', object: 'chat.completion.chunk', created: 1, model, choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }] }
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
  })
  assert.match(await askForJson(1, 'system', 'message'), /"todos":\[\]/)
})
