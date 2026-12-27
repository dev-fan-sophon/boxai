import { boxOf, decideBox, draftBox } from './box.ts'
import type { GatewayUser } from './gateway.ts'
import { prefsOf } from './prefs.ts'
import { createSpace } from './spaces.ts'
import type { Space } from './spaces.ts'
import { db } from './store.ts'
import { findTemplate, FORMER_NAMES } from './templates.ts'
import type { Lang } from './templates.ts'

/**
 * The agents a team finds ready when it enters Ebox. An agent is a Space made
 * from a template, plus a profile: its icon and what it can do, shown as
 * chips; BOARDS says where people find it. Admins edit, archive, and add back
 * agents like any Space; a team is seeded once, so an agent its admins
 * archived never comes back by itself.
 */

type T3 = Record<Lang, string>
const t = (vi: string, en: string, zh: string): T3 => ({ vi, en, zh })

/** `seed`: made for every team on its admin's first visit; the others are made when someone wants them. */
export type AgentPreset = { id: string; template: string; icon: string; seed: boolean; name: T3; summary: T3; capabilities: T3[] }

/**
 * How a team finds a desk: three boards, each a few kinds of work, each with the desks that do it.
 * Meetings are on two boards because people look for them in both; it is the same desk.
 */
export const BOARDS: { id: string; name: T3; groups: { id: string; name: T3; agents: string[] }[] }[] = [
  {
    id: 'people',
    name: t('Nhân sự', 'People', '人事'),
    groups: [
      { id: 'planning', name: t('Hoạch định nhân lực', 'Workforce planning', '人力资源规划'), agents: ['workforce'] },
      { id: 'hiring', name: t('Tuyển dụng', 'Hiring', '招聘与配置'), agents: ['recruiting', 'recruiting_foreign'] },
      { id: 'training', name: t('Đào tạo & phát triển', 'Training & development', '培训与开发'), agents: ['training'] },
      { id: 'performance', name: t('Quản lý hiệu suất', 'Performance', '绩效管理'), agents: ['talent'] },
      { id: 'pay', name: t('Lương & phúc lợi', 'Pay & benefits', '薪酬福利'), agents: ['payroll', 'incentives'] },
      { id: 'labour', name: t('Quan hệ lao động', 'Employment', '劳动关系'), agents: ['leave', 'onboarding', 'contracts', 'relations'] },
    ],
  },
  {
    id: 'office',
    name: t('Hành chính', 'Office', '行政'),
    groups: [
      { id: 'requests', name: t('Yêu cầu hằng ngày', 'Everyday requests', '日常请求'), agents: ['admin', 'vehicles'] },
      { id: 'facilities', name: t('Văn phòng & cơ sở', 'Offices & facilities', '办公空间与设施'), agents: ['facilities'] },
      { id: 'assets', name: t('Tài sản & mua sắm', 'Assets & purchasing', '资产与采购'), agents: ['purchasing', 'assets'] },
      { id: 'reception', name: t('Họp & tiếp khách', 'Meetings & reception', '会务与接待'), agents: ['meetings', 'visitors'] },
      { id: 'policies', name: t('Quy chế & quy trình', 'Policies & procedures', '制度与流程'), agents: ['policies'] },
      { id: 'safety', name: t('Hậu cần & an toàn', 'Logistics & safety', '后勤与安全'), agents: ['safety'] },
      { id: 'culture', name: t('Văn hóa & chăm sóc', 'Culture & care', '文化与员工服务'), agents: ['culture'] },
      { id: 'costs', name: t('Ngân sách & chi phí', 'Budget & costs', '费用与成本'), agents: ['expenses', 'costs'] },
    ],
  },
  {
    id: 'production',
    name: t('Sản xuất', 'Production', '生产'),
    groups: [{ id: 'planning', name: t('Kế hoạch & vật tư', 'Planning & materials', '计划与物料'), agents: ['production'] }],
  },
  {
    id: 'skills',
    name: t('Kỹ năng chung', 'Everyday skills', '通用技能'),
    groups: [{ id: 'skills', name: t('Ai cũng dùng được', 'For everyone', '人人可用'), agents: ['studio', 'meetings', 'compliance'] }],
  },
]

/** A preset takes its name and summary from its template, so the agent and its desk read the same. */
function preset(id: string, seed: boolean, capabilities: T3[]): AgentPreset {
  const template = findTemplate(id)!
  return { id, template: id, icon: template.icon, seed, name: template.name, summary: template.summary, capabilities }
}

export const AGENT_PRESETS: AgentPreset[] = [
  preset('payroll', true, [
    t('Lương & thuế TNCN người Việt, người nước ngoài', 'Local & foreign payroll and PIT', '本地籍/外籍工资个税'),
    t('Tính chi phí đóng BHXH, thuế TNCN', 'Social insurance & PIT cost calculation', '社保个税缴纳成本精算'),
    t('Tư vấn chính sách BHXH, thuế TNCN', 'Social insurance & PIT policy advice', '社保个税政策咨询'),
  ]),
  preset('recruiting', true, [
    t('Chân dung vị trí', 'Role profile', '岗位画像'),
    t('Tự thu CV từ email', 'CVs collected from email', '自动收集邮件简历'),
    t('Chân dung ứng viên', 'Candidate profile', '人才画像'),
    t('Khớp người – việc', 'Candidate–role match', '人岗匹配'),
    t('Tư vấn vị trí', 'Role advice', '岗位咨询'),
    t('AI sàng lọc', 'AI screening', 'AI 初筛'),
    t('Mời phỏng vấn', 'Interview invites', '面试邀约'),
  ]),
  preset('recruiting_foreign', true, [
    t('Chân dung vị trí', 'Role profile', '岗位画像'),
    t('Khớp người – việc', 'Candidate–role match', '人岗匹配'),
    t('AI sàng lọc', 'AI screening', 'AI 初筛'),
    t('Mời phỏng vấn', 'Interview invites', '面试邀约'),
    t('Giấy phép lao động', 'Work permit', '工作许可办理'),
    t('Thẻ tạm trú', 'Residence card (TRC)', '暂住证办理'),
    t('Nhắc hạn giấy tờ', 'Permit expiry reminders', '证照到期提醒'),
  ]),
  preset('compliance', true, [
    t('Tư vấn chính sách lao động', 'Labour policy advice', '劳法政策咨询'),
    t('Tra cứu cơ sở dữ liệu luật lao động', 'Labour-law database search', '劳法数据库查询'),
    t('Mô phỏng phán quyết vụ việc', 'Case ruling simulation', '案例模拟裁决'),
  ]),
  preset('talent', true, [
    t('Giải mã chiến lược với trụ sở', 'Strategy decoding with HQ', '和总部战略解码'),
    t('Năng lực vị trí', 'Role competencies', '岗位胜任力'),
    t('Giá trị vị trí', 'Role value', '岗位价值'),
    t('Chọn người nội bộ', 'Internal selection', '内部选人'),
    t('Đánh giá nhân tài', 'Talent review', '人才盘点'),
    t('Đánh giá quản lý cấp cao', 'Executive assessment', '高管评估'),
    t('Chẩn đoán hiệu suất', 'Effectiveness diagnosis', '人效诊断'),
  ]),
  preset('incentives', true, [
    t('Đề xuất thưởng', 'Bonus proposals', '奖金提案'),
    t('Khen thưởng', 'Recognition', '表彰'),
    t('Duyệt theo hạn mức', 'Approval by limit', '分级审批'),
    t('Nhắc thuế TNCN tiền thưởng', 'Bonus PIT reminders', '奖金个税提醒'),
  ]),
  preset('meetings', true, [
    t('Chép lời ghi âm', 'Recording transcription', '录音转写'),
    t('Biên bản họp', 'Meeting minutes', '会议纪要'),
    t('Việc cần làm thành công việc', 'Action items to tasks', '待办转任务'),
    t('Tóm tắt đa ngôn ngữ', 'Multilingual summaries', '多语言摘要'),
  ]),
  preset('studio', true, [
    t('Poster', 'Posters', '海报'),
    t('Ảnh mạng xã hội', 'Social images', '社媒图'),
    t('Ảnh trình chiếu', 'Slide visuals', '演示配图'),
    t('Ảnh thẻ', 'ID photos', '证件照'),
    t('Tự gắn logo công ty', 'Company logo added', '自动带公司 logo'),
  ]),
  preset('workforce', false, [
    t('Dự báo nhu cầu người', 'Headcount forecast', '人员需求预测'),
    t('Cơ cấu tổ chức', 'Organisation structure', '组织架构'),
    t('Ngân sách nhân lực', 'People budget', '人力成本预算'),
  ]),
  preset('training', false, [
    t('Hoàn thiện tài liệu', 'Improves material', '完善培训资料'),
    t('Phát theo vị trí', 'Handed out by role', '按岗位分发'),
    t('Ai đã học xong', 'Who has finished', '谁学完了'),
  ]),
  preset('expenses', true, [
    t('Chụp hóa đơn là xong', 'Just photograph the invoice', '拍发票就行'),
    t('Đọc sẵn số tiền, ngày', 'Reads amount and date', '自动读金额日期'),
    t('Gửi thẳng người duyệt', 'Straight to the approver', '直接送审'),
  ]),
  preset('vehicles', true, [
    t('Đặt xe bằng một câu', 'Book in one sentence', '一句话约车'),
    t('Gợi ý đi chung', 'Suggests sharing', '提示拼车'),
    t('Lịch xe', 'Trip calendar', '出车安排'),
  ]),
  preset('leave', true, [
    t('Xin nghỉ bằng một câu', 'Ask in one sentence', '一句话请假'),
    t('Tự cộng số ngày', 'Days add up', '天数自动累计'),
    t('Lịch ai đang nghỉ', 'Who is off when', '谁在休假'),
  ]),
  preset('onboarding', false, [
    t('Danh sách nhận việc', 'Onboarding checklist', '入职清单'),
    t('Hồ sơ nhân viên', 'Employee files', '员工档案'),
    t('Nhắc hết thử việc', 'Probation reminders', '试用期提醒'),
  ]),
  preset('contracts', false, [
    t('Nhắc hết hạn', 'Expiry reminders', '到期提醒'),
    t('Đọc điều khoản', 'Reads the terms', '条款提取'),
    t('Gia hạn', 'Renewals', '续签'),
  ]),
  preset('relations', false, [
    t('Nghỉ việc & bàn giao', 'Leaving & handover', '离职与交接'),
    t('Kỷ luật', 'Discipline', '纪律处分'),
    t('Tai nạn lao động', 'Workplace injury', '工伤'),
  ]),
  preset('admin', false, [
    t('Giấy xác nhận', 'Certificates', '开证明'),
    t('Sửa chữa', 'Repairs', '报修'),
    t('Văn phòng phẩm', 'Supplies', '领用品'),
  ]),
  preset('purchasing', false, [
    t('Duyệt theo hạn mức', 'Approval by limit', '分级审批'),
    t('So báo giá', 'Quote comparison', '询价比价'),
    t('Đủ chứng từ', 'Complete documents', '单据齐全'),
  ]),
  preset('facilities', false, [
    t('Hợp đồng thuê', 'Leases', '租赁'),
    t('Bảo trì định kỳ', 'Regular maintenance', '定期维保'),
    t('Sửa sang, chuyển chỗ', 'Fit-outs & moves', '装修搬迁'),
  ]),
  preset('assets', false, [
    t('Tự cấp mã', 'Automatic numbers', '自动编号'),
    t('Kiểm kê', 'Stock-take', '盘点'),
    t('Ai đang giữ', 'Who holds what', '使用人'),
  ]),
  preset('visitors', false, [
    t('Đăng ký khách', 'Guest registration', '来访登记'),
    t('Kế hoạch tiếp đón', 'Reception plan', '接待安排'),
  ]),
  preset('policies', false, [
    t('Soạn quy chế', 'Policy drafting', '制度起草'),
    t('Công văn', 'Official letters', '公文收发'),
    t('Mượn con dấu', 'Seal lending', '印章借用'),
  ]),
  preset('safety', false, [
    t('Phòng cháy', 'Fire safety', '消防'),
    t('Nhà ăn, ký túc xá', 'Canteen & dormitory', '食堂宿舍'),
    t('Xe', 'Vehicles', '车辆'),
  ]),
  preset('culture', false, [
    t('Kế hoạch sự kiện', 'Event plans', '活动策划'),
    t('Truyền thông', 'Company news', '形象宣传'),
    t('Phúc lợi', 'Benefits', '福利关怀'),
  ]),
  preset('costs', false, [
    t('Ngân sách và thực chi', 'Budget vs actual', '预算对比'),
    t('Báo vượt chi', 'Overrun alerts', '超支提醒'),
    t('Gợi ý tiết kiệm', 'Ways to save', '降本建议'),
  ]),
  preset('production', false, [
    t('Đơn nào sẽ trễ', 'Which order will be late', '哪单会晚'),
    t('Thiếu vật tư gì', 'What is short', '缺什么料'),
    t('Nhận đơn gấp được không', 'Can we take a rush order', '能不能插单'),
    t('Nối Kingdee, Yonyou U8', 'Connects Kingdee and Yonyou U8', '连接金蝶、用友 U8'),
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

/**
 * The team's agents in force: preset id → its Space, for Spaces not archived. A desk made from a
 * template by hand counts as that agent when the team has no other.
 */
export function teamAgents(workspaceId: number): Map<string, string> {
  const rows = store()
    .prepare('SELECT a.agent, a.space_id FROM space_agents a JOIN spaces s ON s.id = a.space_id WHERE a.workspace_id = ? AND s.archived = 0 ORDER BY s.created_at')
    .all(workspaceId) as { agent: string; space_id: string }[]
  const result = new Map<string, string>()
  for (const row of rows) if (!result.has(row.agent)) result.set(row.agent, row.space_id)
  const byHand = store()
    .prepare('SELECT id FROM spaces WHERE workspace_id = ? AND archived = 0 AND id NOT IN (SELECT space_id FROM space_agents) ORDER BY created_at')
    .all(workspaceId) as { id: string }[]
  for (const { id } of byHand) {
    const template = boxOf(id).definition.template
    if (template && findPreset(template) && !result.has(template)) result.set(template, id)
  }
  return result
}

/** The template language closest to someone's interface language; Vietnamese until they pick one. */
export function agentLang(userId: number): Lang {
  const lang = prefsOf(userId).lang
  if (lang === 'vi' || lang === 'zh') return lang
  return lang ? 'en' : 'vi'
}

const isAdmin = (user: GatewayUser) => user.workspace?.status === 1 && user.workspace.role === 'admin'

/** Everyone's pay and roster, case files, and plans about people: only those an admin adds see them. Other desks are open to the team. */
const MEMBERS_ONLY = new Set(['payroll', 'workforce', 'costs'])

/** Makes one agent's desk: a Space with its template's goal, and its tracker published as version 1. */
function createAgentSpace(user: GatewayUser, agent: AgentPreset, lang: Lang): Space {
  const template = findTemplate(agent.template)!
  const space = createSpace(user, {
    name: agent.name[lang],
    goal: template.goal[lang],
    visibility: MEMBERS_ONLY.has(agent.template) ? 'members' : 'workspace',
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
      if (!agent.seed) continue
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

/**
 * Desks still carrying a built-in name we have since changed take the new one, in the language they
 * were named in. Only a desk made from that template: a team may call its own desk "Recruiting".
 */
export function renameDesks(): void {
  const database = store()
  for (const [template, former] of Object.entries(FORMER_NAMES)) {
    const current = findTemplate(template)!.name
    for (const names of former) {
      for (const lang of ['vi', 'en', 'zh'] as const) {
        const desks = database.prepare('SELECT id FROM spaces WHERE name = ?').all(names[lang]) as { id: string }[]
        for (const { id } of desks) {
          if (boxOf(id).definition.template === template) database.prepare('UPDATE spaces SET name = ? WHERE id = ?').run(current[lang], id)
        }
      }
    }
  }
}

/** An admin opens an agent the team does not have yet, or no longer has, as a fresh desk. */
export function addAgent(user: GatewayUser, presetId: string): Space {
  if (!isAdmin(user)) throw new AgentProblem('only the team’s admins add agents', 403)
  const agent = findPreset(presetId)
  if (!agent) throw new AgentProblem('unknown agent', 404)
  if (teamAgents(user.workspace!.id).has(agent.id)) throw new AgentProblem('your team already has this agent', 409)
  return inTransaction(() => createAgentSpace(user, agent, agentLang(user.id)))
}
