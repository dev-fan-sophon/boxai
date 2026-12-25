import { PROVIDER_ID, userModels } from './models.ts'
import { isFunding, problemOf } from './problems.ts'

/**
 * The one model behind Ebox's small background work: titles, translations,
 * where a file belongs, whose email it is, which column is which. People never
 * pick it and it is billed to them like any call. Work that needs judgment
 * (reviewing a document, writing minutes, the agent itself) uses a stronger one.
 * The gateway lets both defaults past a team's model allowlist: change them in
 * model/workspace_billing.go (eboxSmallModels) as well.
 */
export const smallModel = (): string => process.env.EBOX_SMALL_MODEL?.trim() || 'glm-5.3-flash'

/** Takes over when the small model is slow, fails, or answers with something unusable. */
export const backupModel = (): string => process.env.EBOX_SMALL_MODEL_BACKUP?.trim() || 'deepseek-v4.1-flash'

/** One answer from one model, as text; an error the model or the gateway reports is thrown. */
export async function complete(userId: number, id: string, system: string, message: string, maxTokens: number, ms: number): Promise<string> {
  const models = userModels(userId, [id])
  const model = models.getModel(PROVIDER_ID, id)
  if (!model) throw new Error(`model ${id} is not available`)
  const answer = await models.complete(
    model,
    { systemPrompt: system, messages: [{ role: 'user', content: message, timestamp: Date.now() }] },
    { maxTokens, signal: AbortSignal.timeout(ms) }
  )
  if (answer.stopReason === 'error' || answer.stopReason === 'aborted') throw new Error(answer.errorMessage ?? answer.stopReason)
  return answer.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
}

/** Asks a small question as `userId`. */
export type Ask = (userId: number, system: string, message: string) => Promise<string>

/**
 * Asks the small model, then the backup when it fails or `read` finds nothing
 * usable in its answer. `task` names the work in the log. Throws when neither
 * answered, and at once when the balance is out: the backup is refused as well.
 */
export async function askSmall<T>(task: string, userId: number, system: string, message: string, read: (raw: string) => T | null): Promise<T> {
  let failure: unknown
  for (const id of new Set([smallModel(), backupModel()])) {
    try {
      const value = read(await complete(userId, id, system, message, 3000, id === smallModel() ? 25_000 : 60_000))
      if (value !== null) return value
      throw new Error('the answer was not usable')
    } catch (error) {
      failure = error
      console.error(`${task} with ${id} failed:`, error instanceof Error ? error.message : error)
      if (isFunding(problemOf(error))) break
    }
  }
  throw failure
}

/** A question answered with a JSON object. */
export const askForJson: Ask = (userId, system, message) =>
  askSmall('small question', userId, system, message, (raw) => {
    try {
      JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1))
      return raw
    } catch {
      return null
    }
  })
