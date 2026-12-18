import { z } from 'zod'

export const MAX_PER_MINUTE = 2_147_483_647

export const grantSchema = z.object({
  scope: z.enum(['all', 'readonly', 'ebox', 'channels']),
  expires_at: z
    .string()
    .refine((value) => !value || Date.parse(value) > Date.now()),
  max_quota: z.int().nonnegative(),
  per_minute: z.int().nonnegative().max(MAX_PER_MINUTE),
})

export type GrantForm = z.infer<typeof grantSchema>
