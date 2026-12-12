import { defineTool } from '@earendil-works/pi-durable'

import { buildDocument, prepareDocumentBuild } from '../gateway.ts'
import type { DocumentBuild } from '../gateway.ts'
import type { MediaAsset } from './media.ts'

const documentFence = /```[ \t]*([A-Za-z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g

/**
 * Port of the gateway's ExtractPlaygroundDocumentCode: models wrap the script
 * in commentary and sometimes emit several blocks; the last python block is
 * the one they meant, an untagged block is a fallback, and bare code is
 * accepted only when it looks like a build script.
 */
export function extractDocumentCode(reply: string): string {
  let selected = ''
  for (const match of reply.matchAll(documentFence)) {
    const language = (match[1] ?? '').trim().toLowerCase()
    const code = (match[2] ?? '').trim()
    if (!code) continue
    if (language === 'python' || language === 'py') {
      selected = code
      continue
    }
    if (language === '' && !selected) selected = code
  }
  if (selected) return selected
  const trimmed = reply.trim()
  if (trimmed.includes('import ') && trimmed.includes('/workspace/out')) {
    return trimmed
  }
  return ''
}

type DocumentDetails = {
  stage: 'writing' | 'building' | 'repairing' | 'done'
  attempt?: number
  assets?: MediaAsset[]
}

/**
 * Phone viewers such as iOS Quick Look and Zalo show a spreadsheet's saved
 * values and never recalculate, and openpyxl saves a formula without one: a
 * formula-only cell opens blank there.
 */
const SPREADSHEET_RULES = `

Spreadsheets are often opened on phones that do not recalculate:
- Compute every number in Python and write the value into the cell. Do not write formulas; when showing how a number is computed helps, put the formula as text in a note column.
- Keep sheet names in the content's language with their accents (for example "Căn cứ", not "Can cu"); remove only the characters Excel forbids: \\ / ? * [ ] :.`

/**
 * The gateway's document builder runs a Python script in its sandbox and
 * stores the files as the user's assets. The script is written by the
 * conversation's own model, so the user pays for it like any other turn.
 */
export function generateDocumentTool(userId: number) {
  return defineTool({
    name: 'generate_document',
    description:
      'Create a downloadable file: PDF, Word, Excel, PowerPoint, or CSV. Use ' +
      'when the user asks for a document, report, spreadsheet, or slides, or ' +
      'to export content to a file. Include the full content in the request.',
    parameters: {
      type: 'object',
      properties: {
        request: {
          type: 'string',
          description:
            'What to build, with the full content or source material and the format',
        },
      },
      required: ['request'],
    } as const,
    replay: 'unsafe',
    execute: async ({ request }, api, context) => {
      const signal = context.abortSignal
      const agent = await api.agent(context)
      const model = agent.model
        ? api.models.getModel(agent.model.provider, agent.model.modelId)
        : undefined
      if (!model) throw new Error('the conversation has no model')
      const prepared = await prepareDocumentBuild(
        userId,
        { request_text: request },
        signal
      )
      const runId = crypto.randomUUID()
      let system = prepared.system_prompt + SPREADSHEET_RULES
      let outcome: DocumentBuild | undefined
      for (let attempt = 1; attempt <= prepared.max_attempts; attempt++) {
        await api.details({ stage: attempt === 1 ? 'writing' : 'repairing', attempt }, context)
        const reply = await api.models.completeSimple(
          model,
          {
            systemPrompt: system,
            messages: [{ role: 'user', content: request, timestamp: Date.now() }],
          },
          { signal }
        )
        if (reply.stopReason === 'error' || reply.stopReason === 'aborted') {
          throw new Error(reply.errorMessage || 'the model could not write the document')
        }
        const text = reply.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('')
        const code = extractDocumentCode(text)
        if (!code) throw new Error('the model did not return a build script')
        await api.details({ stage: 'building', attempt }, context)
        outcome = await buildDocument(
          userId,
          {
            external_run_id: runId,
            formats: prepared.formats,
            previous_keys: prepared.previous_keys,
            previous_names: prepared.previous_names,
            code,
            chat_model: model.id,
          },
          signal
        )
        if (outcome.status === 'completed') {
          const assets = (outcome.assets ?? []).map((asset) => ({
            asset_id: asset.id,
            url: asset.url,
            name: asset.name,
            mime: asset.mime,
          }))
          const names = assets.map((asset) => asset.name).join(', ')
          return {
            output: [
              {
                type: 'text',
                text: `Built ${names}; the user can download it from the conversation.`,
              },
            ],
            details: { stage: 'done', attempt, assets },
          }
        }
        if (!outcome.can_retry || !outcome.retry_prompt) break
        system = outcome.retry_prompt + SPREADSHEET_RULES
      }
      throw new Error(outcome?.error || 'document build failed')
    },
  })
}
