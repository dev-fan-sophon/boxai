import { Hono } from 'hono'
import type { Context } from 'hono'

import type { AuthEnv } from './auth.ts'
import { attachmentBytes, findAttachment, getAttachment, isImage } from './attachments.ts'
import { companyFacts, CompanyProblem, confirmedValue, decideFacts, isCompanyField, openQuestions, removeFact, setAdminsOnly, setFact, skipFact } from './company.ts'
import type { CompanyField } from './company.ts'
import { answerQuestion, companyReads, startRead } from './company-read.ts'
import { problemOf } from './problems.ts'
import { prefsOf } from './prefs.ts'

/** The company's profile: every member reads its open part, only the team's admins change it. */
export const companyRoutes = new Hono<AuthEnv>()

function failure(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof CompanyProblem) return c.json({ success: false, message: error.message }, error.status)
  console.error('ebox company route failed:', error instanceof Error ? error.message : error)
  return c.json({ success: false, message: 'request failed', problem: problemOf(error) }, 502)
}

function team(c: Context<AuthEnv>, change = false): { id: number; admin: boolean } {
  const workspace = c.get('user').workspace
  if (!workspace || workspace.status !== 1) throw new CompanyProblem('join a team first', 403)
  const admin = workspace.role === 'admin'
  if (change && !admin) throw new CompanyProblem('only the team’s admins change the company profile', 403)
  return { id: workspace.id, admin }
}

const body = async (c: Context<AuthEnv>) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>
function fieldOf(value: unknown): CompanyField {
  if (!isCompanyField(value)) throw new CompanyProblem('unknown field')
  return value
}

function view(workspaceId: number, admin: boolean) {
  const facts = companyFacts(workspaceId)
  if (!admin) return { can_edit: false, facts: facts.filter((fact) => fact.state === 'confirmed' && !fact.admins_only), reads: [], questions: [] }
  return { can_edit: true, facts, reads: companyReads(workspaceId), questions: openQuestions(workspaceId) }
}

/** Runs an admin's change and answers with the card as it is afterwards. */
async function change(c: Context<AuthEnv>, work: (workspaceId: number, input: Record<string, unknown>) => unknown) {
  try {
    const { id } = team(c, true)
    await work(id, await body(c))
    return c.json({ success: true, data: view(id, true) })
  } catch (error) {
    return failure(c, error)
  }
}

companyRoutes.get('/company', (c) => {
  try {
    const { id, admin } = team(c)
    return c.json({ success: true, data: view(id, admin) })
  } catch (error) {
    return failure(c, error)
  }
})

companyRoutes.post('/company/read', (c) =>
  change(c, (id, input) => void startRead(c.get('user'), id, input, prefsOf(c.get('user').id).lang || 'vi'))
)

companyRoutes.post('/company/decide', (c) =>
  change(c, (id, input) => decideFacts(id, Array.isArray(input.fields) ? input.fields.map(fieldOf) : [], input.accept === true, c.get('user').username))
)

companyRoutes.post('/company/answer', (c) =>
  change(c, (id, input) => {
    const field = fieldOf(input.field)
    if (input.skip === true) return skipFact(id, field, c.get('user').username)
    return answerQuestion(c.get('user'), id, { field, site: input.site, text: input.text })
  })
)

companyRoutes.put('/company/facts/:field', (c) =>
  change(c, (id, input) => {
    const field = fieldOf(c.req.param('field'))
    const only = typeof input.admins_only === 'boolean' ? input.admins_only : undefined
    if (input.value === undefined && only !== undefined) return setAdminsOnly(id, field, only)
    if (field === 'logo') {
      const upload = getAttachment(c.get('user').id, String((input.value as { attachment?: unknown } | null)?.attachment ?? ''))
      if (!upload || !isImage(upload.mime)) throw new CompanyProblem('the logo is an image')
    }
    return setFact(id, field, input.value, c.get('user').username, only)
  })
)

companyRoutes.delete('/company/facts/:field', (c) => change(c, (id) => removeFact(id, fieldOf(c.req.param('field')))))

/** The logo in force, or for admins the one that waits (`?waiting=1`). */
companyRoutes.get('/company/logo', async (c) => {
  try {
    const { id, admin } = team(c)
    const waiting = admin && c.req.query('waiting') ? companyFacts(id).find((fact) => fact.field === 'logo' && fact.state === 'proposed')?.value : undefined
    const value = (waiting ?? confirmedValue(id, 'logo')) as { attachment: string } | null
    const attachment = value && findAttachment(value.attachment)
    if (!attachment || !isImage(attachment.mime)) return c.json({ success: false, message: 'no logo' }, 404)
    return c.body(Buffer.from(await attachmentBytes(attachment)), 200, { 'Content-Type': attachment.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache' })
  } catch (error) {
    return failure(c, error)
  }
})
