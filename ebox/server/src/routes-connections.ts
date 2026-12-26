import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { BoxProblem } from './box.ts'
import { connection, connectionDesks, deskConnections, pauseConnection, setConnectionDesks, setWrites, SYSTEMS, teamConnections } from './connections.ts'
import type { Connection } from './connections.ts'
import { deviceById, isOnline } from './devices.ts'
import type { GatewayUser } from './gateway.ts'
import { keepsCandidates, mailboxStatus, secretKeyReady } from './mailbox.ts'
import { checkMcp, lookAtMcp, mcpView, saveMcp } from './mcp-connections.ts'
import { removeSystem, saveSystem, setSystemDesks, syncConnection } from './pmc/connection.ts'
import { ConnectProblem } from './pmc/connectors.ts'
import { isProductionDesk } from './pmc/desk.ts'
import { canWriteTo } from './pmc/purchase.ts'
import { getSpace, listSpaces, SpaceProblem } from './spaces.ts'

/** The connection center: every system the team has connected, how it is doing, and which desks use it. Admins only. */
export const connectionRoutes = new Hono<AuthEnv>()

const fits = (system: Connection['system'], spaceId: string) => system === 'mcp' || isProductionDesk(spaceId)

function view(user: GatewayUser, workspaceId: number) {
  const spaces = listSpaces(user).filter((space) => space.workspace_id === workspaceId)
  return {
    key_ready: secretKeyReady(),
    connections: teamConnections(workspaceId).map((item) => {
      const { settings, workspace_id: _workspace, ...rest } = item
      const computer = settings.via ? deviceById(settings.via) : undefined
      return { ...rest, computer: settings.via ? { name: computer?.name ?? '', online: computer !== undefined && isOnline(computer) } : null, family: SYSTEMS[item.system], can_write: canWriteTo(item.system) && !item.demo, settings: item.demo ? {} : item.system === 'mcp' ? mcpView(item) : settings, desks: connectionDesks(item.id) }
    }),
    // A mailbox belongs to its recruiting desk and is changed there.
    mailboxes: spaces.flatMap((space) => {
      if (!keepsCandidates(space.id)) return []
      const { mailbox, syncing } = mailboxStatus(space.id, true)
      return [{ desk: { id: space.id, name: space.name }, address: mailbox?.username ?? null, state: mailbox?.state ?? null, last_ok: mailbox?.last_sync ?? null, last_error: mailbox?.last_error ?? null, syncing }]
    }),
    desks: spaces.map((space) => ({ id: space.id, name: space.name, production: isProductionDesk(space.id) })),
  }
}
export type CenterView = ReturnType<typeof view>

type Call = { user: GatewayUser; workspaceId: number; body: Record<string, unknown>; item: () => Connection }
const handle = (work: (call: Call) => unknown) => async (c: Context<AuthEnv>) => {
  try {
    const user = c.get('user')
    const workspace = user.workspace
    if (!workspace || workspace.status !== 1 || workspace.role !== 'admin') throw new BoxProblem('only the team’s admins manage its connections', 403)
    const raw = c.req.method === 'GET' || c.req.method === 'DELETE' ? {} : ((await c.req.json().catch(() => null)) as unknown)
    const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
    const item = () => {
      const found = connection(c.req.param('id') ?? '')
      if (!found || found.workspace_id !== workspace.id) throw new BoxProblem('connection not found', 404)
      return found
    }
    const extra = await work({ user, workspaceId: workspace.id, body, item })
    return c.json({ success: true, data: extra ?? view(user, workspace.id) })
  } catch (error) {
    if (error instanceof BoxProblem) return c.json({ success: false, message: error.message }, error.status)
    if (error instanceof ConnectProblem) return c.json({ success: false, message: error.message, code: error.code }, 400)
    throw error
  }
}

/** What a desk reads from and whether it works, for everyone who can open the desk. */
connectionRoutes.get('/spaces/:id/connections', (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    return c.json({ success: true, data: deskConnections(space.id).map(({ id, system, name, demo, state, last_ok, last_error }) => ({ id, system, name, demo, state, last_ok, last_error })) })
  } catch (error) {
    if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
    throw error
  }
})

async function giveDesks(item: Connection, wanted: unknown) {
  const desks = Array.isArray(wanted) ? [...new Set(wanted.map(String))].filter((id) => fits(item.system, id)) : []
  if (item.system === 'mcp') setConnectionDesks(item.id, desks)
  else await setSystemDesks(item.id, desks)
}

connectionRoutes.get('/team/connections', handle(() => undefined))
connectionRoutes.post(
  '/team/connections/tools',
  handle(async ({ workspaceId, body }) => ({ tools: (await lookAtMcp(workspaceId, body)).map(({ schema: _schema, ...tool }) => tool) }))
)
connectionRoutes.post(
  '/team/connections',
  handle(async ({ user, workspaceId, body }) => {
    const id = body.system === 'mcp' ? await saveMcp(workspaceId, user.username, body) : await saveSystem(workspaceId, user, { ...body, id: body.id ? String(body.id) : undefined, name: String(body.name ?? ''), system: body.system })
    if (Array.isArray(body.desks)) await giveDesks(connection(id)!, body.desks)
  })
)
connectionRoutes.put(
  '/team/connections/:id/desks',
  handle(({ item, body }) => giveDesks(item(), body.desks))
)
connectionRoutes.post(
  '/team/connections/:id/pause',
  handle(({ item, body }) => pauseConnection(item().id, body.paused === true))
)
/** Lets planners send purchase requests to this ERP, or stops it. */
connectionRoutes.post(
  '/team/connections/:id/writes',
  handle(({ item, body }) => {
    const found = item()
    if (!canWriteTo(found.system) || found.demo) throw new BoxProblem('Ebox does not write to this system')
    const org = String(body.org ?? '').trim().slice(0, 60)
    if (body.on === true && found.system === 'kingdee' && !org) throw new BoxProblem('enter the number of the organisation that buys')
    setWrites(found.id, body.on === true ? { org } : null)
  })
)
connectionRoutes.post(
  '/team/connections/:id/check',
  handle(async ({ item }) => {
    const found = item()
    await (found.system === 'mcp' ? checkMcp(found.id) : syncConnection(found.id))
  })
)
connectionRoutes.delete(
  '/team/connections/:id',
  handle(({ item }) => removeSystem(item().id))
)
