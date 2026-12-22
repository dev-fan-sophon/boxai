import { Hono } from 'hono'
import type { Context } from 'hono'

import { attachmentBytes, getAttachment } from './attachments.ts'
import type { AuthEnv } from './auth.ts'
import {
  acceptDifferences,
  batchesOf,
  confirmImport,
  discardImport,
  FIELDS,
  mayRunPayroll,
  payslipsOfUser,
  PayrollProblem,
  periodSummary,
  publicPayslip,
  reportWhenSettled,
  spacePayslips,
  startImport,
} from './payslips.ts'
import type { Batch } from './payslips.ts'
import type { GatewayUser } from './gateway.ts'
import { fileByPath } from './space-files.ts'
import { getSpace, SpaceProblem } from './spaces.ts'
import type { Region } from './vn/policy.ts'

/**
 * Payslips: each person's own, and a Space's payroll batches for the people
 * who run payroll there (its managers and the payroll and HR roles).
 * Mounted by index.ts with api.route('/', payrollRoutes).
 */

function fail(c: Context<AuthEnv>, error: unknown) {
  if (error instanceof SpaceProblem || error instanceof PayrollProblem) return c.json({ success: false, message: error.message }, error.status)
  throw error
}

/** The Space, when the caller may run its payroll. */
function payrollSpace(c: Context<AuthEnv>) {
  const user = c.get('user')
  const space = getSpace(user, c.req.param('id') ?? '')
  if (!mayRunPayroll(space, user.id, user)) throw new PayrollProblem('only the space’s managers and its payroll or HR people see its payroll', 403)
  return space
}

/** A batch without the sheet's rows. */
const batchView = (batch: Batch) => ({
  ...batch,
  mapping: FIELDS.filter((field) => batch.mapping[field.id] !== undefined).map((field) => ({ field: field.id, label: field.label, column: batch.mapping[field.id]!, header: batch.headers[batch.mapping[field.id]!] ?? '' })),
})

/** The figures are saved whether or not the report can be; without it the task keeps saying what it lacks. */
const report = (space: ReturnType<typeof getSpace>, batch: Batch, user: GatewayUser) =>
  reportWhenSettled(space, batch, user).catch((error: unknown) => console.error('payroll check report failed:', error))

export const payrollRoutes = new Hono<AuthEnv>()

payrollRoutes.get('/me/payslips', (c) => {
  return c.json({ success: true, data: payslipsOfUser(c.get('user')).map(publicPayslip) })
})

payrollRoutes.get('/spaces/:id/payslips', (c) => {
  try {
    const space = payrollSpace(c)
    const period = c.req.query('period')
    if (period !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new PayrollProblem('period must be YYYY-MM')
    // People who run payroll also see why each check differs.
    const data = spacePayslips(space.id, period).map((slip) => ({ ...publicPayslip(slip), user_id: slip.user_id, accepted_by: slip.accepted_by, checks: slip.checks.map(({ label, expected, actual, ok, reason }) => ({ label, expected, actual, ok, reason })) }))
    return c.json({ success: true, data })
  } catch (error) {
    return fail(c, error)
  }
})

payrollRoutes.get('/spaces/:id/payroll-batches', (c) => {
  try {
    const space = payrollSpace(c)
    const batches = batchesOf(space.id)
    const current = new Map(batches.filter((batch) => batch.state === 'confirmed').map((batch) => [batch.period, periodSummary(space.id, batch.period)]))
    const data = batches.map((batch) => {
      const summary = current.get(batch.period)
      return { ...batchView(batch), ...(batch.state === 'confirmed' && summary ? { unbound: summary.unbound, open: summary.open, by_check: summary.by_check } : {}) }
    })
    return c.json({ success: true, data })
  } catch (error) {
    return fail(c, error)
  }
})

/** Starts an import from a folder file ({ path }) or the caller's upload ({ attachment_id }); a person confirms it next. */
payrollRoutes.post('/spaces/:id/payroll-batches', async (c) => {
  try {
    const space = payrollSpace(c)
    const user = c.get('user')
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    let file: { id: string | null; name: string; bytes: Uint8Array }
    if (typeof body.path === 'string') {
      const found = fileByPath(space.id, body.path)
      if (!found) throw new PayrollProblem('no such file in the folder', 404)
      file = { id: found.id, name: `${found.path} · v${found.version}`, bytes: await attachmentBytes(found.attachment) }
    } else if (typeof body.attachment_id === 'string') {
      const attachment = getAttachment(user.id, body.attachment_id)
      if (!attachment) throw new PayrollProblem('no such upload', 404)
      file = { id: null, name: attachment.name, bytes: await attachmentBytes(attachment) }
    } else {
      throw new PayrollProblem('give a folder path or an attachment_id')
    }
    const region = [1, 2, 3, 4].includes(Number(body.region)) ? (Number(body.region) as Region) : 1
    const result = await startImport({
      space,
      by: { id: user.id, name: user.username },
      period: String(body.period ?? ''),
      file,
      defaults: { region, nationality: body.nationality === 'foreign' ? 'foreign' : 'vn' },
    })
    return c.json({ success: true, data: { batch: batchView(result.batch), preview: result.preview, skipped: result.skipped } })
  } catch (error) {
    return fail(c, error)
  }
})

payrollRoutes.post('/spaces/:id/payroll-batches/:batch/confirm', async (c) => {
  try {
    const space = payrollSpace(c)
    const user = c.get('user')
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const result = confirmImport(space, c.req.param('batch'), { id: user.id, name: user.username }, body.mapping)
    await report(space, result.batch, user)
    return c.json({ success: true, data: { batch: batchView(result.batch), payslips: result.payslips, skipped: result.skipped } })
  } catch (error) {
    return fail(c, error)
  }
})

/** The caller says the sheet is right for a payslip whose checks differ. */
payrollRoutes.post('/spaces/:id/payslips/:payslip/accept', async (c) => {
  try {
    const space = payrollSpace(c)
    const user = c.get('user')
    const batch = acceptDifferences(space, c.req.param('payslip'), { name: user.username })
    await report(space, batch, user)
    return c.json({ success: true, data: batchView(batch) })
  } catch (error) {
    return fail(c, error)
  }
})

payrollRoutes.post('/spaces/:id/payroll-batches/:batch/discard', (c) => {
  try {
    const space = payrollSpace(c)
    return c.json({ success: true, data: batchView(discardImport(space, c.req.param('batch'))) })
  } catch (error) {
    return fail(c, error)
  }
})
