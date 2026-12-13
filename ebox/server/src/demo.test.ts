import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Hono } from 'hono'

process.env.EBOX_DEMO_CODE = 'hai-phong-2026'
process.env.EBOX_DEMO_USER_ID = '4242'
process.env.INTERNAL_SERVICE_SECRET = 'test-secret'
const { demo } = await import('./demo.ts')
const { sessionAuth } = await import('./auth.ts')
const { actAsHeaders } = await import('./gateway.ts')
const { assertConfig } = await import('./config.ts')
type AuthEnv = import('./auth.ts').AuthEnv

// The demo in front of a stand-in for the app: a page, and an API that says who is asking.
const app = new Hono()
app.route('/', demo)
app.get('/ebox/', (c) => c.text('the app'))
const api = new Hono<AuthEnv>()
api.use('*', sessionAuth)
api.get('/me', (c) => c.json(c.get('user')))
app.route('/ebox-api', api)

const cookies = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')

test('without the access code a visitor sees no page and no data; with it they get in', async () => {
  const page = await app.request('/ebox/')
  assert.equal(page.status, 401)
  assert.doesNotMatch(await page.text(), /the app/)
  assert.equal((await app.request('/ebox-api/me')).status, 401)
  assert.equal((await app.request('/api/workspace/members')).status, 401)
  // A cookie somebody made up is not the code.
  assert.equal((await app.request('/ebox-api/me', { headers: { Cookie: 'demo_access=hai-phong-2026' } })).status, 401)

  const refused = await app.request('/enter?code=hai-phong-2027')
  assert.equal(refused.status, 401)
  assert.equal(cookies(refused), '')

  const entered = await app.request('/enter', { method: 'POST', body: new URLSearchParams({ code: ' hai-phong-2026 ' }) })
  assert.equal(entered.status, 302)
  assert.equal(entered.headers.get('location'), '/ebox/')
  const access = cookies(entered)
  assert.equal(await (await app.request('/ebox/', { headers: { Cookie: access } })).text(), 'the app')
})

test('a visitor is the team’s admin until they pick one of its people, and each person sees their own role', async () => {
  const access = cookies(await app.request('/enter?code=hai-phong-2026'))
  const me = async (cookie: string) => (await (await app.request('/ebox-api/me', { headers: { Cookie: cookie } })).json()) as { id: number; username: string; workspace: { id: number; role: string } }
  const first = await me(access)
  assert.equal(first.username, '林岚')
  assert.equal(first.workspace.role, 'admin')

  const picked = await app.request('/as/2', { headers: { Cookie: access } })
  assert.equal(picked.status, 302)
  const asSecond = `${access}; ${cookies(picked)}`
  const second = await me(asSecond)
  assert.equal(second.username, 'Minh Anh')
  assert.equal(second.workspace.role, 'member')
  assert.equal(second.workspace.id, (await me(access)).workspace.id, 'everyone is in the same team')

  // Somebody who is not on the team is nobody new.
  assert.equal((await me(`${access}; demo_person=9`)).id, 1)
  const team = (await (await app.request('/api/workspace', { headers: { Cookie: asSecond } })).json()) as { data: { role: string } }
  assert.equal(team.data.role, 'member')
})

test('ten wrong codes from one address lock it out, even with the right code, and nobody else', async () => {
  const from = (address: string, code: string) => app.request(`/enter?code=${code}`, { headers: { 'X-Real-IP': address } })
  for (let i = 0; i < 10; i += 1) assert.equal((await from('203.0.113.7', `guess-${i}`)).status, 401)
  assert.equal((await from('203.0.113.7', 'hai-phong-2026')).status, 429)
  assert.equal((await from('203.0.113.8', 'hai-phong-2026')).status, 302)
})

test('everything the gateway does for a demo visitor runs as the demo’s one account', () => {
  assert.equal(actAsHeaders(1)['X-BoxAI-Act-As-User'], '4242')
  assert.equal(actAsHeaders(3)['X-BoxAI-Act-As-User'], '4242')
})

test('a demo will not start with a short code or without the account that pays', () => {
  process.env.TAVILY_API_KEY = 'test'
  assert.doesNotThrow(assertConfig)
  process.env.EBOX_DEMO_USER_ID = ''
  assert.throws(assertConfig, /EBOX_DEMO_USER_ID is required/)
  process.env.EBOX_DEMO_USER_ID = '4242'
  process.env.EBOX_DEMO_CODE = 'short'
  assert.throws(assertConfig, /at least 8 characters/)
  process.env.EBOX_DEMO_CODE = ''
  assert.throws(assertConfig, /only applies with EBOX_DEMO_CODE/)
})
