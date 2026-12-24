import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'

process.env.EBOX_DATA_DIR = mkdtempSync(join(tmpdir(), 'ebox-company-'))
process.env.EBOX_DEV_USER_ID = '1'
process.env.EBOX_DEV_API_KEY = 'test'
const company = await import('./company.ts')
const { aboutLinks, answerQuestion, brandColors, startRead } = await import('./company-read.ts')
const { addAttachment } = await import('./attachments.ts')
const { teamGlossary, ownGlossary } = await import('./glossary.ts')
const { cutIdPhoto, placeLogo } = await import('./pictures.ts')

type User = Parameters<typeof startRead>[0]
const admin = (workspace: number): User => ({ id: 1, username: 'lan', role: 1, group: 'default', workspace: { id: workspace, name: 'T', short_name: 't', status: 1, role: 'admin' } })
const facts = (workspace: number, state: string) => Object.fromEntries(company.companyFacts(workspace).filter((fact) => fact.state === state).map((fact) => [fact.field, fact.value]))

const HOME = { url: 'https://hp-steel.vn/', title: '', text: 'Welcome [About](/gioi-thieu) [News](/tin-tuc) [Shop](https://other.vn/about)' }
const ABOUT = { url: 'https://hp-steel.vn/gioi-thieu', title: '', text: 'Hai Phong Steel. 320 people.' }
const read = {
  name_en: 'Hai Phong Steel JSC', name_vi: 'Công ty CP Thép Hải Phòng', industry: 'Steel frames', products: ['HPS-Frame'], revenue: '2025: 900 tỷ đồng',
  sites: [{ kind: 'hq', name: 'Hải Phòng', address: 'KCN Đình Vũ', headcount: 320 }, { kind: 'branch', name: 'Đồng Nai', address: '', headcount: null }],
}
/** Answers the extraction with `read`, and the ranking check with `ranking`. */
const model = (ranking: unknown) => async (_user: number, system: string) => JSON.stringify(system.includes('ranking') && !system.includes('name_zh') ? ranking : read)
const web = { read: async (urls: string[]) => [HOME, ABOUT].filter((page) => urls.includes(page.url)), search: async () => [{ url: 'https://news.vn/top', title: 'Top steel', text: 'Hai Phong Steel JSC ranked 7th among steel fabricators in 2025.' }] }

test('what Ebox reads waits for the admin, and only then reaches conversations and the glossary', async () => {
  const { done } = startRead(admin(10), 10, { url: 'hp-steel.vn' }, 'vi', model({ ranking: 'Top 7', url: 'https://news.vn/top', quote: 'ranked 7th among steel fabricators' }), web)
  await done
  assert.equal(facts(10, 'proposed').name_en, 'Hai Phong Steel JSC')
  assert.equal(facts(10, 'proposed').ranking, 'Top 7')
  assert.equal(company.companyContext(10, true), undefined, 'a proposal is not a fact')
  assert.deepEqual(teamGlossary(10), [])

  company.decideFacts(10, [], true, 'lan')
  const member = company.companyContext(10, false)!
  assert.match(member, /Công ty CP Thép Hải Phòng/)
  assert.match(member, /https:\/\/news\.vn\/top/, 'the ranking is told with its source')
  assert.doesNotMatch(member, /900 tỷ/, 'revenue stays with admins')
  assert.match(company.companyContext(10, true)!, /900 tỷ/)
  assert.deepEqual(teamGlossary(10).map((term) => term.forms), [{ vi: 'Công ty CP Thép Hải Phòng', en: 'Hai Phong Steel JSC' }, { en: 'HPS-Frame' }])
  assert.deepEqual(ownGlossary(10), [], 'the list admins edit does not take them in')

  company.setAdminsOnly(10, 'name_en', true)
  assert.doesNotMatch(company.companyContext(10, false)!, /JSC/)
  assert.equal(JSON.stringify(teamGlossary(10)).includes('JSC'), false, 'a hidden value does not leak through the glossary')
  company.removeFact(10, 'industry')
  assert.doesNotMatch(company.companyContext(10, true)!, /Steel frames/)
  assert.equal(company.openQuestions(10).some((question) => question.field === 'industry'), false, 'a removed value is not asked for again')
})

test('a ranking the page does not state is not found, whatever the model says', async () => {
  for (const [workspace, answer] of [
    [20, { ranking: 'Number 1 in Vietnam', url: 'https://news.vn/top', quote: 'the largest in Vietnam' }],
    [21, { ranking: 'Number 1 in Vietnam', url: 'https://made-up.vn', quote: 'ranked 7th among steel fabricators' }],
    [22, { ranking: null }],
  ] as const) {
    await startRead(admin(workspace), workspace, { url: 'https://hp-steel.vn/' }, 'vi', model(answer), web).done
    assert.equal(facts(workspace, 'proposed').ranking, undefined)
    assert.ok('ranking' in facts(workspace, 'missing'))
  }
})

test('Ebox asks only for what is missing, one place at a time', async () => {
  await startRead(admin(30), 30, { url: 'hp-steel.vn' }, 'vi', model({ ranking: null }), web).done
  const asked = () => company.openQuestions(30).map((question) => question.site ?? question.field)
  assert.deepEqual(asked(), ['name_zh', 'logo', 'business', 'Đồng Nai', 'upstream', 'downstream'])
  await answerQuestion(admin(30), 30, { field: 'sites', site: 'Đồng Nai', text: 'khoảng 1.200 người' })
  await answerQuestion(admin(30), 30, { field: 'name_zh', text: '海防钢铁股份公司。' })
  company.skipFact(30, 'upstream', 'lan')
  assert.deepEqual(asked(), ['logo', 'business', 'downstream'])
  assert.equal((facts(30, 'proposed').sites as { headcount: number }[])[1]!.headcount, 1200)
  assert.equal(facts(30, 'confirmed').name_zh, '海防钢铁股份公司')
})

test('a website is read from its own pages, and an address that is not one is refused', () => {
  assert.deepEqual(aboutLinks(HOME), ['https://hp-steel.vn/gioi-thieu'])
  for (const url of ['file:///etc/passwd', 'localhost', 'not a site', '']) assert.throws(() => startRead(admin(40), 40, { url }, 'vi', model({}), web), /web address/, url)
})

test('the logo gives its colours and is pasted on unchanged', async () => {
  const mark = await sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: 100, height: 100, channels: 3, background: '#e60012' } }, left: 0, top: 0 }, { input: { create: { width: 60, height: 100, channels: 3, background: '#004098' } }, left: 140, top: 0 }])
    .png()
    .toBuffer()
  assert.deepEqual(await brandColors(mark), ['#e60012', '#004098'])
  const picture = await sharp({ create: { width: 1000, height: 1500, channels: 3, background: '#00aa00' } }).png().toBuffer()
  const poster = sharp((await placeLogo(picture, mark, 'bottom-right')).picture)
  const { data, info } = await poster.raw().toBuffer({ resolveWithObject: true })
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3)]
  assert.deepEqual([info.width, info.height], [1000, 1500])
  // Margin 35, padding 18: the mark (220 × 110) ends at 947, 1447.
  assert.deepEqual(at(940, 1400), [0, 64, 152], 'blue, exactly')
  assert.deepEqual(at(750, 1400), [230, 0, 18], 'red, exactly')
  assert.deepEqual(at(50, 50), [0, 170, 0], 'the rest of the picture is untouched')
  const words = (...tops: number[]) => sharp(picture).composite(tops.map((top) => ({ input: Buffer.from('<svg width="1000" height="150">' + Array.from({ length: 40 }, (_, i) => `<rect x="${i * 25}" y="20" width="10" height="110" fill="#fff"/>`).join('') + '</svg>'), left: 0, top }))).png().toBuffer()
  assert.equal((await placeLogo(await words(30), mark, 'top-left')).place, 'bottom-left', 'words in the asked corner are not covered')
  const crowded = await placeLogo(await words(30, 1320), mark, 'top-left')
  assert.equal(crowded.place, 'above')
  assert.ok((await sharp(crowded.picture).metadata()).height! > 1500, 'the picture keeps its full height under the band')
  const photo = await sharp(await cutIdPhoto(picture, '3x4')).metadata()
  assert.deepEqual([photo.width, photo.height, photo.density], [709, 945, 600])
})

test('an uploaded picture is taken as the logo', async () => {
  const upload = await addAttachment({ id: 1, group: 'default' }, new File([new Uint8Array(await sharp({ create: { width: 40, height: 40, channels: 3, background: '#e60012' } }).png().toBuffer())], 'logo.png', { type: 'image/png' }))
  await startRead(admin(60), 60, { attachment_id: upload.id }, 'vi', model({}), web).done
  assert.deepEqual(facts(60, 'proposed'), { logo: { attachment: upload.id }, colors: ['#e60012'] })
})
