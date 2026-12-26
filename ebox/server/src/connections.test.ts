import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-connections-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SECRET_KEY = randomBytes(32).toString('base64')
const spaces = await import('./spaces.ts')
const { sealSecret } = await import('./mailbox.ts')
const { db } = await import('./store.ts')
const connections = await import('./connections.ts')
const { connectionOf } = await import('./pmc/connection.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const admin = (workspace: number): User => ({ id: 1, username: 'u1', role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role: 'admin' } })
const desk = (workspace: number, name: string) => spaces.createSpace(admin(workspace), { name })
const erp = (workspace: number, secret = 's3cret') => ({ workspace_id: workspace, system: 'kingdee' as const, name: 'ERP', demo: false, settings: { url: 'https://erp.example.com/K3Cloud', account: 'A', user: 'U', app: 'P', source: '' }, by_name: 'u1', secret })

test('a desk’s own ERP connection becomes the team’s, with its secret still readable', () => {
  const [good, broken] = [desk(60, 'Good'), desk(60, 'Broken')]
  db().exec('CREATE TABLE pmc_connections (space_id TEXT PRIMARY KEY, workspace_id INTEGER, vendor TEXT, demo INTEGER, settings TEXT, secret TEXT, by_name TEXT, connected_at INTEGER, last_sync INTEGER, last_error TEXT)')
  const add = db().prepare('INSERT INTO pmc_connections VALUES (?, 60, ?, 0, ?, ?, ?, 5, 9, NULL)')
  add.run(good.id, 'kingdee', JSON.stringify(erp(60).settings), sealSecret('old secret', `pmc:${good.id}`), 'boss')
  add.run(broken.id, 'u8', '{}', sealSecret('x', 'pmc:another desk'), 'boss')

  connections.moveDeskSystems()
  connections.moveDeskSystems()

  const moved = connections.teamConnections(60)
  assert.equal(moved.length, 1, 'moved once')
  assert.equal(connections.connectionSecret(moved[0]!.id), 'old secret')
  assert.deepEqual(connections.connectionDesks(moved[0]!.id).map((item) => item.id), [good.id])
  assert.deepEqual([connectionOf(good.id)!.last_sync, moved[0]!.settings.app], [9, 'P'])
  assert.deepEqual(db().prepare('SELECT space_id FROM pmc_connections').all().map((row) => row.space_id), [broken.id], 'one that does not open is not lost')
})

test('a connection reaches only desks of its own team', () => {
  const [ours, second, theirs] = [desk(61, 'Ours'), desk(61, 'Second'), desk(62, 'Theirs')]
  const id = connections.saveConnection(erp(61))
  connections.setConnectionDesks(id, [ours.id, second.id, theirs.id])
  assert.deepEqual(connections.connectionDesks(id).map((item) => item.name), ['Ours', 'Second'])
  assert.equal(connectionOf(theirs.id), null)
  assert.equal(connectionOf(second.id)!.id, id)
})

test('changing settings without a new secret keeps the old one, and an error does not hide when it last worked', () => {
  const id = connections.saveConnection(erp(63, 'first'))
  connections.noteReading(id, 'auth')
  const failed = connections.connection(id)!
  assert.equal(failed.last_error, 'auth')
  assert.ok(failed.last_ok)
  connections.saveConnection({ ...erp(63, ''), id, name: 'Renamed' })
  assert.equal(connections.connectionSecret(id), 'first')
  assert.deepEqual([connections.connection(id)!.name, connections.connection(id)!.last_error], ['Renamed', null])
  assert.equal(JSON.stringify(connections.teamConnections(63)).includes('secret'), false)
})
