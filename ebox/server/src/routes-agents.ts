import { Hono } from 'hono'
import type { Context } from 'hono'

import { addAgent, AGENT_PRESETS, AgentProblem, BOARDS, agentLang, seedAgents, teamAgents } from './agents.ts'
import type { AuthEnv } from './auth.ts'
import { allowedActions, BoxProblem, boxOf, canSeeTask, DRAFT, dueDate, rolesIn, spaceTasks, startTask } from './box.ts'
import type { BoxDefinition, Task } from './box.ts'
import { teamMembers } from './gateway.ts'
import type { GatewayUser } from './gateway.ts'
import { canEditProject, createProject, findProject, listProjects, ProjectProblem, projectProgress, setTaskProject, updateProject } from './projects.ts'
import type { Project } from './projects.ts'
import { addProjectTasks, readTitles, together } from './project-tasks.ts'
import { submit } from './runtime.ts'
import { canManage, canWrite, getSpace, SpaceProblem, spaceRole, touchSpace } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, findThread } from './store.ts'
import { nameThread } from './title.ts'
import type { Lang } from './templates.ts'

/**
 * Agents and their projects. GET /agents lists the boards and their agents (seeding them on an
 * admin's first visit); a project lives under one agent's desk and reuses its tracker's flow.
 */

const MODEL_ID = /^[\w.:/@+-]{1,128}$/
const MAX_MESSAGE_CHARS = 100_000

function fail(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof BoxProblem || error instanceof ProjectProblem || error instanceof AgentProblem) {
    return c.json({ success: false, message: error.message }, error.status)
  }
  throw error
}

/** The tasks of a Space the caller may see: drafts only to their requester and managers. */
function visibleTasks(user: GatewayUser, space: Space, definition: BoxDefinition): Task[] {
  const manager = canManage(user, space)
  return spaceTasks(space.id).filter((task) => canSeeTask(user, space, task, definition) && (task.stage !== DRAFT || manager || task.requester_id === user.id))
}

const isFinalStage = (definition: BoxDefinition, stage: string) => definition.stages.find((item) => item.id === stage)?.final === true

function projectView(user: GatewayUser, space: Space, project: Project, definition: BoxDefinition, tasks: Task[]) {
  return { ...project, progress: projectProgress(definition, project, tasks), can_edit: canEditProject(user, space, project) }
}

/** A project of the Space in the URL, or a 404. */
function projectIn(space: Space, id: string): Project {
  const project = findProject(id)
  if (!project || project.space_id !== space.id) throw new ProjectProblem('project not found', 404)
  return project
}

function langOf(value: string | undefined, user: GatewayUser): Lang {
  if (value === 'vi' || value === 'zh') return value
  return value ? 'en' : agentLang(user.id)
}

export const agentsRoutes = new Hono<AuthEnv>()

/** The boards with their kinds of work, and every agent once, with whether the team has it and its live counts. */
agentsRoutes.get('/agents', (c) => {
  const user = c.get('user')
  const workspace = user.workspace
  if (!workspace || workspace.status !== 1) return c.json({ success: false, message: 'join a team to use agents' }, 403)
  seedAgents(user)
  const lang = langOf(c.req.query('lang'), user)
  const present = teamAgents(workspace.id)
  const agents = AGENT_PRESETS.map((agent) => {
    const spaceId = present.get(agent.id)
    let space = null
    if (spaceId) {
      try {
        const found = getSpace(user, spaceId)
        const definition = boxOf(found.id).definition
        const open = visibleTasks(user, found, definition).filter((task) => task.stage !== DRAFT && !isFinalStage(definition, task.stage))
        space = {
          id: found.id,
          name: found.name,
          open_tasks: open.length,
          mine: open.filter((task) => task.assignee_id === user.id).length,
          open_projects: listProjects(found.id).length,
        }
      } catch {
        space = null
      }
    }
    return {
      id: agent.id,
      icon: agent.icon,
      name: agent.name[lang],
      summary: agent.summary[lang],
      capabilities: agent.capabilities.map((item) => item[lang]),
      present: spaceId !== undefined,
      space,
    }
  })
  const boards = BOARDS.map((board) => ({
    id: board.id,
    name: board.name[lang],
    groups: board.groups.map((group) => ({ id: group.id, name: group.name[lang], agents: group.agents })),
  }))
  return c.json({ success: true, data: { can_manage: workspace.role === 'admin', boards, agents } })
})

/** An admin opens a desk the team does not have. */
agentsRoutes.post('/agents/:id', (c) => {
  try {
    const space = addAgent(c.get('user'), c.req.param('id'))
    return c.json({ success: true, data: { id: space.id, name: space.name } })
  } catch (error) {
    return fail(c, error)
  }
})

agentsRoutes.get('/spaces/:id/projects', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const definition = boxOf(space.id).definition
    const tasks = visibleTasks(user, space, definition)
    const projects = listProjects(space.id, c.req.query('closed') === '1')
    return c.json({ success: true, data: projects.map((project) => projectView(user, space, project, definition, tasks)) })
  } catch (error) {
    return fail(c, error)
  }
})

/** Starts a project, or one for each of `titles` with the same people, target, and brief. The newest leads a desk, so the first named is made last. */
agentsRoutes.post('/spaces/:id/projects', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const definition = boxOf(space.id).definition
    const team = body.people === undefined ? [] : (await teamMembers(c.req.header('cookie') ?? '', user.id)).map((member) => member.user_id)
    const rules = { roles: definition.roles.map((role) => role.id), team }
    const titles = body.titles === undefined ? [body.title] : readTitles(body.titles, 120)
    if (titles.length === 0) return c.json({ success: false, message: 'the project title must be 1 to 120 characters' }, 400)
    const projects = together(() => titles.toReversed().map((title) => createProject(space, user.id, { ...body, title }, rules)).reverse())
    touchSpace(space.id)
    return c.json({ success: true, data: projects.map((project) => projectView(user, space, project, definition, [])) })
  } catch (error) {
    return fail(c, error)
  }
})

/** A project with where it stands and its tasks, each with whether the caller may act on it now. */
agentsRoutes.get('/spaces/:id/projects/:projectId', (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const project = projectIn(space, c.req.param('projectId'))
    const definition = boxOf(space.id).definition
    const tasks = visibleTasks(user, space, definition)
    const now = Date.now()
    return c.json({
      success: true,
      data: {
        ...projectView(user, space, project, definition, tasks),
        roles: definition.roles,
        my_roles: [...new Set([...rolesIn(space, user.id), ...project.people.filter((person) => person.user_id === user.id).map((person) => person.role)])],
        tasks: tasks
          .filter((task) => task.project_id === project.id)
          .map((task) => ({
            thread_id: task.thread_id,
            number: task.number,
            title: task.title,
            stage: task.stage,
            stage_label: definition.stages.find((stage) => stage.id === task.stage)?.label ?? task.stage,
            final: isFinalStage(definition, task.stage),
            assignee_id: task.assignee_id,
            assignee_name: task.assignee_name,
            due_date: dueDate(task.due_at),
            overdue: task.due_at !== null && task.due_at < now && task.stage !== DRAFT && !isFinalStage(definition, task.stage),
            actions: allowedActions(user, space, task, definition).map((action) => action.label),
            updated_at: task.updated_at,
          })),
      },
    })
  } catch (error) {
    return fail(c, error)
  }
})

agentsRoutes.patch('/spaces/:id/projects/:projectId', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const project = projectIn(space, c.req.param('projectId'))
    if (!canEditProject(user, space, project)) return c.json({ success: false, message: 'only the project’s owners or the desk’s managers change it' }, 403)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
    const definition = boxOf(space.id).definition
    const team = body.people === undefined ? [] : (await teamMembers(c.req.header('cookie') ?? '', user.id)).map((member) => member.user_id)
    const next = updateProject(project, body, { roles: definition.roles.map((role) => role.id), team })
    return c.json({ success: true, data: projectView(user, space, next, definition, visibleTasks(user, space, definition)) })
  } catch (error) {
    return fail(c, error)
  }
})

/** Adds tasks to a project, one per title, without starting Ebox on them: the "+" on its card. */
agentsRoutes.post('/spaces/:id/projects/:projectId/tasks', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const project = projectIn(space, c.req.param('projectId'))
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { titles?: unknown; model?: unknown }
    if (typeof body.model !== 'string' || !MODEL_ID.test(body.model)) return c.json({ success: false, message: 'model is required' }, 400)
    return c.json({ success: true, data: addProjectTasks(user, space, project, body.titles, body.model, 'user') })
  } catch (error) {
    return fail(c, error)
  }
})

/**
 * Starts a task inside a project: a Space thread whose task belongs to the project before the agent
 * first runs, so its instructions carry the project. Text only; attachments go in the task afterwards.
 */
agentsRoutes.post('/spaces/:id/projects/:projectId/threads', async (c) => {
  try {
    const user = c.get('user')
    const space = getSpace(user, c.req.param('id'))
    const project = projectIn(space, c.req.param('projectId'))
    if (!canWrite(user, space)) return c.json({ success: false, message: 'you can only view this space' }, 403)
    if (project.state !== 'open') return c.json({ success: false, message: 'this project is closed' }, 409)
    const body = ((await c.req.json().catch(() => null)) ?? {}) as { content?: unknown; model?: unknown }
    const text = typeof body.content === 'string' ? body.content.trim() : ''
    if (!text) return c.json({ success: false, message: 'message is empty' }, 400)
    if (text.length > MAX_MESSAGE_CHARS) return c.json({ success: false, message: 'message is too long' }, 400)
    if (typeof body.model !== 'string' || !MODEL_ID.test(body.model)) return c.json({ success: false, message: 'model is required' }, 400)
    const title = Array.from(text.replace(/\s+/g, ' ')).slice(0, 80).join('')
    const thread = createThread(user.id, title, body.model, space.id)
    addParticipant(thread.id, user.id, user.username)
    const task = startTask(thread, space, { id: user.id, name: user.username })
    setTaskProject(task.thread_id, project.id)
    touchSpace(space.id)
    const badge = spaceRole(user, space) ?? ''
    await submit(
      thread,
      {
        content: `[From ${user.username}${badge ? ` (${badge})` : ''}] ${text}`,
        requestId: crypto.randomUUID(),
        entry: { kind: 'boxai.user', data: { text, attachments: [], author: user.username, author_id: user.id, badge } },
      },
      user.id
    )
    void nameThread(thread, text)
    return c.json({ success: true, data: { ...findThread(thread.id)!, space: { id: space.id, name: space.name }, project_id: project.id } })
  } catch (error) {
    return fail(c, error)
  }
})
