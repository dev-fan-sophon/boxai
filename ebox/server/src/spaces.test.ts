import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-spaces-'))
// Local development stores uploads on disk and reads text files itself.
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
process.env.EBOX_SUMMARY_MODEL = 'off'
const store = await import('./store.ts')
const spaces = await import('./spaces.ts')
const files = await import('./space-files.ts')
const { spaceFileTools } = await import('./tools/files.ts')

type User = Parameters<typeof spaces.getSpace>[0]
const person = (id: number, workspace: number | null, role: 'admin' | 'member' = 'member', status = 1): User => ({
  id,
  username: `u${id}`,
  role: 1,
  group: 'default',
  workspace: workspace === null ? null : { id: workspace, name: 'T', short_name: 't', status, role },
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 50))

test('a Space and its threads are visible to its team only, and to chosen members when restricted', () => {
  const creator = person(1, 10)
  const teammate = person(2, 10)
  const admin = person(3, 10, 'admin')
  const outsider = person(4, 11)

  const open = spaces.createSpace(creator, { name: 'Q1 payroll', goal: 'File Q1 insurance' })
  const thread = store.createThread(creator.id, 'task', 'm', open.id)
  assert.equal(spaces.threadFor(teammate, thread.id)?.id, thread.id, 'a teammate joins a Space thread')
  assert.equal(spaces.threadFor(outsider, thread.id), undefined, 'another team never sees it')
  assert.equal(spaces.threadFor(person(2, null), thread.id), undefined, 'leaving the team loses access')
  assert.equal(spaces.threadFor(person(2, 10, 'member', 2), thread.id), undefined, 'a disabled team loses access')
  assert.equal(spaces.canDeleteThread(teammate, thread), false)
  assert.equal(spaces.canDeleteThread(admin, thread), true)

  const restricted = spaces.createSpace(creator, { name: 'Salaries', visibility: 'members', members: [5] })
  assert.throws(() => spaces.getSpace(teammate, restricted.id), spaces.SpaceProblem)
  assert.equal(spaces.getSpace(person(5, 10), restricted.id).id, restricted.id)
  assert.equal(spaces.getSpace(admin, restricted.id).id, restricted.id, 'team admins see every Space')
  assert.deepEqual(
    spaces.listSpaces(teammate).map((space) => space.name),
    ['Q1 payroll'],
    'the list hides restricted Spaces'
  )
  assert.throws(() => spaces.updateSpace(teammate, open.id, { name: 'x' }), spaces.SpaceProblem)

  const privateThread = store.createThread(creator.id, 'mine', 'm')
  assert.equal(spaces.threadFor(admin, privateThread.id), undefined, 'private threads stay private, even from admins')
  assert.deepEqual(
    store.listThreads(creator.id, 10).map((item) => item.title),
    ['mine', 'task'],
    'someone finds their desk conversations beside their private ones'
  )
})

test('an archived Space comes back for its creator or a team admin, and for nobody else', () => {
  const creator = person(1, 31)
  const admin = person(2, 31, 'admin')
  const other = person(3, 31)
  const space = spaces.createSpace(creator, { name: 'Old' })
  spaces.archiveSpace(creator, space.id)
  assert.throws(() => spaces.getSpace(creator, space.id), spaces.SpaceProblem)
  assert.deepEqual(spaces.archivedSpaces(other), [])
  assert.throws(() => spaces.restoreSpace(other, space.id), spaces.SpaceProblem)
  assert.deepEqual(spaces.archivedSpaces(admin).map((item) => item.id), [space.id])
  spaces.restoreSpace(admin, space.id)
  assert.equal(spaces.getSpace(other, space.id).name, 'Old')
})

test('the folder finds text without tones, keeps Spaces apart, and forgets deleted files', async () => {
  const user = { id: 1, username: 'u1', group: 'default' }
  const a = spaces.createSpace(person(1, 20), { name: 'A' })
  const b = spaces.createSpace(person(1, 20), { name: 'B' })
  const text = (name: string, body: string) => new File([body], name, { type: 'text/plain' })

  const payroll = await files.addSpaceFile(user, a, text('Bảng lương.txt', 'Tháng Mười\nLương cơ bản: 9.000.000 đ\nPhụ cấp ca đêm'), 'hr/2026')
  await files.addSpaceFile(user, b, text('other.txt', 'Lương cơ bản của nhóm khác'), '')
  await settle()

  assert.equal(payroll.path, 'hr/2026/Bảng lương.txt')
  const hits = files.searchSpaceFiles(a.id, 'luong co ban')
  assert.deepEqual(hits.map((hit) => [hit.path, hit.line]), [['hr/2026/Bảng lương.txt', 2]])
  assert.deepEqual(files.searchSpaceFiles(a.id, 'ca dem').map((hit) => hit.line), [3], '"d" finds "đ"')
  assert.deepEqual(files.searchSpaceFiles(a.id, 'đ').map((hit) => hit.line), [2, 3], 'short queries scan the folder')
  assert.deepEqual(files.searchSpaceFiles(a.id, 'luong co ban', 50, 'contracts'), [], 'a folder filter excludes others')

  const again = await files.addSpaceFile(user, a, text('Bảng lương.txt', 'Lương cơ bản: 9.500.000 đ'), 'hr/2026')
  await settle()
  assert.equal(again.path, payroll.path, 'uploading to a path adds its next version')
  assert.equal(again.version, 2)
  assert.deepEqual(files.fileVersions(a.id, payroll.path).map((file) => [file.version, file.current]), [[2, true], [1, false]])
  assert.deepEqual(files.listSpaceFiles(a.id).map((file) => file.id), [again.id], 'the folder lists the current version once')
  assert.deepEqual(files.searchSpaceFiles(a.id, '9.000.000'), [], 'search reads current versions by default')
  assert.deepEqual(files.searchSpaceFiles(a.id, '9.000.000', 50, '', true).map((hit) => [hit.version, hit.old]), [[1, true]])

  const [list, , read] = spaceFileTools(a.id, () => new Set()) as [ReturnType<typeof spaceFileTools>[number], unknown, ReturnType<typeof spaceFileTools>[number]]
  const page = await read.execute({ path: payroll.path }, undefined as never, {} as never)
  assert.match(JSON.stringify(page), /Bảng lương\.txt · v2/, 'reads cite the version')
  assert.match(JSON.stringify(page), /9\.500\.000/)
  const old = await read.execute({ path: payroll.path, version: 1, offset: 2, limit: 1 }, undefined as never, {} as never)
  assert.match(JSON.stringify(old), /OLD VERSION/)
  assert.match(JSON.stringify(old), /2\\tLương cơ bản: 9\.000\.000/)
  assert.doesNotMatch(JSON.stringify(old), /Phụ cấp/, 'limit stops the read')

  files.deleteSpaceFile(a.id, again.id)
  assert.deepEqual(files.fileVersions(a.id, payroll.path), [], 'deleting a document deletes its versions')
  assert.deepEqual(files.searchSpaceFiles(a.id, 'luong co ban', 50, '', true), [])
  assert.throws(() => files.normalizeFolder('../etc'), spaces.SpaceProblem)
  void list
})

test('a newer document replaces an older one only when a person says so, and then the agent reads the newer', async () => {
  const user = { id: 1, username: 'u1', group: 'default' }
  const space = spaces.createSpace(person(1, 30), { name: 'Rules' })
  const text = (name: string, body: string) => new File([body], name, { type: 'text/plain' })
  const older = await files.addSpaceFile(user, space, text('quy-dinh-phu-cap-2025.txt', 'Phụ cấp ca đêm: 300.000 đ'), 'hr')
  await files.addSpaceFile(user, space, text('hop-dong-thue-xe.txt', 'Thuê xe 2025'), 'hr')
  await files.addSpaceFile(user, space, text('quy-dinh-phu-cap-2025.txt', 'Phụ cấp ca đêm: 300.000 đ'), 'other')
  const newer = await files.addSpaceFile(user, space, text('quy-dinh-phu-cap-2026.txt', 'Phụ cấp ca đêm: 350.000 đ'), 'hr')
  await settle()

  assert.deepEqual(
    files.replacementCandidates(space.id, newer.id).map((file) => file.path),
    [older.path],
    'only a same-folder document whose name differs by the year is a candidate'
  )
  assert.equal(files.searchSpaceFiles(space.id, 'ca dem', 50, 'hr').length, 2, 'both stay active until a person decides')

  const proposal = files.proposeSupersede(space.id, older.path, newer.path, 'Agent', '2026 raises the allowance')
  assert.throws(() => files.proposeSupersede(space.id, older.path, newer.path, 'Agent', 'again'), spaces.SpaceProblem)
  assert.equal(files.searchSpaceFiles(space.id, 'ca dem', 50, 'hr').length, 2, 'a proposal changes nothing by itself')
  files.decideSupersede(space.id, proposal.id, true)

  const replaced = files.getSpaceFile(space.id, older.id)!
  assert.equal(replaced.state, 'superseded')
  assert.equal(replaced.superseded_by, newer.path)
  assert.deepEqual(files.searchSpaceFiles(space.id, 'ca dem', 50, 'hr').map((hit) => hit.path), [newer.path])
  const [list] = spaceFileTools(space.id, () => new Set())
  assert.doesNotMatch(JSON.stringify(await list!.execute({ folder: 'hr' }, undefined as never, {} as never)), /2025/)
  assert.match(JSON.stringify(await list!.execute({ folder: 'hr', include_old: true }, undefined as never, {} as never)), /REPLACED by hr\/quy-dinh-phu-cap-2026/)
  assert.throws(() => files.supersede(space.id, newer.path, newer.path), spaces.SpaceProblem)

  files.reactivate(space.id, older.id)
  assert.equal(files.searchSpaceFiles(space.id, 'ca dem', 50, 'hr').length, 2)
})

test('summaries keep only well-formed parts of what the model answers', () => {
  const parsed = files.parseSummary(
    'Here: {"summary": "Quy định phụ cấp 2026.", "effective_from": "2026-01-01", "key_facts": ["350.000 đ", 7], "due_dates": [{"date": "2026-13-40", "what": "x"}, {"date": "2026-06-30", "what": "Hết hạn"}], "changes": ["300k → 350k"]}'
  )
  assert.deepEqual(parsed, {
    summary: 'Quy định phụ cấp 2026.',
    effective_from: '2026-01-01',
    facts: { key_facts: ['350.000 đ'], due_dates: [{ date: '2026-06-30', what: 'Hết hạn' }], kind: 'other', parties: [], issues: [] },
    changes: '300k → 350k',
  })
  const contract = files.parseSummary(
    '{"kind": "contract", "headline": "Hợp đồng bảo trì", "summary": "x", "amount": "không rõ", "parties": ["A", "", "B"], "issues": ["Điều 2 mâu thuẫn với tóm tắt"]}'
  )!
  assert.deepEqual(
    [contract.facts.kind, contract.facts.headline, contract.facts.amount, contract.facts.parties, contract.facts.issues],
    ['contract', 'Hợp đồng bảo trì', undefined, ['A', 'B'], ['Điều 2 mâu thuẫn với tóm tắt']],
    'an amount without a number is dropped'
  )
  assert.equal(files.parseSummary('{"summary": ""}'), null)
  assert.equal(files.parseSummary('not json'), null)
})
