import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

import { Models } from '@/features/models'
import {
  MODELS_SECTION_IDS,
  MODELS_DEFAULT_SECTION,
} from '@/features/models/section-manifest'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

const modelsSearchSchema = z.object({
  /** The selected model, or 'new' while creating one. */
  id: z
    .union([z.number(), z.literal('new')])
    .optional()
    .catch(undefined),
  /** Selects a model by name; resolved to `id` once the list loads. */
  model: z.string().optional().catch(undefined),
  dPage: z.number().optional().catch(1),
  dPageSize: z.number().optional().catch(10),
  dFilter: z.string().optional().catch(''),
  dStatus: z.array(z.string()).optional().catch([]),
})

export const Route = createFileRoute('/_authenticated/models/$section')({
  beforeLoad: ({ params }) => {
    const { auth } = useAuthStore.getState()

    if (!auth.user || auth.user.role < ROLE.ADMIN) {
      throw redirect({
        to: '/403',
      })
    }

    const validSections = MODELS_SECTION_IDS as unknown as string[]
    if (!validSections.includes(params.section)) {
      throw redirect({
        to: '/models/$section',
        params: { section: MODELS_DEFAULT_SECTION },
      })
    }
  },
  validateSearch: modelsSearchSchema,
  component: Models,
})
