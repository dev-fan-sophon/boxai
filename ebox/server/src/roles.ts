import { db } from './store.ts'

/**
 * A team defines its roles once, such as accounting or director, and gives
 * them to its members. A Space's Box uses a team role by declaring a role
 * with the same id: whoever holds it in the team plays it in every Space.
 * A Box may also declare roles of its own, which its managers assign there.
 */

export type TeamRole = { id: string; label: string }

export const MAX_TEAM_ROLES = 30
const ID = /^[a-z][a-z0-9_]{0,39}$/

export class RoleProblem extends Error {
  readonly status: 400 | 403
  constructor(message: string, status: 400 | 403 = 400) {
    super(message)
    this.status = status
  }
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS team_roles (
      workspace_id INTEGER NOT NULL,
      id TEXT NOT NULL,
      label TEXT NOT NULL,
      position INTEGER NOT NULL,
      PRIMARY KEY (workspace_id, id)
    );
    CREATE TABLE IF NOT EXISTS team_role_members (
      workspace_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      PRIMARY KEY (workspace_id, role, user_id)
    );
  `)
  ready = true
  return database
}

/** An id from a label: "Kế toán" becomes "ke_toan". */
export function roleId(label: string): string {
  const id = label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  return /^[a-z]/.test(id) ? id : `role_${id}`.slice(0, 40)
}

/** Roles most teams need, with the ids the Space templates use. */
export const PRESET_ROLES: { id: string; label: { vi: string; en: string; zh: string } }[] = [
  { id: 'director', label: { vi: 'Giám đốc', en: 'Director', zh: '总监' } },
  { id: 'accounting', label: { vi: 'Kế toán', en: 'Accounting', zh: '会计' } },
  { id: 'hr', label: { vi: 'Nhân sự', en: 'HR', zh: '人事' } },
  { id: 'interviewer', label: { vi: 'Người phỏng vấn', en: 'Interviewer', zh: '面试官' } },
  { id: 'admin_office', label: { vi: 'Hành chính', en: 'Office admin', zh: '行政' } },
  { id: 'legal', label: { vi: 'Pháp chế', en: 'Legal', zh: '法务' } },
  { id: 'purchasing', label: { vi: 'Mua hàng', en: 'Purchasing', zh: '采购' } },
  { id: 'bilingual', label: { vi: 'Duyệt bản dịch', en: 'Translation reviewer', zh: '译文审校' } },
  { id: 'trainer', label: { vi: 'Đào tạo', en: 'Trainer', zh: '培训' } },
  { id: 'gate', label: { vi: 'Bảo vệ / lễ tân', en: 'Gate or reception', zh: '门卫前台' } },
  { id: 'safety', label: { vi: 'An toàn', en: 'Safety officer', zh: '安全员' } },
  { id: 'planner', label: { vi: 'Kế hoạch sản xuất', en: 'Production planner', zh: '生产计划' } },
]

export function teamRoles(workspaceId: number): TeamRole[] {
  return store().prepare('SELECT id, label FROM team_roles WHERE workspace_id = ? ORDER BY position').all(workspaceId) as TeamRole[]
}

/** Replaces the team's roles; people lose the roles that are gone. */
export function setTeamRoles(workspaceId: number, input: unknown): TeamRole[] {
  if (!Array.isArray(input) || input.length > MAX_TEAM_ROLES) throw new RoleProblem(`roles must be a list of at most ${MAX_TEAM_ROLES}`)
  const roles: TeamRole[] = []
  for (const item of input as Record<string, unknown>[]) {
    const label = typeof item?.label === 'string' ? item.label.trim() : ''
    if (!label || Array.from(label).length > 40) throw new RoleProblem('a role label must be 1 to 40 characters')
    const id = typeof item.id === 'string' && item.id ? item.id : roleId(label)
    if (!ID.test(id)) throw new RoleProblem(`invalid role id ${JSON.stringify(id)}`)
    if (roles.some((role) => role.id === id)) throw new RoleProblem(`two roles have the id ${id}`)
    roles.push({ id, label })
  }
  const database = store()
  database.exec('BEGIN')
  try {
    database.prepare('DELETE FROM team_roles WHERE workspace_id = ?').run(workspaceId)
    const insert = database.prepare('INSERT INTO team_roles (workspace_id, id, label, position) VALUES (?, ?, ?, ?)')
    roles.forEach((role, index) => insert.run(workspaceId, role.id, role.label, index))
    const kept = new Set(roles.map((role) => role.id))
    const held = database.prepare('SELECT DISTINCT role FROM team_role_members WHERE workspace_id = ?').all(workspaceId) as { role: string }[]
    const drop = database.prepare('DELETE FROM team_role_members WHERE workspace_id = ? AND role = ?')
    for (const row of held) if (!kept.has(row.role)) drop.run(workspaceId, row.role)
    database.exec('COMMIT')
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
  return roles
}

export function teamRoleHolders(workspaceId: number): { role: string; user_id: number }[] {
  return store().prepare('SELECT role, user_id FROM team_role_members WHERE workspace_id = ?').all(workspaceId) as { role: string; user_id: number }[]
}

/** Gives one member exactly these team roles; ids the team does not define are refused. */
export function setMemberTeamRoles(workspaceId: number, userId: number, input: unknown): string[] {
  if (!Array.isArray(input)) throw new RoleProblem('roles must be a list')
  const defined = new Set(teamRoles(workspaceId).map((role) => role.id))
  const roles = [...new Set(input.map(String))]
  const unknown = roles.find((role) => !defined.has(role))
  if (unknown) throw new RoleProblem(`the team has no role ${unknown}`)
  const database = store()
  database.prepare('DELETE FROM team_role_members WHERE workspace_id = ? AND user_id = ?').run(workspaceId, userId)
  const insert = database.prepare('INSERT INTO team_role_members (workspace_id, role, user_id) VALUES (?, ?, ?)')
  for (const role of roles) insert.run(workspaceId, role, userId)
  return roles
}

/** The team roles one person holds. */
export function memberTeamRoles(workspaceId: number, userId: number): string[] {
  const rows = store().prepare('SELECT role FROM team_role_members WHERE workspace_id = ? AND user_id = ?').all(workspaceId, userId) as { role: string }[]
  return rows.map((row) => row.role)
}
