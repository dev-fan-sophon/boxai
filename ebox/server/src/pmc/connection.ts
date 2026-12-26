import { BoxProblem } from '../box.ts'
import { connection, connectionDesks, connectionSecret, deskConnections, noteReading, removeConnection, saveConnection, setConnectionDesks, SYSTEMS } from '../connections.ts'
import type { Connection as TeamConnection } from '../connections.ts'
import { deviceById } from '../devices.ts'
import { secretKeyReady } from '../mailbox.ts'
import { checkMcp } from '../mcp-connections.ts'
import { db } from '../store.ts'
import { workCalendar } from '../workdays.ts'
import { ConnectProblem, readSystem, SYSTEM_KINDS, VENDORS } from './connectors.ts'
import type { ConnectError, Fetch, Reading, Settings, Vendor } from './connectors.ts'
import { DEMO_CAPACITY, DEMO_SECRET, DEMO_SETTINGS, DEMO_VENDORS, demoArrivals, demoErp, demoMes } from './demo-erp.ts'
import { addArrivals, currentLists, inTransaction, keepSnapshots, store as factoryStore, today } from './factory.ts'
import { MES_VENDORS, readOutput } from './mes.ts'
import type { MesVendor, Output } from './mes.ts'
import { dropOutput, hasOutput, keepOutput, KEEP_DAYS, mesOf } from './output.ts'
import { askToAllow, wayTo } from './onsite.ts'
import type { Kind } from './sheets.ts'

/**
 * The factory's own systems among the team's connections: the ERP that says
 * what to make, and the MES that says what was made. Read every fifteen
 * minutes; one reading serves every desk the system is given to.
 */

const SYNC_EVERY_MS = 15 * 60_000
const FIRST_SYNC_DELAY_MS = 45_000

export type FactorySystem = Vendor | MesVendor
type Factory = TeamConnection & { system: FactorySystem }
const FACTORY_SYSTEMS: readonly FactorySystem[] = [...VENDORS, ...MES_VENDORS]
export const factorySystem = (value: unknown) => FACTORY_SYSTEMS.find((item) => item === value)
const isFactory = (item: TeamConnection | undefined): item is Factory => item !== undefined && factorySystem(item.system) !== undefined
const isMes = (system: FactorySystem): system is MesVendor => MES_VENDORS.some((item) => item === system)
const settingsOf = (item: Factory) => item.settings as Settings
const erpOf = (spaceId: string) => deskConnections(spaceId).find((item) => SYSTEMS[item.system] === 'erp') as (TeamConnection & { system: Vendor }) | undefined

export type Connection = { id: string; vendor: FactorySystem; name: string; demo: boolean; state: 'active' | 'paused'; by_name: string; connected_at: number; last_sync: number | null; last_error: ConnectError | null }
/** What a desk shows of the systems it reads; settings never leave the connection center. */
const shown = (item: TeamConnection): Connection => ({ id: item.id, vendor: item.system as FactorySystem, name: item.name, demo: item.demo, state: item.state, by_name: item.by_name, connected_at: item.connected_at, last_sync: item.last_ok, last_error: item.last_error as ConnectError | null })
export function connectionOf(spaceId: string): Connection | null {
  const erp = erpOf(spaceId)
  return erp ? shown(erp) : null
}
export function mesConnectionOf(spaceId: string): Connection | null {
  const mes = mesOf(spaceId)
  return mes ? shown(mes) : null
}

/** What each system's administrator hands over. Yonyou and MISA are reached at one address for everyone. */
const FIELDS: Record<FactorySystem, Partial<Record<keyof Settings, 'need' | 'may'>>> = {
  kingdee: { url: 'need', account: 'need', user: 'need', app: 'need' },
  u8: { account: 'need', user: 'need', app: 'need', source: 'may' },
  sap_b1: { url: 'need', account: 'need', user: 'need' },
  odoo: { url: 'need', account: 'may' },
  misa: { account: 'need', app: 'need' },
  // Blacklake numbers its factories; Xinheyun's key already belongs to one.
  blacklake: { app: 'need', account: 'need' },
  xinheyun: { app: 'need' },
}
/** The part of a pasted address that is the page someone was looking at, not the system. */
const PAGE: Partial<Record<FactorySystem, RegExp>> = { kingdee: /\/(html5\/?.*)?$/i, sap_b1: /\/(b1s\/?.*)?$/i, odoo: /\/((odoo|web)(\/.*)?)?$/i }

function readSettings(vendor: FactorySystem, input: Record<string, unknown>): Settings {
  const fields = FIELDS[vendor]
  const take = (key: keyof Settings) => {
    if (!fields[key]) return ''
    const value = String(input[key] ?? '').trim()
    if ((fields[key] === 'need' && !value) || value.length > 300 || /[\u0000-\u001f]/.test(value)) throw new BoxProblem('fill in every field the system’s administrator gave you')
    return value
  }
  const settings: Settings = { url: take('url'), account: take('account'), user: take('user'), app: take('app'), source: take('source') }
  if (fields.url && input.via) settings.via = String(input.via)
  if (fields.url) {
    let url: URL
    try {
      url = new URL(settings.url)
    } catch {
      throw new BoxProblem('enter the system’s address, such as https://erp.example.com/K3Cloud')
    }
    // Inside the company's network many systems answer without encryption; over the internet none may.
    const plain = settings.via && url.protocol === 'http:'
    if ((url.protocol !== 'https:' && !plain) || url.username || url.password) throw new BoxProblem('the system’s address starts with https://')
    settings.url = `${url.origin}${url.pathname.replace(PAGE[vendor]!, '')}`
  }
  return settings
}

type Source = { system: FactorySystem; demo: boolean; workspace_id: number }
type Found = { reading: Reading } | { output: Output[]; days: { from: string; to: string } }
const FIRST_DAYS = 14
async function read(source: Source, settings: Settings, secret: string, days: number, fetcher?: Fetch): Promise<Found> {
  const { system, demo } = source
  const calendar = () => workCalendar(source.workspace_id)
  if (isMes(system)) {
    const span = { from: today(Date.now() - (days - 1) * 86_400_000), to: today() }
    const output = await (demo ? readOutput('blacklake', { app: 'demo', factory: '1' }, DEMO_SECRET, span, demoMes(calendar())) : readOutput(system, { app: settings.app, factory: settings.account }, secret, span, fetcher))
    return { output, days: span }
  }
  const sample = DEMO_VENDORS.find((vendor) => vendor === system)
  if (demo && sample) return { reading: await readSystem(sample, DEMO_SETTINGS, DEMO_SECRET, demoErp(sample, calendar())) }
  return { reading: await readSystem(system, settings, secret, fetcher ?? (await wayTo(settings))) }
}

function keepFound(id: string, source: Source, byName: string, found: Found) {
  if ('output' in found) keepOutput(id, found.days, found.output, today(Date.now() - KEEP_DAYS * 86_400_000))
  else for (const desk of connectionDesks(id)) keep(desk.id, source, byName, found.reading)
}

function keep(spaceId: string, source: Source, byName: string, reading: Reading) {
  const lists: { kind: Kind; rows: never; notes?: { skipped: string[] } }[] = SYSTEM_KINDS.flatMap((kind) => {
    const rows = reading.rows[kind as keyof Reading['rows']]
    return rows ? [{ kind, rows: rows as never, ...(kind === 'bom' && reading.skipped.length > 0 ? { notes: { skipped: reading.skipped } } : {}) }] : []
  })
  if (source.demo) lists.push({ kind: 'capacity', rows: DEMO_CAPACITY.map((item) => ({ ...item, name: '' })) as never })
  keepSnapshots(spaceId, `${source.demo ? 'demo' : 'system'}:${source.system}`, byName, lists)
}

export const usesDemo = (spaceId: string) => Object.values(currentLists(spaceId)).some((list) => list.source.startsWith('demo:'))

/** Takes the sample factory away with everything said about it, so nothing made up stays among real numbers. */
export function clearDemo(spaceId: string): void {
  if (!usesDemo(spaceId)) return
  inTransaction(() => {
    for (const table of ['pmc_arrivals', 'pmc_requests', 'pmc_snapshots', 'pmc_facts', 'pmc_moves', 'pmc_reports', 'pmc_releases']) factoryStore().prepare(`DELETE FROM ${table} WHERE space_id = ?`).run(spaceId)
    for (const item of deskConnections(spaceId)) if (item.demo) removeSystem(item.id)
  })
}

/** Forgets a system with everything only it said. What desks took in from it stays until a newer list comes. */
export function removeSystem(id: string): void {
  dropOutput(id)
  removeConnection(id)
}

/** The desk reads from this one, and from no other of its kind. Sample numbers never stay beside real ones. */
function giveTo(id: string, spaceId: string): void {
  const given = connection(id)!
  if (!given.demo) clearDemo(spaceId)
  for (const other of deskConnections(spaceId)) if (other.id !== id && SYSTEMS[other.system] === SYSTEMS[given.system]) leave(other.id, spaceId)
  setConnectionDesks(id, [...connectionDesks(id).map((desk) => desk.id), spaceId])
}
const leave = (id: string, spaceId: string) => setConnectionDesks(id, connectionDesks(id).map((desk) => desk.id).filter((other) => other !== spaceId))

export type NewSystem = { id?: string; system: unknown; name?: string; secret?: unknown; [setting: string]: unknown }
/** What the person at the computer is asked about, when the team gave it no name. */
const ONSITE_NAMES: Partial<Record<FactorySystem, string>> = { kingdee: 'Kingdee K3 Cloud', sap_b1: 'SAP Business One', odoo: 'Odoo' }

/** Connects a system for the team, or changes one, after reading it once: a wrong account is never kept. */
export async function saveSystem(workspaceId: number, by: { id: number; username: string }, input: NewSystem, fetcher?: Fetch): Promise<string> {
  const system = factorySystem(input.system)
  if (!system) throw new BoxProblem('choose the system')
  const current = input.id ? connection(input.id) : undefined
  if (input.id && (!isFactory(current) || current.workspace_id !== workspaceId || current.demo || current.system !== system)) throw new BoxProblem('connection not found', 404)
  if (!secretKeyReady()) throw new BoxProblem('passwords cannot be stored safely on this server yet', 409)
  const settings = readSettings(system, input)
  const given = String(input.secret ?? '').trim()
  if (given.length > 2000) throw new BoxProblem('the secret is too long')
  // A stored secret is never sent to another address, account, or app.
  if (!given && (!current || JSON.stringify(current.settings) !== JSON.stringify(settings))) throw new BoxProblem('enter the app secret')
  if (settings.via && settings.via !== current?.settings.via && deviceById(settings.via)?.user_id !== by.id) throw new BoxProblem('choose one of your own computers')
  const name = String(input.name ?? current?.name ?? '').trim().slice(0, 60)
  if (settings.via && !fetcher) await askToAllow(settings.via, settings.url, name || ONSITE_NAMES[system] || system)
  const source = { system, demo: false, workspace_id: workspaceId }
  const found = await read(source, settings, given || connectionSecret(current!.id), FIRST_DAYS, fetcher)
  return inTransaction(() => {
    const id = saveConnection({ id: current?.id, workspace_id: workspaceId, system, name, demo: false, settings, by_name: by.username, secret: given })
    keepFound(id, source, by.username, found)
    return id
  })
}

/** Which desks read from it. One newly given it is filled at once. */
export async function setSystemDesks(id: string, spaceIds: string[], fetcher?: Fetch): Promise<void> {
  const before = new Set(connectionDesks(id).map((desk) => desk.id))
  inTransaction(() => {
    for (const desk of before) if (!spaceIds.includes(desk)) leave(id, desk)
    for (const desk of spaceIds) if (!before.has(desk)) giveTo(id, desk)
  })
  if (spaceIds.some((desk) => !before.has(desk))) await syncConnection(id, fetcher)
}

/** Puts the made-up factory, or its MES, behind a desk. */
export async function connectSample(space: { id: string; workspace_id: number }, byName: string, wanted: unknown): Promise<void> {
  const system = [...DEMO_VENDORS, 'blacklake' as const].find((item) => item === wanted)
  if (!system) throw new BoxProblem('there is no sample factory for this system')
  if (isMes(system) ? !usesDemo(space.id) : Object.keys(currentLists(space.id)).length > 0 && !usesDemo(space.id)) throw new BoxProblem('this desk already holds the factory’s own lists', 409)
  const source = { system, demo: true, workspace_id: space.workspace_id }
  const found = await read(source, DEMO_SETTINGS, '', FIRST_DAYS)
  inTransaction(() => {
    if (!isMes(system)) clearDemo(space.id)
    const id = saveConnection({ workspace_id: space.workspace_id, system, name: '', demo: true, settings: DEMO_SETTINGS, by_name: byName, secret: '' })
    giveTo(id, space.id)
    keepFound(id, source, byName, found)
    if (!isMes(system)) addArrivals(space.id, demoArrivals(workCalendar(space.workspace_id)))
  })
}

/** The desk no longer reads from it; the connection stays the team's for other desks. */
export function detachSystem(spaceId: string, family: 'erp' | 'mes'): void {
  if (family === 'erp') clearDemo(spaceId)
  const item = family === 'erp' ? erpOf(spaceId) : mesOf(spaceId)
  if (item?.demo) removeSystem(item.id)
  else if (item) leave(item.id, spaceId)
}

const running = new Map<string, Promise<void>>()
export function syncConnection(id: string, fetcher?: Fetch): Promise<void> {
  const busy = running.get(id)
  if (busy) return busy
  const work = (async () => {
    const item = connection(id)
    if (!isFactory(item) || item.state !== 'active') return
    // Changed, paused, or removed while it was being read: what was read is no longer what it holds.
    const still = () => {
      const now = connection(id)
      return now?.state === 'active' && JSON.stringify(now.settings) === JSON.stringify(item.settings)
    }
    try {
      // Yesterday's records are still being corrected today.
      const found = await read(item, settingsOf(item), item.demo ? '' : connectionSecret(id), hasOutput(id) ? 3 : FIRST_DAYS, fetcher)
      if (!still()) return
      inTransaction(() => {
        keepFound(id, item, item.by_name, found)
        noteReading(id, null)
      })
    } catch (error) {
      const code = error instanceof ConnectProblem ? error.code : 'failed'
      console.error(`ebox production sync failed (${code})`, error instanceof ConnectProblem ? '' : error)
      if (still()) noteReading(id, code)
    }
  })().finally(() => running.delete(id))
  running.set(id, work)
  return work
}
/** Reads everything the desk uses now. */
export async function syncSystem(spaceId: string): Promise<void> {
  await Promise.all(deskConnections(spaceId).filter(isFactory).map((item) => syncConnection(item.id)))
}

let sweeping = false
async function sweep(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    const rows = db()
      .prepare("SELECT DISTINCT c.id, c.system FROM connections c JOIN connection_desks d ON d.connection_id = c.id JOIN spaces s ON s.id = d.space_id WHERE s.archived = 0 AND c.state = 'active'")
      .all() as { id: string; system: keyof typeof SYSTEMS }[]
    for (const row of rows) await (SYSTEMS[row.system] === 'mcp' ? checkMcp(row.id) : syncConnection(row.id))
  } catch (error) {
    console.error('ebox connection sweep failed:', error)
  } finally {
    sweeping = false
  }
}
export function startSystemPoller(): void {
  setTimeout(() => void sweep(), FIRST_SYNC_DELAY_MS).unref()
  setInterval(() => void sweep(), SYNC_EVERY_MS).unref()
}
