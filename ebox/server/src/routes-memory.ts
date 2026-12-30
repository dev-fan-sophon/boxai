import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { decideOffer, findOffer, personalMemory, savePersonal, saveTeam, teamMemory } from './memory.ts'
import { SpaceProblem } from './spaces.ts'

/** What Ebox keeps in mind: everyone edits their own, the team's admins the team's. */
export const memoryRoutes = new Hono<AuthEnv>()

const body = async (c: Context<AuthEnv>) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>

async function answer(c: Context<AuthEnv>, work: () => unknown) {
  try {
    return c.json({ success: true, data: await work() })
  } catch (error) {
    if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
    throw error
  }
}

memoryRoutes.get('/memory', (c) =>
  answer(c, () => {
    const { id, workspace } = c.get('user')
    return { personal: personalMemory(id), team: workspace?.status === 1 ? teamMemory(workspace.id) : null }
  })
)

memoryRoutes.put('/memory/me', (c) =>
  answer(c, async () => {
    const { text, was } = await body(c)
    return { text: savePersonal(c.get('user'), String(text ?? ''), was) }
  })
)

memoryRoutes.put('/memory/team', (c) =>
  answer(c, async () => {
    const { text, was } = await body(c)
    return saveTeam(c.get('user'), String(text ?? ''), was)
  })
)

memoryRoutes.get('/memory/offers/:id', (c) => answer(c, () => findOffer(c.get('user'), c.req.param('id'))))

memoryRoutes.post('/memory/offers/:id', (c) => answer(c, async () => decideOffer(c.get('user'), c.req.param('id'), (await body(c)).choice)))
