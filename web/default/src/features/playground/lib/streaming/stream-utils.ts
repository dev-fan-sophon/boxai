import type {
  ChatCompletionChunk,
  ChatToolCallDelta,
  MessageTokenUsage,
} from '../../types'

type StreamUpdateType = 'reasoning' | 'content'

export type StreamMessageUpdate =
  | { type: StreamUpdateType; chunk: string }
  | { type: 'usage'; usage: MessageTokenUsage }
  | { type: 'tool_calls'; deltas: ChatToolCallDelta[] }

export function parseStreamMessageUpdates(data: string): StreamMessageUpdate[] {
  const chunk = JSON.parse(data) as ChatCompletionChunk
  const updates: StreamMessageUpdate[] = []

  const usage = chunk.usage
  if (
    usage &&
    typeof usage.prompt_tokens === 'number' &&
    typeof usage.completion_tokens === 'number'
  ) {
    updates.push({
      type: 'usage',
      usage: {
        promptTokens: usage.prompt_tokens,
        completionTokens: usage.completion_tokens,
        totalTokens:
          typeof usage.total_tokens === 'number'
            ? usage.total_tokens
            : usage.prompt_tokens + usage.completion_tokens,
      },
    })
  }

  const delta = chunk.choices?.[0]?.delta

  if (!delta) {
    return updates
  }

  if (delta.reasoning_content) {
    updates.push({ type: 'reasoning', chunk: delta.reasoning_content })
  }

  if (delta.content) {
    updates.push({ type: 'content', chunk: delta.content })
  }

  if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
    updates.push({ type: 'tool_calls', deltas: delta.tool_calls })
  }

  return updates
}
