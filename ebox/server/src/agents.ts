import { boxOf, decideBox, draftBox } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { prefsOf } from './prefs.ts'
import { createSpace } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'
import { findTemplate } from './templates.ts'
import type { Lang } from './templates.ts'

/**
 * The agents a team finds ready when it enters Ebox. An agent is a Space made
 * from a template, plus a profile: its icon, the expert team it belongs to,
 * and what it can do, shown as chips. Admins edit, archive, and add back
 * agents like any Space; a team is seeded once, so an agent its admins
 * archived never comes back by itself.
 */

type T3 = Record<Lang, string>
const t = (vi: string, en: string, zh: string): T3 => ({ vi, en, zh })

export type AgentTeam = { id: string; name: T3 }
export type AgentPreset = { id: string; template: string; icon: string; team: string; name: T3; summary: T3; capabilities: T3[] }

export const AGENT_TEAMS: AgentTeam[] = [
  { id: 'payroll', name: t('Đội lương & bảo hiểm', 'Payroll & insurance team', '薪酬社保团') },
  { id: 'hiring', name: t('Đội tuyển dụng', 'Hiring team', '招聘团') },
  { id: 'labour', name: t('Đội luật lao động', 'Labour law team', '劳法团') },
  { id: 'talent', name: t('Đội nhân tài & hiệu suất', 'Talent & effectiveness team', '人才人效团') },
  { id: 'office', name: t('Trợ lý văn phòng', 'Office assistants', '办公助手') },
]

/** A preset takes its name and summary from its template, so the agent and its desk read the same. */
function preset(id: string, team: string, capabilities: T3[]): AgentPreset {
  const template = findTemplate(id)!
  return { id, template: id, icon: template.icon, team, name: template.name, summary: template.summary, capabilities }
}

export const AGENT_PRESETS: AgentPreset[] = [
  preset('payroll', 'payroll', [
    t('Lương & thuế TNCN người Việt, người nước ngoài', 'Local & foreign payroll and PIT', '本地籍/外籍工资个税'),
    t('Tính chi phí đóng BHXH, thuế TNCN', 'Social insurance & PIT cost calculation', '社保个税缴纳成本精算'),
    t('Tư vấn chính sách BHXH, thuế TNCN', 'Social insurance & PIT policy advice', '社保个税政策咨询'),
  ]),
  preset('recruiting', 'hiring', [
    t('Chân dung vị trí', 'Role profile', '岗位画像'),
    t('Tự thu CV từ email', 'CVs collected from email', '自动收集邮件简历'),
    t('Chân dung ứng viên', 'Candidate profile', '人才画像'),
    t('Khớp người – việc', 'Candidate–role match', '人岗匹配'),
    t('Tư vấn vị trí', 'Role advice', '岗位咨询'),
    t('AI sàng lọc', 'AI screening', 'AI 初筛'),
    t('Mời phỏng vấn', 'Interview invites', '面试邀约'),
  ]),
  preset('recruiting_foreign', 'hiring', [
    t('Chân dung vị trí', 'Role profile', '岗位画像'),
    t('Khớp người – việc', 'Candidate–role match', '人岗匹配'),
    t('AI sàng lọc', 'AI screening', 'AI 初筛'),
    t('Mời phỏng vấn', 'Interview invites', '面试邀约'),
    t('Giấy phép lao động', 'Work permit', '工作许可办理'),
    t('Thẻ tạm trú', 'Residence card (TRC)', '暂住证办理'),
    t('Nhắc hạn giấy tờ', 'Permit expiry reminders', '证照到期提醒'),
  ]),
  preset('compliance', 'labour', [
    t('Tư vấn chính sách lao động', 'Labour policy advice', '劳法政策咨询'),
    t('Tra cứu cơ sở dữ liệu luật lao động', 'Labour-law database search', '劳法数据库查询'),
    t('Mô phỏng phán quyết vụ việc', 'Case ruling simulation', '案例模拟裁决'),
  ]),
  preset('talent', 'talent', [
    t('Giải mã chiến lược với trụ sở', 'Strategy decoding with HQ', '和总部战略解码'),
    t('Năng lực vị trí', 'Role competencies', '岗位胜任力'),
    t('Giá trị vị trí – hoạch định nhân lực', 'Role value & workforce planning', '岗位价值-劳动力规划'),
    t('Chọn người nội bộ', 'Internal selection', '内部选人'),
    t('Đánh giá nhân tài', 'Talent review', '人才盘点'),
    t('Đánh giá quản lý cấp cao', 'Executive assessment', '高管评估'),
    t('Chẩn đoán hiệu suất', 'Effectiveness diagnosis', '人效诊断'),
  ]),
  preset('incentives', 'talent', [
    t('Đề xuất thưởng', 'Bonus proposals', '奖金提案'),
    t('Khen thưởng', 'Recognition', '表彰'),
    t('Duyệt theo hạn mức', 'Approval by limit', '分级审批'),
    t('Nhắc thuế TNCN tiền thưởng', 'Bonus PIT reminders', '奖金个税提醒'),
  ]),
  preset('meetings', 'office', [
    t('Chép lời ghi âm', 'Recording transcription', '录音转写'),
    t('Biên bản họp', 'Meeting minutes', '会议纪要'),
    t('Việc cần làm thành công việc', 'Action items to tasks', '待办转任务'),
    t('Tóm tắt đa ngôn ngữ', 'Multilingual summaries', '多语言摘要'),
  ]),
  preset('studio', 'office', [
    t('Poster', 'Posters', '海报'),
    t('Ảnh mạng xã hội', 'Social images', '社媒图'),
    t('Ảnh trình chiếu', 'Slide visuals', '演示配图'),
    t('Kiểm tra nhận diện thương hiệu', 'Brand check', '品牌规范校对'),
  ]),
]

export class AgentProblem extends Error {
  readonly status: 400 | 403 | 404 | 409
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400) {
    super(message)
    this.status = status
  }
}

let ready = false
function store() {
  const database = db()
  if (ready) return database
  database.exec(`
    CREATE TABLE IF NOT EXISTS agent_seeds (
      workspace_id INTEGER PRIMARY KEY,
      seeded_by INTEGER NOT NULL,
      seeded_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS space_agents (
      space_id TEXT PRIMARY KEY,
      workspace_id INTEGER NOT NULL,
      agent TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS space_agents_workspace ON space_agents (workspace_id, agent);
  `)
  ready = true
  return database
}

export function findPreset(id: unknown): AgentPreset | undefined {
  return AGENT_PRESETS.find((item) => item.id === id)
}

/** The agent profile of a Space, if it is one. */
export function agentOf(spaceId: string): AgentPreset | undefined {
  const row = store().prepare('SELECT agent FROM space_agents WHERE space_id = ?').get(spaceId) as { agent: string } | undefined
  return row ? findPreset(row.agent) : undefined
}

/** The team's agents in force: preset id → its Space, for Spaces not archived. */
export function teamAgents(workspaceId: number): Map<string, string> {
  const rows = store()
    .prepare('SELECT a.agent, a.space_id FROM space_agents a JOIN spaces s ON s.id = a.space_id WHERE a.workspace_id = ? AND s.archived = 0 ORDER BY s.created_at')
    .all(workspaceId) as { agent: string; space_id: string }[]
  const result = new Map<string, string>()
  for (const row of rows) if (!result.has(row.agent)) result.set(row.agent, row.space_id)
  return result
}

/** The template language closest to someone's interface language; Vietnamese until they pick one. */
export function agentLang(userId: number): Lang {
  const lang = prefsOf(userId).lang
  if (lang === 'vi' || lang === 'zh') return lang
  return lang ? 'en' : 'vi'
}

const isAdmin = (user: GatewayUser) => user.workspace?.status === 1 && user.workspace.role === 'admin'

/** Makes one agent's desk: a Space with its template's goal, and its tracker published as version 1. */
function createAgentSpace(user: GatewayUser, agent: AgentPreset, lang: Lang): Space {
  const template = findTemplate(agent.template)!
  const space = createSpace(user, {
    name: agent.name[lang],
    goal: template.goal[lang],
    // Payroll holds everyone's pay and roster: only the people an admin adds see it; the other agents are open to the team.
    visibility: agent.template === 'payroll' ? 'members' : 'workspace',
  })
  const draft = draftBox(space.id, template.box(lang), { name: user.username, via: 'user' }, template.name[lang])
  decideBox(user, space, draft.version, true)
  store().prepare('INSERT INTO space_agents (space_id, workspace_id, agent) VALUES (?, ?, ?)').run(space.id, space.workspace_id, agent.id)
  return space
}

function inTransaction<T>(work: () => T): T {
  const database = store()
  const own = !database.isTransaction
  if (own) database.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    if (own) database.exec('COMMIT')
    return result
  } catch (error) {
    if (own) database.exec('ROLLBACK')
    throw error
  }
}

/**
 * The first time an admin of an active team arrives, its agents are made: one Space per preset in
 * the admin's language. A desk the team already made from the same template becomes that agent
 * instead of getting a twin. Runs once per team; returns the Spaces it made or adopted.
 */
export function seedAgents(user: GatewayUser): string[] {
  if (!isAdmin(user)) return []
  const workspaceId = user.workspace!.id
  const database = store()
  if (database.prepare('SELECT 1 FROM agent_seeds WHERE workspace_id = ?').get(workspaceId)) return []
  const lang = agentLang(user.id)
  return inTransaction(() => {
    database.prepare('INSERT INTO agent_seeds (workspace_id, seeded_by, seeded_at) VALUES (?, ?, ?)').run(workspaceId, user.id, Date.now())
    const existing = database.prepare('SELECT id FROM spaces WHERE workspace_id = ? AND archived = 0 AND id NOT IN (SELECT space_id FROM space_agents) ORDER BY created_at').all(workspaceId) as { id: string }[]
    const adopted = new Set<string>()
    const result: string[] = []
    for (const agent of AGENT_PRESETS) {
      const same = existing.find((space) => !adopted.has(space.id) && boxOf(space.id).definition.template === agent.template)
      if (same) {
        adopted.add(same.id)
        database.prepare('INSERT INTO space_agents (space_id, workspace_id, agent) VALUES (?, ?, ?)').run(same.id, workspaceId, agent.id)
        result.push(same.id)
        continue
      }
      result.push(createAgentSpace(user, agent, lang).id)
    }
    return result
  })
}

/** An admin brings back an agent the team no longer has, as a fresh desk. */
export function addAgent(user: GatewayUser, presetId: string): Space {
  if (!isAdmin(user)) throw new AgentProblem('only the team’s admins add agents', 403)
  const agent = findPreset(presetId)
  if (!agent) throw new AgentProblem('unknown agent', 404)
  if (teamAgents(user.workspace!.id).has(agent.id)) throw new AgentProblem('your team already has this agent', 409)
  return inTransaction(() => createAgentSpace(user, agent, agentLang(user.id)))
}
