import { boxOf, boxRoles, BoxProblem, findTask } from './box.ts'
import type { FileValue, Task } from './box.ts'
import type { TeamMember } from './gateway.ts'
import { teamRoleHolders, teamRoles } from './roles.ts'
import { getSpaceFile } from './space-files.ts'
import type { Space } from './spaces.ts'
import { spaceMembers } from './spaces.ts'
import { db } from './store.ts'

/**
 * A course handed out: who has it, who opened it, and who finished. The
 * learners come from the course's own field in plain words, such as
 * "Warehouse, Maintenance", a person's name, or "Everyone"; each finds the
 * course on their own page and says when they are done.
 */

export type Learner = { thread_id: string; user_id: number; name: string; given_at: number; opened_at: number | null; finished_at: number | null }
export type Course = { thread_id: string; space_id: string; title: string; file_id: string; file_name: string; finish_by: string | null; given_at: number; opened_at: number | null; finished_at: number | null }

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS course_learners (
      thread_id TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      given_at INTEGER NOT NULL,
      opened_at INTEGER,
      finished_at INTEGER,
      PRIMARY KEY (thread_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS course_learners_user ON course_learners (user_id, given_at DESC);
  `)
  ready = true
  return database
}

const EVERYONE = /^(tất cả|toàn bộ|toàn thể|mọi người|everyone|everybody|all|all staff|全体|全员|所有人|全体员工|tous|все|全員)$/i
const plain = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/\s+/g, ' ').trim()

/** Who an audience names, and the words that name nobody. */
export function learnersFor(space: Space, audience: string, team: TeamMember[]): { people: TeamMember[]; unknown: string[] } {
  const allowed = space.visibility === 'members' ? new Set([space.created_by, ...spaceMembers(space.id)]) : null
  const reachable = team.filter((member) => !allowed || allowed.has(member.user_id))
  const { definition } = boxOf(space.id)
  const words = definition.translations ?? {}
  const roles = [...teamRoles(space.workspace_id), ...definition.roles]
  const holders = [...teamRoleHolders(space.workspace_id), ...boxRoles(space.id)]
  const people = new Map<number, TeamMember>()
  const unknown: string[] = []
  for (const part of audience.split(/[,;，、；\n]/).map((item) => item.trim()).filter(Boolean)) {
    if (EVERYONE.test(part)) {
      for (const member of reachable) people.set(member.user_id, member)
      continue
    }
    const ids = new Set(roles.filter((role) => [role.id, role.label, ...Object.values(words).map((map) => map?.[role.label] ?? '')].some((label) => label && plain(label) === plain(part))).map((role) => role.id))
    const found = reachable.filter(
      (member) => holders.some((row) => row.user_id === member.user_id && ids.has(row.role)) || [member.display_name, member.username].some((name) => name && plain(name) === plain(part))
    )
    if (found.length === 0) unknown.push(part)
    for (const member of found) people.set(member.user_id, member)
  }
  return { people: [...people.values()], unknown }
}

/** Refuses a hand-out that would silently leave someone out, before the course moves on. */
export function checkAudience(space: Space, task: Task, team: TeamMember[]): TeamMember[] {
  const { people, unknown } = learnersFor(space, String(task.fields.audience ?? ''), team)
  if (unknown.length > 0) throw new BoxProblem('some of these learners are not in the team; correct the learners first', 409)
  if (people.length === 0) throw new BoxProblem('nobody to hand this course to', 409)
  return people
}

/** Gives the course to people who do not have it yet; returns who is new. */
export function handOut(task: Task, people: TeamMember[]): TeamMember[] {
  const insert = store().prepare('INSERT OR IGNORE INTO course_learners (thread_id, user_id, name, given_at) VALUES (?, ?, ?, ?)')
  const now = Date.now()
  return people.filter((person) => insert.run(task.thread_id, person.user_id, person.display_name || person.username, now).changes === 1)
}

export function courseLearners(threadId: string): Learner[] {
  return store().prepare('SELECT * FROM course_learners WHERE thread_id = ? ORDER BY finished_at IS NULL, finished_at, name').all(threadId) as Learner[]
}

/** Every handed-out course of a desk with its learners' progress, for the desk's page. */
export function deskCourses(spaceId: string): { thread_id: string; learners: Learner[] }[] {
  const rows = store().prepare('SELECT l.* FROM course_learners l JOIN tasks t ON t.thread_id = l.thread_id WHERE t.space_id = ? ORDER BY l.name').all(spaceId) as Learner[]
  const courses = new Map<string, Learner[]>()
  for (const row of rows) courses.set(row.thread_id, [...(courses.get(row.thread_id) ?? []), row])
  return [...courses].map(([thread_id, learners]) => ({ thread_id, learners }))
}

/** A person's courses, open ones first; a course that was closed stays only if they finished it. */
export function myCourses(workspaceId: number, userId: number): Course[] {
  const rows = store().prepare('SELECT * FROM course_learners WHERE user_id = ? ORDER BY finished_at IS NOT NULL, given_at DESC LIMIT 60').all(userId) as Learner[]
  return rows.flatMap((row) => {
    const task = findTask(row.thread_id)
    const material = task?.fields.material
    const space = task && (db().prepare('SELECT workspace_id FROM spaces WHERE id = ? AND archived = 0').get(task.space_id) as { workspace_id: number } | undefined)
    if (!task || space?.workspace_id !== workspaceId || typeof material !== 'object' || !('file' in material)) return []
    if (task.stage !== 'learning' && row.finished_at === null) return []
    const file = getSpaceFile(task.space_id, (material as FileValue).file)
    if (!file) return []
    return [{ thread_id: task.thread_id, space_id: task.space_id, title: task.title, file_id: file.id, file_name: file.name, finish_by: typeof task.fields.finish_by === 'string' ? task.fields.finish_by : null, given_at: row.given_at, opened_at: row.opened_at, finished_at: row.finished_at }]
  })
}

/** The learner opened the course, or says they finished it. */
export function markCourse(threadId: string, userId: number, finished: boolean): void {
  const now = Date.now()
  const changed = store()
    .prepare(`UPDATE course_learners SET opened_at = COALESCE(opened_at, ?)${finished ? ', finished_at = COALESCE(finished_at, ?)' : ''} WHERE thread_id = ? AND user_id = ?`)
    .run(...(finished ? [now, now] : [now]), threadId, userId).changes
  if (changed !== 1) throw new BoxProblem('course not found', 404)
}
