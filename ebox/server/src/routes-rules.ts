import { Hono } from 'hono'
import type { Context } from 'hono'

import { MAX_UPLOAD_BYTES } from './attachments.ts'
import type { AuthEnv } from './auth.ts'
import { waitingEdits } from './file-edits.ts'
import { addRule, changeRule, collectRules, confirmRules, declineRule, ruleCandidates, rulesView } from './rules.ts'
import type { RuleChoice } from './rules.ts'
import { findRulebook, SpaceProblem } from './spaces.ts'

/** The company's rules: everyone reads the ones that reach them, only the team's admins change them. */
export const ruleRoutes = new Hono<AuthEnv>()

const body = async (c: Context<AuthEnv>) => ((await c.req.json().catch(() => null)) ?? {}) as Record<string, unknown>

function view(c: Context<AuthEnv>) {
  const user = c.get('user')
  const workspace = user.workspace
  const admin = workspace?.status === 1 && workspace.role === 'admin'
  const rulebook = admin ? findRulebook(workspace.id) : undefined
  return {
    can_edit: admin,
    rules: rulesView(user),
    /** Files on desks that look like rules. */
    candidates: admin ? ruleCandidates(user).map(({ space_id, space_name, file }) => ({ space_id, space_name, file_id: file.id, path: file.path })) : [],
    /** Changes colleagues or admins had Ebox prepare. */
    edits: rulebook ? waitingEdits(rulebook.id).map((edit) => ({ id: edit.id, space_id: edit.space_id })) : [],
  }
}

/** Runs an admin's change and answers with the page as it is afterwards. */
async function change(c: Context<AuthEnv>, work: () => unknown) {
  try {
    await work()
    return c.json({ success: true, data: view(c) })
  } catch (error) {
    if (error instanceof SpaceProblem) return c.json({ success: false, message: error.message }, error.status)
    throw error
  }
}

ruleRoutes.get('/rules', (c) => c.json({ success: true, data: view(c) }))

ruleRoutes.post('/rules', (c) =>
  change(c, async () => {
    const file = (await c.req.formData().catch(() => null))?.get('file')
    if (!(file instanceof File) || file.size === 0) throw new SpaceProblem('no file')
    if (file.size > MAX_UPLOAD_BYTES) throw new SpaceProblem('file is larger than 20 MB')
    await addRule(c.get('user'), file)
  })
)

/** Offers desk files as rules: `files`, or all that look like one. */
ruleRoutes.post('/rules/collect', (c) =>
  change(c, async () => {
    const { files } = await body(c)
    collectRules(c.get('user'), Array.isArray(files) ? (files as Record<string, unknown>[]).map((file) => ({ space_id: String(file?.space_id), file_id: String(file?.file_id) })) : undefined)
  })
)

ruleRoutes.post('/rules/confirm', (c) =>
  change(c, async () => {
    const { rules } = await body(c)
    if (!Array.isArray(rules) || rules.length === 0 || rules.length > 200) throw new SpaceProblem('nothing to confirm')
    confirmRules(c.get('user'), rules as RuleChoice[])
  })
)

ruleRoutes.patch('/rules/:id', (c) => change(c, async () => changeRule(c.get('user'), c.req.param('id'), await body(c))))

ruleRoutes.post('/rules/:id/decline', (c) => change(c, () => declineRule(c.get('user'), c.req.param('id'))))
