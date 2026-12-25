import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-media-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.INTERNAL_SERVICE_SECRET = 'test'
const { imageTools } = await import('./tools/media.ts')

type Tool = { name: string; execute: (input: unknown, api: unknown, context: unknown) => Promise<{ output: { text: string }[]; details: { assets: { name: string; label?: string }[] } }> }
const generate = (imageTools({ id: 't', user_id: 1 }) as unknown as Tool[]).find((tool) => tool.name === 'generate_image')!
const context = { abortSignal: new AbortController().signal }

test('options are drawn at the same time, and one that fails does not cost the others', async (t) => {
  const prompts: string[] = []
  let release = () => {}
  const allAsked = new Promise<void>((resolve) => (release = resolve))
  let id = 0
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    const path = String(url)
    if (path.endsWith('/tool-models')) return Response.json({ success: true, data: { image_model: 'gpt-image-test' } })
    if (path.endsWith('/images/generations')) {
      const { prompt } = JSON.parse(String(init!.body)) as { prompt: string }
      // Nobody is answered before all three have asked, so drawing one by one never ends.
      if (prompts.push(prompt) === 3) release()
      await allAsked
      if (prompt.includes('dark')) return Response.json({ error: { message: 'bad gateway' } }, { status: 502 })
      return Response.json({ data: [{ b64_json: Buffer.from('png').toString('base64') }] })
    }
    const file = (init!.body as FormData).get('file') as File
    return Response.json({ success: true, data: { id: ++id, url: `/a/${id}`, name: file.name, mime: 'image/png', kind: 'image' } })
  })
  const { output, details } = await generate.execute({ prompt: 'A poster', looks: ['light', 'dark', 'flat'].map((look) => ({ label: `${look} name`, look })) }, undefined, context)
  assert.ok(prompts.every((prompt) => prompt.startsWith('A poster')))
  assert.ok(prompts.every((prompt) => !prompt.includes('name')), 'the label is for people and never drawn')
  assert.deepEqual(details.assets.map((asset) => asset.label), ['light name', 'flat name'])
  assert.equal(new Set(details.assets.map((asset) => asset.name)).size, 2, 'edit_image finds a picture by its name')
  assert.match(output[0]!.text, /1 more could not be made/)
})
