import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-agents-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const agents = await import('./agents.ts')
const { findTemplate, FORMER_NAMES } = await import('./templates.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const SEEDED = agents.AGENT_PRESETS.filter((agent) => agent.seed)
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})

test('a team is seeded with its agents once, and an archived agent never comes back by itself', () => {
  const admin = person(1, 10, 'admin')
  assert.deepEqual(agents.seedAgents(person(2, 10)), [], 'a member never seeds')
  const made = agents.seedAgents(admin)
  assert.equal(made.length, SEEDED.length)
  const present = agents.teamAgents(10)
  assert.deepEqual([...present.keys()].sort(), SEEDED.map((agent) => agent.id).sort())
  const payroll = spaces.getSpace(admin, present.get('payroll')!)
  assert.equal(payroll.name, findTemplate('payroll')!.name.vi, 'without a chosen language, agents are made in Vietnamese')
  assert.equal(box.boxOf(payroll.id).definition.template, 'payroll', 'its tracker is published from the template')
  assert.equal(agents.agentOf(payroll.id)?.id, 'payroll')

  spaces.archiveSpace(admin, payroll.id)
  assert.deepEqual(agents.seedAgents(admin), [], 'seeding runs once per team')
  assert.equal(agents.teamAgents(10).has('payroll'), false, 'the archived agent stays gone')
  assert.equal(spaces.listSpaces(admin).length, SEEDED.length - 1)

  assert.throws(() => agents.addAgent(person(2, 10), 'payroll'), /admins/)
  const back = agents.addAgent(admin, 'payroll')
  assert.equal(agents.teamAgents(10).get('payroll'), back.id, 'an admin adds it back as a fresh desk')
  assert.throws(() => agents.addAgent(admin, 'payroll'), (error: InstanceType<typeof agents.AgentProblem>) => error.status === 409)
})

test('seeding adopts a desk the team already made from the same template', () => {
  const admin = person(1, 20, 'admin')
  const existing = spaces.createSpace(admin, { name: 'Our hiring' })
  const draft = box.draftBox(existing.id, findTemplate('recruiting')!.box('en'), { name: 'u1', via: 'user' })
  box.decideBox(admin, existing, draft.version, true)
  agents.seedAgents(admin)
  assert.equal(agents.teamAgents(20).get('recruiting'), existing.id)
  assert.equal(spaces.listSpaces(admin).length, SEEDED.length, 'no twin desk is made')
})

test('every desk is on a board, and a desk someone made by hand counts as that agent', () => {
  const listed = new Set(agents.BOARDS.flatMap((board) => board.groups.flatMap((group) => group.agents)))
  assert.deepEqual([...listed].sort(), agents.AGENT_PRESETS.map((agent) => agent.id).sort())
  const admin = person(1, 30, 'admin')
  const leave = spaces.createSpace(admin, { name: 'Nghỉ phép' })
  box.decideBox(admin, leave, box.draftBox(leave.id, findTemplate('leave')!.box('vi'), { name: 'u1', via: 'user' }).version, true)
  assert.equal(agents.teamAgents(30).get('leave'), leave.id)
  assert.throws(() => agents.addAgent(admin, 'leave'), (error: InstanceType<typeof agents.AgentProblem>) => error.status === 409)
})

test('desks with a former built-in name take the new one; a name the team chose stays', () => {
  const admin = person(1, 40, 'admin')
  const former = Object.entries(FORMER_NAMES).flatMap(([template, all]) => all.map((names) => ({ template, name: names.zh })))
  const desks = former.map(({ template, name }) => {
    const desk = spaces.createSpace(admin, { name })
    box.decideBox(admin, desk, box.draftBox(desk.id, findTemplate(template)!.box('zh'), { name: 'u1', via: 'user' }).version, true)
    return { id: desk.id, template }
  })
  const own = spaces.createSpace(admin, { name: '招聘' })
  agents.renameDesks()
  for (const desk of desks) assert.equal(spaces.getSpace(admin, desk.id).name, findTemplate(desk.template)!.name.zh)
  assert.equal(spaces.getSpace(admin, own.id).name, '招聘', 'made by hand, not from the template')
})
