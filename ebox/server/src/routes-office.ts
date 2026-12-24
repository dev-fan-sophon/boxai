import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { boxOf, BoxProblem, canSeeTask, findTask } from './box.ts'
import { teamMembers } from './gateway.ts'
import { decideImport, startRecordImport } from './imports.ts'
import { isLeaveDesk, leaveOverview } from './leave.ts'
import { decideRepeat, proposeRepeat } from './repeats.ts'
import { getSpaceFile } from './space-files.ts'
import { canWrite, getSpace, SpaceProblem } from './spaces.ts'
import { courseLearners, deskCourses, markCourse, myCourses } from './training.ts'

/** Leave, imported lists, recurring work, and courses. Mounted on the authenticated /ebox-api app. */
export const officeRoutes = new Hono<AuthEnv>()

function failure(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof BoxProblem) return c.json({ success: false, message: error.message }, error.status)
  throw error
}
const body = async (c: Context<AuthEnv>) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
const team = (c: Context<AuthEnv>) => teamMembers(c.req.header('cookie') ?? '', c.get('user').id)

officeRoutes.get('/spaces/:id/leave', async (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    if (!isLeaveDesk(space.id)) return c.json({ success: false, message: 'this desk keeps no leave' }, 404)
    const year = Number(c.req.query('year')) || Number(new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 4))
    return c.json({ success: true, data: leaveOverview(c.get('user'), space, await team(c), year) })
  } catch (error) {
    return failure(c, error)
  }
})

/** Reads a sheet of records already in the desk's folder, for a manager to confirm. */
officeRoutes.post('/spaces/:id/imports', async (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    const file = getSpaceFile(space.id, String((await body(c)).file_id ?? ''))
    if (!file) return c.json({ success: false, message: 'file not found' }, 404)
    return c.json({ success: true, data: await startRecordImport(c.get('user'), space, file.path, await team(c)) })
  } catch (error) {
    return failure(c, error)
  }
})

officeRoutes.post('/spaces/:id/imports/:importId', async (c) => {
  try {
    const space = getSpace(c.get('user'), c.req.param('id'))
    return c.json({ success: true, data: decideImport(c.get('user'), space, c.req.param('importId'), (await body(c)).accept === true) })
  } catch (error) {
    return failure(c, error)
  }
})

/** Someone sets a rhythm by hand; like Ebox's, it starts when a manager confirms it. */
officeRoutes.post('/spaces/:id/repeats', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const input = await body(c)
    const member = input.assignee_id ? (await team(c)).find((item) => item.user_id === Number(input.assignee_id)) : undefined
    const assignee = member ? { id: member.user_id, name: member.display_name || member.username } : null
    return c.json({ success: true, data: proposeRepeat(space, { id: user.id, name: user.username }, { title: input.title, every: input.every, first_on: input.first_on, due_days: input.due_days, assignee }) })
  } catch (error) {
    return failure(c, error)
  }
})

officeRoutes.post('/spaces/:id/repeats/:repeatId', async (c) => {
  try {
    decideRepeat(c.get('user'), getSpace(c.get('user'), c.req.param('id')), c.req.param('repeatId'), (await body(c)).keep === true)
    return c.json({ success: true })
  } catch (error) {
    return failure(c, error)
  }
})

officeRoutes.get('/spaces/:id/courses', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const { definition } = boxOf(space.id)
    const seen = (threadId: string) => {
      const task = findTask(threadId)
      return task !== undefined && canSeeTask(user, space, task, definition)
    }
    return c.json({ success: true, data: deskCourses(space.id).filter((course) => seen(course.thread_id)) })
  } catch (error) {
    return failure(c, error)
  }
})

officeRoutes.get('/me/courses', (c) => {
  const user = c.get('user')
  return c.json({ success: true, data: user.workspace?.status === 1 ? myCourses(user.workspace.id, user.id) : [] })
})

/** The learner opened a course, or says they finished it. */
officeRoutes.post('/me/courses/:threadId', async (c) => {
  try {
    markCourse(c.req.param('threadId'), c.get('user').id, (await body(c)).finished === true)
    return c.json({ success: true, data: courseLearners(c.req.param('threadId')).find((learner) => learner.user_id === c.get('user').id) })
  } catch (error) {
    return failure(c, error)
  }
})
