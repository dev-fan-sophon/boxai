import { config } from './config.ts'

/**
 * Which of the user's models can drive the agent. The gateway lists every
 * model a user may call, images and speech included; the agent needs text
 * models that take tool calls. Pricing metadata marks most of them; the
 * verified set covers models whose metadata is incomplete and that passed
 * chained tool calls through the gateway.
 */

export const DEFAULT_MODEL = 'gpt-6.3-astra'

const VERIFIED = new Set([
  'gpt-6.3-astra',
  'deepseek-v4.1-flash',
  'gpt-6-sol',
  'gpt-6.1-sol',
  'gpt-5.6-luna',
  'glm-5.3-flash',
  'claude-haiku-4-5',
  'grok-4.7',
])
const NOT_CHAT = /realtime|gpt-live|soniox|transcribe|tts|embedding|image|video/i

type PricingModel = {
  model_name: string
  supported_endpoint_types?: string[] | null
  input_modalities?: string[] | null
  output_modalities?: string[] | null
}

let pricing: { models: Set<string>; textOnly: Set<string>; expires: number } | undefined

async function loadPricing() {
  if (pricing && pricing.expires > Date.now()) return pricing
  const response = await fetch(`${config.gatewayBaseUrl}/api/pricing`, {
    signal: AbortSignal.timeout(5_000),
  })
  const body = (await response.json()) as { data?: PricingModel[] }
  const models = new Set(
    (body.data ?? [])
      .filter(
        (model) =>
          (model.output_modalities ?? []).includes('text') &&
          (model.supported_endpoint_types ?? []).includes('openai') &&
          !NOT_CHAT.test(model.model_name)
      )
      .map((model) => model.model_name)
  )
  // Models whose metadata lists their inputs without images; unknown ones may try.
  const textOnly = new Set(
    (body.data ?? [])
      .filter((model) => Array.isArray(model.input_modalities) && !model.input_modalities.includes('image'))
      .map((model) => model.model_name)
  )
  pricing = { models, textOnly, expires: Date.now() + 5 * 60_000 }
  return pricing
}

/** Whether `model` can read image attachments, as far as the gateway's metadata says. */
export async function acceptsImages(model: string): Promise<boolean> {
  if (config.devUserId) return true
  return !(await loadPricing()).textOnly.has(model)
}

/** The agent models `cookie`'s user may call, the default first. */
export async function agentModels(cookie: string, userId: number): Promise<string[]> {
  // A demo visitor has no session to ask the gateway with.
  if (config.devUserId || config.demoCode) return [...VERIFIED]
  // The gateway's user API wants the user's ID next to the session cookie.
  const response = await fetch(`${config.gatewayBaseUrl}/api/user/models`, {
    headers: { Cookie: cookie, 'BoxAI-User': String(userId) },
    signal: AbortSignal.timeout(5_000),
  })
  const body = (await response.json()) as { data?: unknown }
  const available = Array.isArray(body.data)
    ? body.data.filter((id): id is string => typeof id === 'string')
    : []
  const text = (await loadPricing()).models
  const models = available
    .filter((id) => VERIFIED.has(id) || text.has(id))
    .sort((a, b) => Number(b === DEFAULT_MODEL) - Number(a === DEFAULT_MODEL) || a.localeCompare(b))
  return models
}
