import { boxOf, draftTask, startTask } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { createProject, listProjects, ProjectProblem, setTaskProject } from './projects.ts'
import type { Project, ProjectInput } from './projects.ts'
import { canWrite, touchSpace } from './spaces.ts'
import type { Space } from './spaces.ts'
import { addParticipant, createThread, db } from './store.ts'

/** Starting several projects or tasks in one go: all of them are made, or none. */

export const MAX_AT_ONCE = 20

const fold = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase()

/** The titles given, without blanks and repeats. */
export function readTitles(input: unknown, max: number): string[] {
  const titles = new Map<string, string>()
  for (const raw of Array.isArray(input) ? input : []) {
    const title = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
    if (Array.from(title).length > max) throw new ProjectProblem(`a title is at most ${max} characters`)
    if (title && !titles.has(fold(title))) titles.set(fold(title), title)
  }
  if (titles.size > MAX_AT_ONCE) throw new ProjectProblem(`at most ${MAX_AT_ONCE} at once`)
  return [...titles.values()]
}

/** `work` in one transaction, or as part of the one already open. */
export function together<T>(work: () => T): T {
  const database = db()
  if (database.isTransaction) return work()
  database.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

function mayWrite(user: GatewayUser, space: Space): void {
  if (!canWrite(user, space)) throw new ProjectProblem('you can only view this space', 403)
}

export type AddedTask = { thread_id: string; number: number; title: string; draft: boolean }

/**
 * Tasks in a project, one per title; ones it already has are left as they are. Where a request goes to
 * someone else for approval they are drafts, so an empty request never lands on an approver.
 */
export function addProjectTasks(user: GatewayUser, space: Space, project: Project, titles: unknown, model: string, via: 'user' | 'agent'): { added: AddedTask[]; known: string[] } {
  mayWrite(user, space)
  if (project.state !== 'open') throw new ProjectProblem('this project is closed')
  const wanted = readTitles(titles, 200)
  if (wanted.length === 0) throw new ProjectProblem('give each task a title')
  const present = new Set(
    (db().prepare('SELECT th.title FROM tasks t JOIN threads th ON th.id = t.thread_id WHERE t.project_id = ? AND th.deleted = 0').all(project.id) as { title: string }[]).map((row) => fold(row.title))
  )
  const draft = boxOf(space.id).definition.self_approve !== true
  const requester = { id: user.id, name: user.username }
  const added = together(() =>
    wanted
      .filter((title) => !present.has(fold(title)))
      .map((title) => {
        const thread = createThread(user.id, title, model, space.id)
        addParticipant(thread.id, user.id, user.username)
        const task = draft ? draftTask(thread, space, requester, null, project.title) : startTask(thread, space, requester, null, via === 'agent' ? project.title : '')
        setTaskProject(thread.id, project.id)
        return { thread_id: thread.id, number: task.number, title, draft }
      })
  )
  touchSpace(space.id)
  return { added, known: wanted.filter((title) => present.has(fold(title))) }
}

/** Projects with their first tasks. One already open under the same title is named, not made twice. */
export function startProjects(
  user: GatewayUser,
  space: Space,
  inputs: (Pick<ProjectInput, 'title' | 'target' | 'brief'> & { tasks?: unknown })[],
  model: string
): { list: Project[]; known: Project[]; tasks: ReturnType<typeof addProjectTasks> | null } {
  mayWrite(user, space)
  if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > MAX_AT_ONCE) throw new ProjectProblem(`give 1 to ${MAX_AT_ONCE} projects`)
  const people = boxOf(space.id).definition.dashboard?.type === 'funnel'
  if (people && inputs.some((input) => Array.isArray(input.tasks) && input.tasks.length > 0)) {
    throw new ProjectProblem('on this desk every task is a person: make each position a project of its own, without tasks')
  }
  const open = new Map(listProjects(space.id).map((project) => [fold(project.title), project]))
  return together(() => {
    const list: Project[] = []
    const known: Project[] = []
    const tasks: ReturnType<typeof addProjectTasks> = { added: [], known: [] }
    // The newest leads a desk, so the first named is made last.
    for (const input of inputs.toReversed()) {
      const title = typeof input.title === 'string' ? fold(input.title) : ''
      const existing = open.get(title)
      if (existing) {
        if (!list.includes(existing) && !known.includes(existing)) known.push(existing)
        continue
      }
      const project = createProject(space, user.id, { title: input.title, target: input.target ?? null, brief: input.brief ?? '' }, { roles: [], team: [] })
      open.set(title, project)
      list.unshift(project)
      if (Array.isArray(input.tasks) && input.tasks.length > 0) tasks.added.unshift(...addProjectTasks(user, space, project, input.tasks, model, 'agent').added)
    }
    touchSpace(space.id)
    return { list, known, tasks: tasks.added.length > 0 ? tasks : null }
  })
}
