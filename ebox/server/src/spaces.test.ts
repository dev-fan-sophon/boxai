import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-spaces-'))
// Local development stores uploads on disk and reads text files itself.
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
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
    ['mine'],
    'Space threads are not in the private list'
  )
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

  const again = await files.addSpaceFile(user, a, text('Bảng lương.txt', 'v2'), 'hr/2026')
  assert.equal(again.path, 'hr/2026/Bảng lương (2).txt', 'a second upload never replaces the first')

  const [list, , read] = spaceFileTools(a.id) as [ReturnType<typeof spaceFileTools>[number], unknown, ReturnType<typeof spaceFileTools>[number]]
  const listed = await list.execute({ pattern: 'hr/**/*.txt' }, undefined as never, {} as never)
  assert.match(JSON.stringify(listed), /Bảng lương \(2\)\.txt/)
  const page = await read.execute({ path: payroll.path, offset: 2, limit: 1 }, undefined as never, {} as never)
  assert.match(JSON.stringify(page), /2\\tLương cơ bản/)
  assert.doesNotMatch(JSON.stringify(page), /Phụ cấp/, 'limit stops the read')

  files.deleteSpaceFile(a.id, payroll.id)
  assert.deepEqual(files.searchSpaceFiles(a.id, 'luong co ban'), [])
  assert.throws(() => files.normalizeFolder('../etc'), spaces.SpaceProblem)
})
