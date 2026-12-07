import { stepCountIs, streamText } from 'ai'
import type {
  LanguageModelCallOptions,
  ModelMessage,
  SystemModelMessage,
  ToolChoice,
  ToolSet,
} from 'ai'

import type { AgentToolName } from '../tools'
import { userModel } from './provider'

/**
 * The engine is the only layer that touches the AI SDK's generation loop, so
 * a future orchestrator (graph runner, different SDK) replaces this file, not
 * the tools, context, or transport code around it.
 */

export type AgentRunInput = {
  userId: number
  modelId: string
  group: string
  system?: string
  /** Canonical server-owned history, including the user turn being answered. */
  messages: ModelMessage[]
  tools?: ToolSet
  forceTool?: AgentToolName
  maxSteps?: number
  reasoning?: LanguageModelCallOptions['reasoning'] | 'max'
  temperature?: number
  topP?: number
  maxOutputTokens?: number
  frequencyPenalty?: number
  presencePenalty?: number
  seed?: number
  abortSignal?: AbortSignal
  onError?: (error: unknown) => void
}

export function agentToolChoice(
  forceTool: AgentToolName | undefined,
  stepNumber: number
): ToolChoice<ToolSet> | undefined {
  if (!forceTool) return undefined
  return stepNumber === 0 ? { type: 'tool', toolName: forceTool } : 'auto'
}

export async function runAgent(input: AgentRunInput) {
  const instructions: SystemModelMessage[] = []
  if (input.system) {
    instructions.push({ role: 'system', content: input.system })
  }
  const messages: ModelMessage[] = []
  for (const message of input.messages) {
    if (message.role === 'system') {
      instructions.push(message)
    } else {
      messages.push(message)
    }
  }

  return streamText({
    model: userModel(input.userId, input.modelId, input.group),
    instructions: instructions.length > 0 ? instructions : undefined,
    messages,
    reasoning: input.reasoning === 'max' ? undefined : input.reasoning,
    ...(input.temperature !== undefined
      ? { temperature: input.temperature }
      : {}),
    ...(input.topP !== undefined ? { topP: input.topP } : {}),
    ...(input.maxOutputTokens !== undefined
      ? { maxOutputTokens: input.maxOutputTokens }
      : {}),
    ...(input.frequencyPenalty !== undefined
      ? { frequencyPenalty: input.frequencyPenalty }
      : {}),
    ...(input.presencePenalty !== undefined
      ? { presencePenalty: input.presencePenalty }
      : {}),
    ...(input.seed !== undefined ? { seed: input.seed } : {}),
    tools: input.tools,
    // The gateway speaks OpenAI Chat Completions. Avoid a model fanning one
    // research turn out into several separately billed searches; each search
    // tool invocation already performs a multi-turn web search upstream.
    providerOptions: {
      boxaiGateway: {
        parallel_tool_calls: false,
        // The compatible provider intentionally treats standardized `none`
        // as omission and `max` is outside AI SDK's cross-provider union.
        ...(input.reasoning === 'none' || input.reasoning === 'max'
          ? { reasoningEffort: input.reasoning }
          : {}),
      },
    },
    // Tools can legitimately take minutes, but a lost upstream request must
    // eventually terminate the AI SDK stream and release the durable run.
    timeout: {
      totalMs: 20 * 60_000,
      stepMs: 10 * 60_000,
      toolMs: 7 * 60_000,
    },
    stopWhen: stepCountIs(input.maxSteps ?? 8),
    prepareStep: input.forceTool
      ? ({ stepNumber }) => ({
          toolChoice: agentToolChoice(input.forceTool, stepNumber),
        })
      : undefined,
    abortSignal: input.abortSignal,
    // SDK deadlines emit abort, not error. Only explicit cancellation should
    // look like a user stop; keep the SDK's transport abort for billing while
    // exposing a local deadline as an error to both persistence and the UI.
    experimental_transform: () =>
      new TransformStream({
        transform(chunk, controller) {
          if (chunk.type === 'abort' && !input.abortSignal?.aborted) {
            controller.enqueue({
              type: 'error',
              error: new Error(
                'Chat service generation time limit reached. The request was canceled locally; this does not mean the model provider failed. Please try again.'
              ),
            })
            return
          }
          controller.enqueue(chunk)
        },
      }),
    onError: ({ error }) => input.onError?.(error),
    onToolExecutionEnd: (event) => {
      if (event.toolOutput.type !== 'tool-error') return
      const error = event.toolOutput.error
      const message =
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : String(error)
      console.error(
        `tool ${event.toolOutput.toolName} failed: ${message}`,
        error
      )
    },
  })
}
