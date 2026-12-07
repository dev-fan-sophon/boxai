import { z } from 'zod'

export const chatRequestSchema = z.object({
  conversationId: z.number().int().positive().optional(),
  model: z.string().min(1).max(191),
  group: z.string().max(50).optional(),
  system: z.string().max(20_000).optional(),
  carryHistory: z.boolean().optional(),
  longMemory: z.boolean().optional(),
  maxSteps: z.number().int().min(1).max(21).optional(),
  reasoning: z
    .enum([
      'provider-default',
      'none',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ])
    .optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxOutputTokens: z.number().int().min(1).max(1_000_000).optional(),
  maxTokens: z.number().int().min(1).max(1_000_000).optional(),
  frequencyPenalty: z.number().min(-2).max(2).optional(),
  presencePenalty: z.number().min(-2).max(2).optional(),
  seed: z.number().int().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  toolMode: z
    .enum(['auto', 'image', 'video', 'search', 'document'])
    .optional(),
  source: z.enum(['web', 'desktop']).optional(),
  trigger: z
    .enum(['submit-message', 'regenerate-message'])
    .default('submit-message'),
  messageId: z.string().min(1).max(64).optional(),
  requestKey: z.string().uuid(),
  message: z
    .object({
      id: z.string().min(1).max(64),
      role: z.literal('user'),
      parts: z.array(z.object({ type: z.string().min(1) }).passthrough()).max(64),
    })
    .passthrough()
    .optional(),
})
