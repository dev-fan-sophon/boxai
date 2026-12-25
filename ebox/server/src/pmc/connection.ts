import { BoxProblem } from '../box.ts'
import { checkHost, openSecret, sealSecret, secretKeyReady } from '../mailbox.ts'
import { workCalendar } from '../workdays.ts'
import { ConnectProblem, readSystem, SYSTEM_KINDS, VENDORS } from './connectors.ts'
import type { ConnectError, Fetch, Reading, Settings, Vendor } from './connectors.ts'
import { DEMO_CAPACITY, DEMO_SECRET, DEMO_SETTINGS, demoErp } from './demo-erp.ts'
import { currentLists, inTransaction, keepSnapshots, store as factoryStore } from './factory.ts'
import type { Kind } from './sheets.ts'

/** A production desk's link to the factory's ERP: read every fifteen minutes, never written to. */

const SYNC_EVERY_MS = 15 * 60_000
const FIRST_SYNC_DELAY_MS = 45_000

type Row = { space_id: string; workspace_id: number; vendor: Vendor; demo: number; settings: string; secret: string; by_name: string; connected_at: number; last_sync: number | null; last_error: ConnectError | null }

let ready = false
function store() {
  const database = factoryStore()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS pmc_connections (
      space_id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      vendor TEXT NOT NULL,
      demo INTEGER NOT NULL,
      settings TEXT NOT NULL,
      secret TEXT NOT NULL,
      by_name TEXT NOT NULL,
      connected_at INTEGER NOT NULL,
      last_sync INTEGER,
      last_error TEXT
    );
  `)
  ready = true
  return database
}

const rowOf = (spaceId: string) => store().prepare('SELECT * FROM pmc_connections WHERE space_id = ?').get(spaceId) as Row | undefined

export type Connection = { vendor: Vendor; demo: boolean; by_name: string; connected_at: number; last_sync: number | null; last_error: ConnectError | null; settings?: Settings }
/** Its settings, never the secret, for managers. */
export function connectionOf(spaceId: string, manager: boolean): Connection | null {
  const row = rowOf(spaceId)
  if (!row) return null
  const { vendor, by_name, connected_at, last_sync, last_error } = row
  return { vendor, demo: row.demo === 1, by_name, connected_at, last_sync, last_error, ...(manager && !row.demo ? { settings: JSON.parse(row.settings) as Settings } : {}) }
}

function readSettings(vendor: Vendor, input: Record<string, unknown>): Settings {
  const take = (key: keyof Settings, need: boolean) => {
    const value = String(input[key] ?? '').trim()
    if ((need && !value) || value.length > 300 || /[\u0000-\u001f]/.test(value)) throw new BoxProblem('fill in every field the system’s administrator gave you')
    return value
  }
  const settings = { url: vendor === 'kingdee' ? take('url', true) : '', account: take('account', true), user: take('user', true), app: take('app', true), source: vendor === 'u8' ? take('source', false) : '' }
  if (vendor === 'kingdee') {
    let url: URL
    try {
      url = new URL(settings.url)
    } catch {
      throw new BoxProblem('enter the system’s address, such as https://erp.example.com/K3Cloud')
    }
    if (url.protocol !== 'https:' || url.username || url.password) throw new BoxProblem('the system’s address starts with https://')
    settings.url = `${url.origin}${url.pathname.replace(/\/(html5\/?.*)?$/i, '')}`
  }
  return settings
}

/** The address is checked again on every read: a name can come to point elsewhere. */
async function read(row: Pick<Row, 'vendor' | 'demo' | 'workspace_id'>, settings: Settings, secret: string, fetcher?: Fetch): Promise<Reading> {
  if (row.demo) return readSystem(row.vendor, DEMO_SETTINGS, DEMO_SECRET, demoErp(row.vendor, workCalendar(row.workspace_id)))
  if (row.vendor === 'kingdee' && !fetcher) {
    await checkHost(new URL(settings.url).hostname).catch(() => {
      throw new ConnectProblem('address', 'the system’s address could not be reached from the internet')
    })
  }
  return readSystem(row.vendor, settings, secret, fetcher)
}

function keep(row: Pick<Row, 'space_id' | 'vendor' | 'demo' | 'by_name'>, reading: Reading) {
  const lists: { kind: Kind; rows: never; notes?: { skipped: string[] } }[] = SYSTEM_KINDS.map((kind) => ({ kind, rows: reading.rows[kind as keyof Reading['rows']] as never, ...(kind === 'bom' && reading.skipped.length > 0 ? { notes: { skipped: reading.skipped } } : {}) }))
  if (row.demo) lists.push({ kind: 'capacity', rows: DEMO_CAPACITY.map((item) => ({ ...item, name: '' })) as never })
  keepSnapshots(row.space_id, `${row.demo ? 'demo' : 'system'}:${row.vendor}`, row.by_name, lists)
}

export const usesDemo = (spaceId: string) => Object.values(currentLists(spaceId)).some((list) => list.source.startsWith('demo:'))

/** Takes the sample factory away with everything said about it, so nothing made up stays among real numbers. */
export function clearDemo(spaceId: string): void {
  if (!usesDemo(spaceId)) return
  inTransaction(() => {
    for (const table of ['pmc_snapshots', 'pmc_facts', 'pmc_moves', 'pmc_reports', 'pmc_releases']) store().prepare(`DELETE FROM ${table} WHERE space_id = ?`).run(spaceId)
    store().prepare('DELETE FROM pmc_connections WHERE space_id = ? AND demo = 1').run(spaceId)
  })
}

/** Reads the system once before saving, so a wrong account is never kept. */
export async function connectSystem(space: { id: string; workspace_id: number }, byName: string, input: Record<string, unknown>, fetcher?: Fetch): Promise<void> {
  const vendor = VENDORS.find((item) => item === input.vendor)
  if (!vendor) throw new BoxProblem('choose the system')
  const demo = input.demo === true
  if (demo && Object.keys(currentLists(space.id)).length > 0 && !usesDemo(space.id)) throw new BoxProblem('this desk already holds the factory’s own lists', 409)
  if (!demo && !secretKeyReady()) throw new BoxProblem('passwords cannot be stored safely on this server yet', 409)
  const settings = demo ? DEMO_SETTINGS : readSettings(vendor, input)
  const current = rowOf(space.id)
  let secret = demo ? '' : String(input.secret ?? '').trim()
  if (!demo && !secret) {
    const same = current && !current.demo && current.vendor === vendor && (JSON.parse(current.settings) as Settings).app === settings.app && (JSON.parse(current.settings) as Settings).url === settings.url
    if (!same) throw new BoxProblem('enter the app secret')
    secret = openSecret(current.secret, `pmc:${space.id}`)
  }
  const row = { space_id: space.id, workspace_id: space.workspace_id, vendor, demo: demo ? 1 : 0, by_name: byName }
  const reading = await read(row, settings, secret, fetcher)
  inTransaction(() => {
    clearDemo(space.id)
    const now = Date.now()
    store()
      .prepare('INSERT OR REPLACE INTO pmc_connections (space_id, workspace_id, vendor, demo, settings, secret, by_name, connected_at, last_sync, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(space.id, space.workspace_id, vendor, row.demo, JSON.stringify(settings), demo ? '' : sealSecret(secret, `pmc:${space.id}`), byName, now, now)
    keep(row, reading)
  })
}

export function disconnectSystem(spaceId: string): void {
  if (rowOf(spaceId)?.demo) clearDemo(spaceId)
  store().prepare('DELETE FROM pmc_connections WHERE space_id = ?').run(spaceId)
}

const running = new Map<string, Promise<void>>()
export function syncSystem(spaceId: string): Promise<void> {
  const busy = running.get(spaceId)
  if (busy) return busy
  const work = (async () => {
    const row = rowOf(spaceId)
    if (!row) return
    const still = () => rowOf(spaceId)?.connected_at === row.connected_at
    try {
      const reading = await read(row, JSON.parse(row.settings) as Settings, row.demo ? '' : openSecret(row.secret, `pmc:${spaceId}`))
      if (!still()) return
      inTransaction(() => {
        keep(row, reading)
        store().prepare('UPDATE pmc_connections SET last_sync = ?, last_error = NULL WHERE space_id = ?').run(Date.now(), spaceId)
      })
    } catch (error) {
      const code = error instanceof ConnectProblem ? error.code : 'failed'
      console.error(`ebox production sync failed (${code})`, error instanceof ConnectProblem ? '' : error)
      if (still()) store().prepare('UPDATE pmc_connections SET last_error = ? WHERE space_id = ?').run(code, spaceId)
    }
  })().finally(() => running.delete(spaceId))
  running.set(spaceId, work)
  return work
}

let sweeping = false
async function sweep(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    const rows = store().prepare('SELECT c.space_id FROM pmc_connections c JOIN spaces s ON s.id = c.space_id WHERE s.archived = 0').all() as { space_id: string }[]
    for (const row of rows) await syncSystem(row.space_id)
  } catch (error) {
    console.error('ebox production sweep failed:', error)
  } finally {
    sweeping = false
  }
}
export function startSystemPoller(): void {
  setTimeout(() => void sweep(), FIRST_SYNC_DELAY_MS).unref()
  setInterval(() => void sweep(), SYNC_EVERY_MS).unref()
}
