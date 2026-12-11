import { createModels, createProvider } from '@earendil-works/pi-ai'
import type { Model, Models } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'

import { config } from './config.ts'
import { actAsHeaders } from './gateway.ts'

export const PROVIDER_ID = 'boxai'

/**
 * Every model call goes through the gateway, which owns routing, quota, and
 * billing for the acted-as user: the /pg relay with the internal secret in
 * production, or the public /v1 API with a developer key locally. The agent
 * never talks to an upstream vendor and never holds vendor keys.
 */
export function userModels(userId: number, modelIds: Iterable<string>): Models {
  const dev = config.devUserId > 0
  const baseUrl = dev
    ? `${config.gatewayBaseUrl}/v1`
    : `${config.gatewayBaseUrl}/pg`
  const models: Model<'openai-completions'>[] = [...new Set(modelIds)].map(
    (id) => ({
      id,
      name: id,
      api: 'openai-completions',
      provider: PROVIDER_ID,
      baseUrl,
      reasoning: false,
      input: ['text', 'image'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: 16_000,
    })
  )
  // The act-as headers travel with the resolved auth: pi-ai sends a
  // provider's `headers` option only for some APIs, and without them the
  // relay treats the request as an anonymous browser call.
  const provider = createProvider({
    id: PROVIDER_ID,
    name: 'BoxAI',
    baseUrl,
    auth: {
      apiKey: {
        name: 'BoxAI',
        resolve: async () => ({
          auth: dev
            ? { apiKey: config.devApiKey }
            : { apiKey: 'internal', headers: actAsHeaders(userId) },
        }),
      },
    },
    models,
    api: openAICompletionsApi(),
  })
  const result = createModels()
  result.setProvider(provider)
  return result
}
