import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-portal-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
const spaces = await import('./spaces.ts')
const box = await import('./box.ts')
const records = await import('./records.ts')
const roles = await import('./roles.ts')
const attachments = await import('./attachments.ts')
const intake = await import('./intake.ts')
const grants = await import('./member-suggest.ts')
const portal = await import('./portal.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number, role: 'admin' | 'member' = 'member'): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role },
})

function employees(manager: User, space: ReturnType<typeof spaces.createSpace>) {
  const definition = {
    ...box.DEFAULT_BOX,
    records: {
      label: 'Employee',
      title: 'name',
      key: ['code'],
      fields: [
        { id: 'name', label: 'Name', type: 'text' },
        { id: 'code', label: 'Employee no.', type: 'text' },
        { id: 'email', label: 'Email', type: 'text' },
        { id: 'start', label: 'Start date', type: 'date' },
        { id: 'salary', label: 'Salary', type: 'number' },
      ],
      private: ['salary'],
    },
  }
  const draft = box.draftBox(space.id, definition, { name: 'u1', via: 'user' })
  box.decideBox(manager, space, draft.version, true)
}

async function settled(user: User, id: string, ask: Parameters<typeof intake.listIntake>[1]) {
  for (let tries = 0; tries < 100; tries += 1) {
    const item = intake.listIntake(user, ask).find((entry) => entry.id === id)!
    if (item.status !== 'reading' && item.status !== 'routing') return item
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('intake did not settle')
}

test('an upload the model is sure about is filed into the Space folder; an unsure one waits for the person, and only writable Spaces count', async () => {
  const user = person(1, 60)
  const hr = spaces.createSpace(user, { name: 'HR' })
  const other = person(9, 60)
  const payroll = spaces.createSpace(other, { name: 'Payroll', visibility: 'members', members: [1] })
  spaces.setSpacePerson(other, payroll, 1, 'viewer', [1, 9])
  const ask: Parameters<typeof intake.processIntake>[2] = async (_userId, _system, message) => {
    const sure = message.includes('policy.txt')
    return JSON.stringify({
      summary: 'a document',
      suggestions: [
        { space_id: payroll.id, folder: 'pay', confidence: 0.99, about: 'file', reason: 'not writable' },
        { space_id: hr.id, folder: sure ? 'knowledge' : 'cv', confidence: sure ? 0.9 : 0.6, about: sure ? 'file' : 'record', reason: 'hr' },
        { space_id: 'nowhere', folder: 'x', confidence: 1 },
      ],
    })
  }
  const upload = async (name: string, text: string) => attachments.addAttachment(user, new File([text], name, { type: 'text/plain' }))

  const policy = intake.startIntake(user, (await upload('policy.txt', 'Leave policy 2027')).id, ask)
  const filed = await settled(user, policy.id, ask)
  assert.equal(filed.status, 'filed')
  assert.equal(filed.auto, true)
  assert.equal(filed.space_id, hr.id)
  assert.equal(filed.path, 'knowledge/policy.txt')
  assert.deepEqual(filed.suggestions.map((item) => item.space_id), [hr.id], 'a Space the uploader only views is no candidate')

  const cv = intake.startIntake(user, (await upload('lan-cv.txt', 'Nguyen Thi Lan, CV')).id, ask)
  const waiting = await settled(user, cv.id, ask)
  assert.equal(waiting.status, 'pending')
  assert.equal(waiting.file_id, null)
  assert.equal(waiting.suggestions[0]!.about, 'record')
  await assert.rejects(intake.confirmIntake(user, cv.id, { space_id: payroll.id, folder: '' }), /only view/)
  const confirmed = await intake.confirmIntake(user, cv.id, { space_id: hr.id, folder: waiting.suggestions[0]!.folder })
  assert.equal(confirmed.status, 'filed')
  assert.equal(confirmed.auto, false)
  assert.equal(confirmed.path, 'cv/lan-cv.txt')
})

test('a bound employee sees every field of their own record, a colleague does not, and a change they ask for waits until a manager takes it', () => {
  const manager = person(1, 61)
  const lan = person(2, 61)
  const minh = person(3, 61)
  const space = spaces.createSpace(manager, { name: 'People' })
  employees(manager, space)
  const record = records.createRecord(space, { id: 1, name: 'u1', via: 'user', private: true }, { name: 'Lan', code: 'NV-1', email: 'lan@x.vn', salary: 9_000_000 }).record!

  assert.deepEqual(records.bindingHints(space.id, [{ user_id: 2, email: 'LAN@x.vn' }, { user_id: 3, name: 'Minh' }]).map((hint) => [hint.user_id, hint.by]), [[2, 'email']])
  assert.throws(() => records.bindRecord(lan, space, record, 2, [1, 2, 3]), /managers/)
  const bound = records.bindRecord(manager, space, record, 2, [1, 2, 3])
  assert.deepEqual(records.recordsOfUser(61, 2).map((item) => item.id), [record.id])
  assert.equal(records.recordView(lan, space, bound).values.salary, 9_000_000, 'the employee sees their own private field')
  assert.equal(records.recordView(minh, space, bound).values.salary, undefined, 'a colleague does not')
  assert.equal(records.recordValues(minh, space, bound).some((value) => value.field === 'salary'), false)
  assert.equal(portal.myRecords(lan)[0]!.record.values.salary, 9_000_000)

  assert.throws(() => records.requestChange(minh, space, bound, 'email', 'm@x.vn'), /your own record/)
  const request = records.requestChange(lan, space, bound, 'email', 'lan.nguyen@x.vn')
  assert.equal(request.state, 'proposed')
  assert.equal(records.findRecord(space.id, record.id)!.values.email, 'lan@x.vn', 'a request is not a value yet')
  const proposal = records.recordValues(manager, space, bound).find((value) => value.id === request.id)!
  assert.equal(proposal.state, 'proposed')
  assert.equal(proposal.by_name, 'u2')
  const decided = records.decideValue(manager, space, records.findRecord(space.id, record.id)!, request.id, true)
  assert.equal(decided.values.email, 'lan.nguyen@x.vn')
  assert.equal(portal.myRequests(lan)[0]!.state, 'confirmed')
})

test('a grant kept on an invite link is applied once when that person joins the team', () => {
  const admin = person(1, 62, 'admin')
  const payroll = spaces.createSpace(admin, { name: 'Payroll', visibility: 'members' })
  const hiring = spaces.createSpace(admin, { name: 'Hiring', visibility: 'members' })
  roles.setTeamRoles(62, [{ id: 'hr', label: 'HR' }])
  const suggestion = grants.readSuggestion(
    JSON.stringify({ name: 'Lan', team_roles: ['hr', 'nobody'], new_role: 'Recruiter', spaces: [{ space_id: hiring.id, role: 'member' }, { space_id: payroll.id, role: 'none' }], monthly_limit_usd: 0 }),
    62,
    [payroll, hiring]
  )
  assert.deepEqual(suggestion.team_roles, ['hr', 'recruiter'], 'unknown role ids are dropped and a new role is proposed')
  assert.deepEqual(suggestion.new_roles, [{ id: 'recruiter', label: 'Recruiter' }])

  const saved = grants.saveGrant(admin, { label: 'Lan', invite_id: 7, grant: suggestion })
  assert.equal(saved.state, 'waiting')
  assert.deepEqual(grants.claimGrants(62, [{ user_id: 1 }, { user_id: 5 }], [{ user_id: 5, invite_id: 8, created_at: Math.floor(Date.now() / 1000) }]), [], 'another link')
  const applied = grants.claimGrants(62, [{ user_id: 1 }, { user_id: 5 }], [{ user_id: 5, invite_id: 7, created_at: Math.floor(Date.now() / 1000) }])
  assert.deepEqual(applied.map((grant) => [grant.state, grant.user_id]), [['applied', 5]])
  assert.deepEqual(roles.memberTeamRoles(62, 5).sort(), ['hr', 'recruiter'])
  const lan = person(5, 62)
  assert.equal(spaces.spaceRole(lan, hiring), 'member')
  assert.equal(spaces.spaceRole(lan, payroll), null, 'kept out of payroll')
  assert.deepEqual(grants.claimGrants(62, [{ user_id: 1 }, { user_id: 5 }], [{ user_id: 5, invite_id: 7, created_at: Math.floor(Date.now() / 1000) }]), [], 'applied once')
})
