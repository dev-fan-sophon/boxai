import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.AGENT_DATA_DIR = mkdtempSync(join(tmpdir(), 'agent-store-'))
const store = await import('./store.ts')

test('a thread is visible only to the user who owns it', () => {
  const mine = store.createThread(7, 'mine', 'model-a')
  store.createThread(8, 'theirs', 'model-a')

  assert.equal(store.getThread(7, mine.id)?.title, 'mine')
  assert.equal(store.getThread(8, mine.id), undefined)
  assert.deepEqual(
    store.listThreads(8, 10).map((thread) => thread.title),
    ['theirs']
  )
})

test('deleted threads leave lists and lookups; running ones are found for recovery', () => {
  const running = store.createThread(9, 'running', 'model-a')
  const deleted = store.createThread(9, 'deleted', 'model-a')
  store.updateThread(running.id, { status: 'running' })
  store.updateThread(deleted.id, { status: 'running' })
  store.deleteThread(deleted.id)

  assert.equal(store.getThread(9, deleted.id), undefined)
  assert.deepEqual(
    store.listThreads(9, 10).map((thread) => thread.title),
    ['running']
  )
  const recovering = store.runningThreads().map((thread) => thread.id)
  assert.ok(recovering.includes(running.id))
  assert.ok(!recovering.includes(deleted.id))
})
