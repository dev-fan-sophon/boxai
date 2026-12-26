import { openSecret, sealSecret } from './mailbox.ts'
import { inTransaction } from './pmc/factory.ts'
import { db } from './store.ts'

/**
 * The systems a team has connected. An admin connects each one once; the desks
 * it is given to read from it and show how it is doing. A mailbox stays with
 * its recruiting desk (mailbox.ts), because what it has read belongs there.
 */

export const SYSTEMS = {
  kingdee: 'erp',
  u8: 'erp',
  sap_b1: 'erp',
  odoo: 'erp',
  misa: 'erp',
  blacklake: 'mes',
  xinheyun: 'mes',
  mcp: 'mcp',
} as const
export type System = keyof typeof SYSTEMS
export type Family = (typeof SYSTEMS)[System]
export const isSystem = (value: unknown): value is System => typeof value === 'string' && Object.hasOwn(SYSTEMS, value)

export type Connection = {
  id: string
  workspace_id: number
  system: System
  name: string
  demo: boolean
  settings: Record<string, string>
  state: 'active' | 'paused'
  /** An admin allows purchase requests to be written there; `org` is the organisation they are written for. Null: read only. */
  writes: { org: string } | null
  by_name: string
  connected_at: number
  /** The last time it answered; an error since then does not move it. */
  last_ok: number | null
  last_error: string | null
}
type Row = Omit<Connection, 'demo' | 'settings' | 'writes'> & { demo: number; settings: string; writes: string | null; secret: string }

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      system TEXT NOT NULL,
      name TEXT NOT NULL,
      demo INTEGER NOT NULL,
      settings TEXT NOT NULL,
      secret TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active',
      writes TEXT,
      by_name TEXT NOT NULL,
      connected_at INTEGER NOT NULL,
      last_ok INTEGER,
      last_error TEXT
    );
    CREATE INDEX IF NOT EXISTS connections_workspace ON connections (workspace_id);
    CREATE TABLE IF NOT EXISTS connection_desks (
      connection_id TEXT NOT NULL,
      space_id TEXT NOT NULL,
      PRIMARY KEY (connection_id, space_id)
    );
    CREATE INDEX IF NOT EXISTS connection_desks_space ON connection_desks (space_id);
  `)
  ready = true
  return database
}

const owner = (id: string) => `connection:${id}`
const read = ({ secret: _secret, ...row }: Row): Connection => ({ ...row, demo: row.demo === 1, settings: JSON.parse(row.settings) as Record<string, string>, writes: row.writes === null ? null : (JSON.parse(row.writes) as { org: string }) })
const rowOf = (id: string) => store().prepare('SELECT * FROM connections WHERE id = ?').get(id) as Row | undefined

export function connection(id: string): Connection | undefined {
  const row = rowOf(id)
  return row && read(row)
}

/** Its password or key, for the connector only: it never goes into an answer. */
export function connectionSecret(id: string): string {
  const row = rowOf(id)
  return row?.secret ? openSecret(row.secret, owner(id)) : ''
}

export function teamConnections(workspaceId: number): Connection[] {
  return (store().prepare('SELECT * FROM connections WHERE workspace_id = ? ORDER BY connected_at').all(workspaceId) as Row[]).map(read)
}

/** What a desk reads from. */
export function deskConnections(spaceId: string): Connection[] {
  return (
    store()
      .prepare('SELECT c.* FROM connections c JOIN connection_desks d ON d.connection_id = c.id JOIN spaces s ON s.id = d.space_id WHERE d.space_id = ? AND s.workspace_id = c.workspace_id ORDER BY c.connected_at')
      .all(spaceId) as Row[]
  ).map(read)
}

/** The live desks that read from it. */
export function connectionDesks(id: string): { id: string; name: string }[] {
  return store()
    .prepare('SELECT s.id, s.name FROM connection_desks d JOIN connections c ON c.id = d.connection_id JOIN spaces s ON s.id = d.space_id WHERE d.connection_id = ? AND s.workspace_id = c.workspace_id AND s.archived = 0 ORDER BY s.name')
    .all(id) as { id: string; name: string }[]
}

/** Keeps a connection that has just answered, new or changed. Without a new secret the stored one stays. */
export function saveConnection(input: Pick<Connection, 'workspace_id' | 'system' | 'name' | 'demo' | 'settings' | 'by_name'> & { id?: string; secret: string }): string {
  const id = input.id ?? crypto.randomUUID()
  const now = Date.now()
  const sealed = input.secret ? sealSecret(input.secret, owner(id)) : (rowOf(id)?.secret ?? '')
  store()
    .prepare(
      `INSERT INTO connections (id, workspace_id, system, name, demo, settings, secret, by_name, connected_at, last_ok) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, settings = excluded.settings, secret = excluded.secret, state = 'active', by_name = excluded.by_name, last_ok = excluded.last_ok, last_error = NULL`
    )
    .run(id, input.workspace_id, input.system, input.name, input.demo ? 1 : 0, JSON.stringify(input.settings), sealed, input.by_name, now, now)
  return id
}

/** Gives it to exactly these desks of its own team; any other ID is left out. */
export function setConnectionDesks(id: string, spaceIds: string[]): void {
  inTransaction(() => {
    store().prepare('DELETE FROM connection_desks WHERE connection_id = ?').run(id)
    const add = store().prepare('INSERT OR IGNORE INTO connection_desks (connection_id, space_id) SELECT c.id, s.id FROM connections c JOIN spaces s ON s.workspace_id = c.workspace_id WHERE c.id = ? AND s.id = ? AND s.archived = 0')
    for (const spaceId of spaceIds) add.run(id, spaceId)
  })
}

export function pauseConnection(id: string, paused: boolean): void {
  store().prepare('UPDATE connections SET state = ? WHERE id = ?').run(paused ? 'paused' : 'active', id)
}

export function setWrites(id: string, writes: { org: string } | null): void {
  store().prepare('UPDATE connections SET writes = ? WHERE id = ?').run(writes && JSON.stringify(writes), id)
}

/** How the last reading went: null when it answered. */
export function noteReading(id: string, error: string | null): void {
  if (error) store().prepare('UPDATE connections SET last_error = ? WHERE id = ?').run(error, id)
  else store().prepare('UPDATE connections SET last_ok = ?, last_error = NULL WHERE id = ?').run(Date.now(), id)
}

export function removeConnection(id: string): void {
  inTransaction(() => {
    store().prepare('DELETE FROM connection_desks WHERE connection_id = ?').run(id)
    store().prepare('DELETE FROM connections WHERE id = ?').run(id)
  })
}

/**
 * Production desks used to hold their own ERP connection. Each becomes the
 * team's, given to that desk, with its secret sealed to the new owner. One
 * whose secret does not open now stays where it is and is tried at the next start.
 */
export function moveDeskSystems(): void {
  const old = store().prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pmc_connections'").get()
  if (!old) return
  type Old = { space_id: string; workspace_id: number; vendor: 'kingdee' | 'u8'; demo: number; settings: string; secret: string; by_name: string; connected_at: number; last_sync: number | null; last_error: string | null }
  for (const row of store().prepare('SELECT * FROM pmc_connections').all() as Old[]) {
    const id = crypto.randomUUID()
    let secret = ''
    try {
      if (!row.demo) secret = sealSecret(openSecret(row.secret, `pmc:${row.space_id}`), owner(id))
    } catch (error) {
      console.error(`ebox could not move the system of desk ${row.space_id}:`, error instanceof Error ? error.message : error)
      continue
    }
    inTransaction(() => {
      store()
        .prepare('INSERT INTO connections (id, workspace_id, system, name, demo, settings, secret, by_name, connected_at, last_ok, last_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, row.workspace_id, row.vendor, '', row.demo, row.settings, secret, row.by_name, row.connected_at, row.last_sync, row.last_error)
      store().prepare('INSERT INTO connection_desks (connection_id, space_id) VALUES (?, ?)').run(id, row.space_id)
      store().prepare('DELETE FROM pmc_connections WHERE space_id = ?').run(row.space_id)
    })
  }
}
