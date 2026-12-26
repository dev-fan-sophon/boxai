import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { BoxProblem } from './box.ts'
import { connectionOf, connectSample, detachSystem, mesConnectionOf, syncSystem } from './pmc/connection.ts'
import { ConnectProblem } from './pmc/connectors.ts'
import { chooseOption, deskView, draftLetter, findSequence, importLists, isProductionDesk, publish, report, rights, setRushRule, settle, takeRush, takeSequence, tryRush } from './pmc/desk.ts'
import { answer } from './pmc/factory.ts'
import { purchaseRequests, requestPurchase, settleRequest } from './pmc/purchase.ts'
import { getSpaceFile } from './space-files.ts'
import { getSpace, SpaceProblem } from './spaces.ts'

/** The production desk: its plan, the lists behind it, the choices people make, and what the lines report. Mounted on the authenticated /ebox-api app. */
export const productionRoutes = new Hono<AuthEnv>()

function failure(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof BoxProblem) return c.json({ success: false, message: error.message }, error.status)
  if (error instanceof ConnectProblem) return c.json({ success: false, message: error.message, code: error.code }, 400)
  throw error
}

type Call = { c: Context<AuthEnv>; user: AuthEnv['Variables']['user']; space: ReturnType<typeof getSpace>; body: Record<string, unknown> }
/** Every change answers with the page as it is afterwards, so the screen never shows a plan from before it. */
const page = ({ user, space }: Call) => ({ ...deskView(user, space), connection: connectionOf(space.id), mes: mesConnectionOf(space.id), purchase: purchaseRequests(space.id), can_connect: user.workspace?.id === space.workspace_id && user.workspace.role === 'admin' })
const handle = (work: (call: Call) => unknown) => async (c: Context<AuthEnv>) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id') ?? '')
    if (!isProductionDesk(space.id)) throw new BoxProblem('this desk keeps no production plan', 404)
    const body = c.req.method === 'GET' ? {} : (((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>)
    const call = { c, user, space, body }
    const extra = await work(call)
    return c.json({ success: true, data: extra === undefined ? page(call) : extra })
  } catch (error) {
    return failure(c, error)
  }
}
function planner({ user, space }: Call) {
  if (!rights(user, space).plan) throw new BoxProblem('only a planner decides this', 403)
}
function manager({ user, space }: Call) {
  if (!rights(user, space).manage) throw new BoxProblem('only the Space’s managers connect a system', 403)
}

productionRoutes.get('/spaces/:id/production', handle(() => undefined))

productionRoutes.post(
  '/spaces/:id/production/lists',
  handle(async (call) => {
    const file = getSpaceFile(call.space.id, String(call.body.file_id ?? ''))
    if (!file) throw new BoxProblem('file not found', 404)
    await importLists(call.user, call.space, file.path)
  })
)
productionRoutes.post(
  '/spaces/:id/production/answers',
  handle((call) => {
    planner(call)
    answer(call.space, String(call.body.key ?? ''), call.body.value, call.user.username)
  })
)
/** Tries the desk on the made-up factory. The team's own systems are connected in the connection center. */
productionRoutes.post(
  '/spaces/:id/production/connection',
  handle(async (call) => {
    manager(call)
    await connectSample(call.space, call.user.username, call.body.vendor)
  })
)
productionRoutes.post(
  '/spaces/:id/production/connection/sync',
  handle(async (call) => {
    planner(call)
    await syncSystem(call.space.id)
  })
)
productionRoutes.delete(
  '/spaces/:id/production/connection/:family',
  handle((call) => {
    manager(call)
    detachSystem(call.space.id, call.c.req.param('family') === 'mes' ? 'mes' : 'erp')
  })
)
productionRoutes.post(
  '/spaces/:id/production/rush',
  handle((call) => {
    if (call.body.turn === undefined) return tryRush(call.space, call.body)
    takeRush(call.user, call.space, call.body)
  })
)
/** Without `ids` it looks for a better turn of work; with them it takes the one that was shown. */
productionRoutes.post(
  '/spaces/:id/production/sequence',
  handle(async (call) => {
    if (call.body.ids === undefined) return { trial: await findSequence(call.user, call.space) }
    takeSequence(call.user, call.space, call.body.ids)
  })
)
productionRoutes.post(
  '/spaces/:id/production/rule',
  handle((call) => setRushRule(call.user, call.space, call.body.on === true))
)
productionRoutes.post(
  '/spaces/:id/production/letter',
  handle(async (call) => ({ letter: await draftLetter(call.user, call.space, call.body) }))
)
productionRoutes.post(
  '/spaces/:id/production/moves',
  handle((call) => {
    chooseOption(call.user, call.space, call.body)
  })
)
productionRoutes.post(
  '/spaces/:id/production/moves/:moveId',
  handle((call) => settle(call.user, call.space, call.c.req.param('moveId') ?? '', call.body.state))
)
productionRoutes.post(
  '/spaces/:id/production/purchase',
  handle(async (call) => {
    await requestPurchase(call.user, call.space, call.body.lines)
  })
)
productionRoutes.post(
  '/spaces/:id/production/purchase/:requestId',
  handle((call) => settleRequest(call.user, call.space, call.c.req.param('requestId') ?? '', call.body.found))
)
productionRoutes.post(
  '/spaces/:id/production/publish',
  handle((call) => {
    publish(call.user, call.space)
  })
)
productionRoutes.post(
  '/spaces/:id/production/reports',
  handle((call) => {
    report(call.user, call.space, call.body)
  })
)
