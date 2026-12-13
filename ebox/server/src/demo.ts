import { createHash, timingSafeEqual } from 'node:crypto'

import { Hono } from 'hono'
import type { Context } from 'hono'

import { config } from './config.ts'
import type { GatewayUser, TeamMember } from './gateway.ts'

/**
 * The public demo, on when EBOX_DEMO_CODE is set. Nobody signs in: a visitor
 * who knows the access code is one of the demo team's three people and can
 * switch between them. The team lives on the gateway in production, which a
 * demo has no accounts on, so this module answers the gateway's team and
 * account paths the web app reads. The IDs match the demo's seed data.
 */

const WORKSPACE = { id: 91, name: 'Hải Phòng · 海防工厂', short_name: 'haiphong', status: 1 }
const JOINED = Date.parse('2026-11-02T02:00:00Z') / 1000
const PEOPLE = [
  { id: 1, username: '林岚', email: 'lan.lin@haiphong-factory.example', role: 'admin', month_used: 3_180_000 },
  { id: 2, username: 'Minh Anh', email: 'minhanh@haiphong-factory.example', role: 'member', month_used: 1_420_000 },
  { id: 3, username: 'Alex', email: 'alex@haiphong-factory.example', role: 'member', month_used: 960_000 },
] as const

const ACCESS_COOKIE = 'demo_access'
const PERSON_COOKIE = 'demo_person'
const cookieValue = (header: string | undefined, name: string) =>
  (header ?? '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? ''

const proof = (code: string) => createHash('sha256').update(`ebox-demo:${code}`).digest('hex')
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

/** Whether the request carries the cookie a correct access code leaves. */
export function hasDemoAccess(cookie: string | undefined): boolean {
  return config.demoCode !== '' && same(cookieValue(cookie, ACCESS_COOKIE), proof(config.demoCode))
}

const personOf = (cookie: string | undefined) => PEOPLE.find((person) => String(person.id) === cookieValue(cookie, PERSON_COOKIE)) ?? PEOPLE[0]

/** The demo person a request acts as: the one the visitor picked, the team's admin until they pick. */
export function demoPerson(cookie: string | undefined): GatewayUser {
  const person = personOf(cookie)
  return { id: person.id, username: person.username, role: 1, group: 'default', agent_allowed: true, workspace: { ...WORKSPACE, role: person.role } }
}

export const demoTeam = (): TeamMember[] => PEOPLE.map((person) => ({ user_id: person.id, username: person.username, display_name: person.username }))

/** What the web app needs to offer switching between the demo's people. */
export const demoPeople = () => PEOPLE.map((person) => ({ id: person.id, username: person.username }))

const setCookie = (c: Context, name: string, value: string, maxAge: number, httpOnly: boolean) =>
  c.header(
    'Set-Cookie',
    `${name}=${value}; Path=/; Max-Age=${maxAge}; SameSite=Lax${httpOnly ? '; HttpOnly' : ''}${c.req.header('x-forwarded-proto') === 'https' ? '; Secure' : ''}`,
    { append: true }
  )

// Wrong codes per address: the code is long enough that guessing is hopeless, this only keeps the log quiet.
const MAX_WRONG = 10
const WINDOW_MS = 10 * 60_000
const wrong = new Map<string, { count: number; until: number }>()
function tooManyWrong(address: string): boolean {
  const entry = wrong.get(address)
  return entry !== undefined && entry.until > Date.now() && entry.count >= MAX_WRONG
}
function countWrong(address: string): void {
  const entry = wrong.get(address)
  if (wrong.size > 10_000) wrong.clear()
  if (!entry || entry.until <= Date.now()) wrong.set(address, { count: 1, until: Date.now() + WINDOW_MS })
  else entry.count += 1
}

const TEXTS = {
  zh: {
    title: 'Ebox 演示',
    lead: '输入访问码进入演示',
    code: '访问码',
    enter: '进入',
    wrong: '访问码不对，请再试一次。',
    locked: '尝试次数过多，请十分钟后再试。',
    note: '这是公开的演示环境：内容对所有访客可见，每天重置。请不要上传真实资料。',
  },
  vi: {
    title: 'Ebox bản demo',
    lead: 'Nhập mã truy cập để vào bản demo',
    code: 'Mã truy cập',
    enter: 'Vào',
    wrong: 'Mã truy cập không đúng, vui lòng thử lại.',
    locked: 'Thử quá nhiều lần. Vui lòng thử lại sau mười phút.',
    note: 'Đây là môi trường demo công khai: mọi khách đều thấy nội dung và dữ liệu được đặt lại mỗi ngày. Vui lòng không tải lên tài liệu thật.',
  },
  en: {
    title: 'Ebox demo',
    lead: 'Enter the access code to open the demo',
    code: 'Access code',
    enter: 'Enter',
    wrong: 'That code is not right. Try again.',
    locked: 'Too many attempts. Try again in ten minutes.',
    note: 'This is a public demo: every visitor sees its content, and it is reset every day. Do not upload real documents.',
  },
}

function gatePage(c: Context, problem?: 'wrong' | 'locked') {
  const accept = (c.req.header('accept-language') ?? '').toLowerCase()
  const lang = accept.startsWith('zh') ? 'zh' : accept.startsWith('vi') ? 'vi' : 'en'
  const t = TEXTS[lang]
  return c.html(
    `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${t.title}</title>
<style>
  :root { color-scheme: light dark; --bg: #f4f4f6; --card: #fff; --ink: #111; --soft: #6b7280; --line: #e5e7eb; --accent: #0a7aff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0f1012; --card: #1a1b1e; --ink: #f4f4f5; --soft: #9ca3af; --line: #2c2d31; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--ink);
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans", sans-serif; }
  main { width: 100%; max-width: 380px; padding: 32px 28px; border-radius: 24px; background: var(--card); box-shadow: 0 12px 40px rgba(0,0,0,.08); }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 650; font-size: 18px; }
  .brand img { width: 32px; height: 32px; border-radius: 8px; }
  h1 { margin: 22px 0 16px; font-size: 20px; font-weight: 650; }
  label { display: block; margin-bottom: 6px; font-size: 13px; color: var(--soft); }
  input { width: 100%; height: 46px; padding: 0 14px; border: 1px solid var(--line); border-radius: 12px; background: transparent; color: inherit;
    font: inherit; letter-spacing: .08em; }
  input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  button { width: 100%; height: 46px; margin-top: 12px; border: 0; border-radius: 12px; background: var(--accent); color: #fff; font: inherit; font-weight: 600; cursor: pointer; }
  button:active { transform: scale(.985); }
  .problem { margin: 12px 0 0; font-size: 14px; color: #dc2626; }
  .note { margin: 20px 0 0; font-size: 13px; color: var(--soft); }
</style>
</head>
<body>
<main>
  <div class="brand"><img src="/ebox/logo.png" alt="">Ebox</div>
  <h1>${t.lead}</h1>
  <form method="post" action="/enter">
    <label for="code">${t.code}</label>
    <input id="code" name="code" autocomplete="off" autocapitalize="none" spellcheck="false" required autofocus>
    <button type="submit">${t.enter}</button>
  </form>
  ${problem ? `<p class="problem" role="alert">${t[problem]}</p>` : ''}
  <p class="note">${t.note}</p>
</main>
</body>
</html>`,
    problem === 'locked' ? 429 : 401
  )
}

/** Lets a visitor with the right code in, and tells one without it why not. */
function enter(c: Context, code: string) {
  const address = c.req.header('x-real-ip') ?? 'unknown'
  if (tooManyWrong(address)) return gatePage(c, 'locked')
  if (!same(proof(code.trim()), proof(config.demoCode))) {
    countWrong(address)
    return gatePage(c, 'wrong')
  }
  setCookie(c, ACCESS_COOKIE, proof(config.demoCode), 30 * 86400, true)
  return c.redirect('/ebox/')
}

const ok = (data?: unknown) => ({ success: true, data })
const OPEN = new Set(['/ebox/logo.png', '/ebox/favicon.ico', '/ebox/apple-touch-icon.png'])

/** Mounted before every other route: the gate, then the demo's own pages and the gateway paths it stands in for. */
export const demo = new Hono()

// A link that carries the code opens the demo in one tap.
demo.get('/enter', (c) => enter(c, c.req.query('code') ?? ''))
demo.post('/enter', async (c) => {
  const form = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>)
  return enter(c, typeof form.code === 'string' ? form.code : '')
})

demo.use('*', async (c, next) => {
  if (hasDemoAccess(c.req.header('cookie')) || OPEN.has(c.req.path)) return next()
  if (/^\/(ebox-api|api)\//.test(c.req.path)) return c.json({ success: false, message: 'the demo needs its access code' }, 401)
  return gatePage(c)
})

demo.get('/', (c) => c.redirect('/ebox/'))
demo.get('/sign-in', (c) => c.redirect('/ebox/'))
demo.get('/as/:person', (c) => {
  const person = PEOPLE.find((candidate) => String(candidate.id) === c.req.param('person')) ?? PEOPLE[0]
  setCookie(c, PERSON_COOKIE, String(person.id), 30 * 86400, false)
  return c.redirect('/ebox/')
})

const invites: { id: number; role: string; max_uses: number; uses: number; expires_at: number; created_at: number }[] = []
demo.get('/api/workspace', (c) => {
  const person = personOf(c.req.header('cookie'))
  return c.json(
    ok({
      workspace: { ...WORKSPACE, quota: 50_000_000, used_quota: 5_560_000, created_at: JOINED },
      role: person.role,
      quota_per_unit: 500_000,
      monthly_limit: 0,
      month_used: person.month_used,
    })
  )
})
demo.get('/api/workspace/members', (c) =>
  c.json(
    ok(
      PEOPLE.map((person, i) => ({
        user_id: person.id,
        username: person.username,
        display_name: person.username,
        email: person.email,
        role: person.role,
        created_at: JOINED + i * 86400,
        monthly_limit: 0,
        month_used: person.month_used,
      }))
    )
  )
)
demo.get('/api/workspace/invites', (c) => c.json(ok(invites)))
// The page shows the link and its QR code; nobody can join a demo team with it.
demo.post('/api/workspace/invites', async (c) => {
  const body = ((await c.req.json().catch(() => null)) ?? {}) as { role?: unknown; days?: unknown; max_uses?: unknown }
  const now = Math.floor(Date.now() / 1000)
  const invite = {
    id: invites.length + 1,
    role: body.role === 'admin' ? 'admin' : 'member',
    max_uses: Number(body.max_uses) || 1,
    uses: 0,
    expires_at: now + (Number(body.days) || 7) * 86400,
    created_at: now,
  }
  if (invites.length >= 50) invites.shift()
  invites.push(invite)
  return c.json(ok({ invite, code: `hp-${crypto.randomUUID().slice(0, 8)}` }))
})
demo.get('/api/workspace/usage', (c) => c.json(ok({ since: new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10), rows: [] })))
demo.get('/api/workspace/service-accounts', (c) => c.json(ok([])))
demo.get('/api/workspace/audit', (c) => c.json(ok({ items: [], total: 0 })))
demo.get('/api/user/self', (c) => {
  const person = personOf(c.req.header('cookie'))
  return c.json(ok({ id: person.id, username: person.username, display_name: person.username, email: person.email }))
})
demo.get('/api/user/passkey', (c) => c.json(ok({ enabled: false })))
demo.get('/api/user/2fa/status', (c) => c.json(ok({ enabled: false })))
// Signing out leaves the demo.
demo.all('/api/user/logout', (c) => {
  setCookie(c, ACCESS_COOKIE, '', 0, true)
  return c.json(ok())
})
demo.all('/api/*', (c) => c.json({ success: false, message: 'not available in the demo' }, 404))
