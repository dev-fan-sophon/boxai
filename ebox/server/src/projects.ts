import type { BoxDefinition, Task } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { canManage } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'

/**
 * A project under an agent: a piece of work that reuses its desk's workflow,
 * such as "Hire 5 local sales staff" under the local hiring agent. It has its
 * own owners and people in the Box's roles (interviewers, HR), who play those
 * roles on the project's tasks only, and a target the tracker's done stage
 * counts toward.
 */

export type ProjectState = 'open' | 'closed'
/** `owner`, or one of the Box's role ids such as `interviewer`. */
export type ProjectPerson = { user_id: number; role: string }
export type Project = {
  id: string
  space_id: string
  title: string
  brief: string
  target: number | null
  state: ProjectState
  people: ProjectPerson[]
  created_by: number
  created_at: number
  updated_at: number
}

export const OWNER = 'owner'
const MAX_PEOPLE = 60
const MAX_TARGET = 10_000

export class ProjectProblem extends Error {
  readonly status: 400 | 403 | 404
  constructor(message: string, status: 400 | 403 | 404 = 400) {
    super(message)
    this.status = status
  }
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      space_id TEXT NOT NULL,
      workspace_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      brief TEXT NOT NULL DEFAULT '',
      target INTEGER,
      state TEXT NOT NULL DEFAULT 'open',
      created_by INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS projects_space ON projects (space_id, state, updated_at DESC);
    CREATE TABLE IF NOT EXISTS project_people (
      project_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      PRIMARY KEY (project_id, user_id, role)
    );
  `)
  // The Box keeps tasks; a task in a project names it. box.ts adds the same column when it opens the table first.
  const tasks = database.prepare('PRAGMA table_info(tasks)').all() as { name: string }[]
  if (tasks.length > 0 && !tasks.some((column) => column.name === 'project_id')) database.exec('ALTER TABLE tasks ADD COLUMN project_id TEXT')
  ready = true
  return database
}

type Row = Omit<Project, 'people'>
const COLUMNS = 'id, space_id, title, brief, target, state, created_by, created_at, updated_at'

function withPeople(row: Row): Project {
  const people = store().prepare('SELECT user_id, role FROM project_people WHERE project_id = ? ORDER BY rowid').all(row.id) as ProjectPerson[]
  return { ...row, people }
}

export function listProjects(spaceId: string, includeClosed = false): Project[] {
  const rows = store()
    .prepare(`SELECT ${COLUMNS} FROM projects WHERE space_id = ? ${includeClosed ? '' : `AND state = 'open'`} ORDER BY state = 'closed', updated_at DESC, rowid DESC LIMIT 200`)
    .all(spaceId) as Row[]
  return rows.map(withPeople)
}

export function findProject(id: string): Project | undefined {
  const row = store().prepare(`SELECT ${COLUMNS} FROM projects WHERE id = ?`).get(id) as Row | undefined
  return row ? withPeople(row) : undefined
}

/** Puts a task in a project, or takes it out with null. */
export function setTaskProject(threadId: string, projectId: string | null): void {
  store().prepare('UPDATE tasks SET project_id = ? WHERE thread_id = ?').run(projectId, threadId)
}

/** The project a Space thread's task belongs to, if any. */
export function threadProject(threadId: string): Project | undefined {
  const row = store().prepare('SELECT project_id FROM tasks WHERE thread_id = ?').get(threadId) as { project_id: string | null } | undefined
  return row?.project_id ? findProject(row.project_id) : undefined
}

/** The parts one person plays in a project: `owner` and Box role ids. */
export function projectRoles(projectId: string, userId: number): string[] {
  const rows = store().prepare('SELECT role FROM project_people WHERE project_id = ? AND user_id = ?').all(projectId, userId) as { role: string }[]
  return rows.map((row) => row.role)
}

export function projectOwners(projectId: string): number[] {
  const rows = store().prepare('SELECT user_id FROM project_people WHERE project_id = ? AND role = ?').all(projectId, OWNER) as { user_id: number }[]
  return rows.map((row) => row.user_id)
}

/** The Space's managers and the project's owners change a project. */
export function canEditProject(user: GatewayUser, space: Space, project: Project): boolean {
  return canManage(user, space) || projectOwners(project.id).includes(user.id)
}

export type ProjectInput = { title?: unknown; brief?: unknown; target?: unknown; people?: unknown; state?: unknown }
/** What a project may hold: the Box's role ids, and the team's members by ID (from the gateway). */
export type ProjectRules = { roles: string[]; team: number[] }

function readInput(input: ProjectInput, rules: ProjectRules, current?: Project) {
  const title = typeof input.title === 'string' ? input.title.trim() : (current?.title ?? '')
  if (!title || Array.from(title).length > 120) throw new ProjectProblem('the project title must be 1 to 120 characters')
  const brief = typeof input.brief === 'string' ? input.brief.trim() : (current?.brief ?? '')
  if (Array.from(brief).length > 2000) throw new ProjectProblem('the brief is longer than 2000 characters')
  let target = current?.target ?? null
  if (input.target !== undefined) {
    if (input.target === null || input.target === '' || input.target === 0) target = null
    else if (typeof input.target === 'number' && Number.isInteger(input.target) && input.target > 0 && input.target <= MAX_TARGET) target = input.target
    else throw new ProjectProblem(`the target is a whole number from 1 to ${MAX_TARGET}`)
  }
  const state = input.state ?? current?.state ?? 'open'
  if (state !== 'open' && state !== 'closed') throw new ProjectProblem('state is open or closed')
  let people: ProjectPerson[] | undefined
  if (input.people !== undefined) {
    if (!Array.isArray(input.people) || input.people.length > MAX_PEOPLE) throw new ProjectProblem(`people is a list of at most ${MAX_PEOPLE}`)
    const seen = new Set<string>()
    people = []
    for (const raw of input.people as { user_id?: unknown; role?: unknown }[]) {
      const userId = raw?.user_id
      const role = raw?.role
      if (typeof userId !== 'number' || !Number.isSafeInteger(userId) || userId <= 0) throw new ProjectProblem('each person needs a user_id')
      if (typeof role !== 'string' || (role !== OWNER && !rules.roles.includes(role))) throw new ProjectProblem(`a project role is owner or one of the tracker's roles: ${rules.roles.join(', ') || 'none'}`)
      if (!rules.team.includes(userId)) throw new ProjectProblem('that person is not in your team')
      const key = `${userId}:${role}`
      if (seen.has(key)) continue
      seen.add(key)
      people.push({ user_id: userId, role })
    }
  }
  return { title, brief, target, state: state as ProjectState, people }
}

function savePeople(projectId: string, people: ProjectPerson[]): void {
  const database = store()
  database.prepare('DELETE FROM project_people WHERE project_id = ?').run(projectId)
  const insert = database.prepare('INSERT INTO project_people (project_id, user_id, role) VALUES (?, ?, ?)')
  for (const person of people) insert.run(projectId, person.user_id, person.role)
}

/** Starts a project in a Space. Without owners, whoever starts it owns it. */
export function createProject(space: Pick<Space, 'id' | 'workspace_id'>, creator: number, input: ProjectInput, rules: ProjectRules): Project {
  const { title, brief, target, people } = readInput({ ...input, state: 'open' }, { ...rules, team: [...rules.team, creator] })
  const list = people ?? []
  if (!list.some((person) => person.role === OWNER)) list.unshift({ user_id: creator, role: OWNER })
  const now = Date.now()
  const id = crypto.randomUUID()
  const database = store()
  const own = !database.isTransaction
  if (own) database.exec('BEGIN IMMEDIATE')
  try {
    database
      .prepare(`INSERT INTO projects (id, space_id, workspace_id, title, brief, target, state, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`)
      .run(id, space.id, space.workspace_id, title, brief, target, creator, now, now)
    savePeople(id, list)
    if (own) database.exec('COMMIT')
  } catch (error) {
    if (own) database.exec('ROLLBACK')
    throw error
  }
  return findProject(id)!
}

/** Changes a project's title, brief, target, people, or state. A project keeps at least one owner. */
export function updateProject(project: Project, input: ProjectInput, rules: ProjectRules): Project {
  // People already on the project may stay even if the gateway no longer lists them; new ones must be in the team.
  const { title, brief, target, state, people } = readInput(input, { ...rules, team: [...rules.team, ...project.people.map((person) => person.user_id)] }, project)
  if (people && !people.some((person) => person.role === OWNER)) throw new ProjectProblem('a project needs at least one owner')
  const database = store()
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('UPDATE projects SET title = ?, brief = ?, target = ?, state = ?, updated_at = ? WHERE id = ?').run(title, brief, target, state, Date.now(), project.id)
    if (people) savePeople(project.id, people)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return findProject(project.id)!
}

export type ProjectProgress = {
  /** Tasks per stage, in the Box's order; drafts are counted apart. */
  stages: { id: string; label: string; final: boolean; count: number }[]
  drafts: number
  total: number
  /** Tasks not yet in a final stage. */
  open: number
  /** Tasks in the Box's success stage: its first final one, such as hired. */
  done: number
  done_stage: string | null
  target: number | null
  /** done / target, capped at 1; null without a target. */
  ratio: number | null
}

/** Where a project stands: its tasks by stage, and its successes against the target. */
export function projectProgress(definition: BoxDefinition, project: Pick<Project, 'id' | 'target'>, tasks: Pick<Task, 'stage' | 'project_id'>[]): ProjectProgress {
  const mine = tasks.filter((task) => task.project_id === project.id)
  const success = definition.stages.find((stage) => stage.final) ?? null
  const finals = new Set(definition.stages.filter((stage) => stage.final).map((stage) => stage.id))
  const stages = definition.stages.map((stage) => ({ id: stage.id, label: stage.label, final: stage.final === true, count: mine.filter((task) => task.stage === stage.id).length }))
  const drafts = mine.filter((task) => task.stage === 'draft').length
  const done = success ? mine.filter((task) => task.stage === success.id).length : 0
  return {
    stages,
    drafts,
    total: mine.length - drafts,
    open: mine.filter((task) => task.stage !== 'draft' && !finals.has(task.stage)).length,
    done,
    done_stage: success?.id ?? null,
    target: project.target,
    ratio: project.target ? Math.min(1, done / project.target) : null,
  }
}

/** What the agent reads about a thread's project, appended to its instructions. */
export function projectInstructions(project: Project, nameOf: (userId: number) => string, roleLabel: (role: string) => string): string {
  const byRole = new Map<string, string[]>()
  for (const person of project.people) byRole.set(person.role, [...(byRole.get(person.role) ?? []), nameOf(person.user_id)])
  const people = [...byRole].map(([role, names]) => `${role === OWNER ? 'owners' : roleLabel(role)}: ${names.join(', ')}`).join('; ')
  return `This task belongs to the project ${JSON.stringify(project.title)} on this desk${project.state === 'closed' ? ' (closed)' : ''}.${project.brief ? ` Its brief: ${project.brief}` : ''}${
    project.target ? ` Its target: ${project.target} tasks reaching the tracker's done stage.` : ''
  }${people ? ` Its people: ${people}.` : ''}
- On this project's tasks its owners may take every step a tracker role can take, and its other people play their roles; outside the project they do not. Use list_projects to see where it stands; when you draft a task for this project, pass its project_id.`
}
