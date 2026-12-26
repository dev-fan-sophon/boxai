import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-onsite-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SECRET_KEY = randomBytes(32).toString('base64')
const devices = await import('../devices.ts')
const { connection, connectionDesks } = await import('../connections.ts')
const { createSpace } = await import('../spaces.ts')
const { db } = await import('../store.ts')
const { workCalendar } = await import('../workdays.ts')
const { saveSystem, setSystemDesks, syncConnection } = await import('./connection.ts')
const { DEMO_SECRET, DEMO_SETTINGS, demoErp } = await import('./demo-erp.ts')
const { currentLists } = await import('./factory.ts')

type User = Parameters<typeof createSpace>[0]
const admin: User = { id: 1, username: 'u1', role: 1, group: 'default', workspace: { id: 70, name: 'T', short_name: 't', status: 1, role: 'admin' } }
const pair = (userId: number) => devices.claimPairing(devices.createPairing(userId).code, 'Office PC', 'windows')!.device

/** Connect on a computer beside the ERP: it allows what `allow` says and passes requests on. */
function connect(deviceId: string, options: { allow: boolean }) {
  const erp = demoErp('kingdee', workCalendar(70))
  const seen: string[] = []
  let on = true
  const loop = (async () => {
    while (on) {
      const command = await devices.nextCommand(deviceId, 20)
      if (!command) continue
      seen.push(command.action)
      if (command.action === 'system_allow') {
        devices.deliverResult(deviceId, command.id, options.allow ? { ok: true } : { ok: false, denied: true })
        continue
      }
      if (command.action !== 'system_request') continue
      const { url, method, headers, body } = command.args as { url: string; method: string; headers: Record<string, string>; body: string }
      const answer = await erp(url.replace('http://192.168.1.9', 'https://demo.invalid'), { method, headers, body })
      devices.deliverResult(deviceId, command.id, { ok: true, status: answer.status, cookies: answer.headers.getSetCookie(), body_base64: Buffer.from(await answer.arrayBuffer()).toString('base64') })
    }
  })()
  return { seen, stop: () => ((on = false), loop) }
}
const input = (via: string) => ({ ...DEMO_SETTINGS, system: 'kingdee', url: 'http://192.168.1.9/K3Cloud', secret: DEMO_SECRET, via })

test('an ERP inside the company is read through a computer there, and nothing sent to it is recorded', async () => {
  const device = pair(1)
  const desk = createSpace(admin, { name: 'Plan' })
  const computer = connect(device.id, { allow: true })
  const id = await saveSystem(70, { id: 1, username: 'u1' }, input(device.id))
  await setSystemDesks(id, [desk.id])
  assert.equal(computer.seen[0], 'system_allow')
  assert.deepEqual(connectionDesks(id).map((item) => item.id), [desk.id])
  assert.ok(currentLists(desk.id).orders!.rows.length > 0)
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM computer_actions').get() as { n: number }).n, 0)

  // The computer's Stop ends agents' tasks, not readings; switched off, it is named as the reason.
  await computer.stop()
  devices.timeouts.pickup = 20
  await syncConnection(id)
  assert.equal(connection(id)!.last_error, 'computer')
  devices.timeouts.pickup = devices.PICKUP_MS
  devices.revokeDevice(1, device.id)
  await syncConnection(id)
  assert.equal(connection(id)!.last_error, 'computer')
})

test('it needs the yes of the computer’s person, and only one’s own computer can be chosen', async () => {
  const [mine, theirs] = [pair(1), pair(2)]
  const computer = connect(mine.id, { allow: false })
  await assert.rejects(saveSystem(70, { id: 1, username: 'u1' }, input(mine.id)), (error: { code?: string }) => error.code === 'permission')
  await assert.rejects(saveSystem(70, { id: 1, username: 'u1' }, input(theirs.id)), /your own computers/)
  assert.equal(computer.seen.includes('system_request'), false, 'nothing is asked of the system before the yes')
  await computer.stop()
  // Without a computer, an address that is not encrypted is refused.
  await assert.rejects(saveSystem(70, { id: 1, username: 'u1' }, input('')), /https/)
})
