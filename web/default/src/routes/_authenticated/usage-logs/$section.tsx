import { createFileRoute, redirect } from '@tanstack/react-router'
import z from 'zod'

const logTypeValues = ['-1', '0', '1', '2', '3', '4', '5', '6', '7'] as const
const logTypeSearchSchema = z
  .preprocess((value) => {
    if (value == null || value === '') return undefined
    return Array.isArray(value) ? value : [value]
  }, z.array(z.enum(logTypeValues)).optional())
  .catch([])

export const usageLogsSearchSchema = z.object({
  page: z.number().optional().catch(1),
  pageSize: z.number().optional().catch(undefined),
  type: logTypeSearchSchema.optional(),
  filter: z.string().optional().catch(''),
  model: z.string().optional().catch(''),
  token: z.string().optional().catch(''),
  channel: z.string().optional().catch(''),
  group: z.string().optional().catch(''),
  username: z.string().optional().catch(''),
  userId: z.string().optional().catch(''),
  tokenId: z.string().optional().catch(''),
  ip: z.string().optional().catch(''),
  status: z.enum(['success', 'failed']).optional().catch(undefined),
  requestId: z.string().optional().catch(''),
  upstreamRequestId: z.string().optional().catch(''),
  quotaSaturation: z.boolean().optional().catch(undefined),
  auditAction: z.string().optional().catch(''),
  adminUsername: z.string().optional().catch(''),
  auditSuccess: z.string().optional().catch(''),
  startTime: z.number().optional(),
  endTime: z.number().optional(),
})

export const Route = createFileRoute('/_authenticated/usage-logs/$section')({
  beforeLoad: ({ params, search }) => {
    if (params.section === 'task') {
      throw redirect({
        to: '/usage/$tab',
        params: { tab: 'tasks' },
        search: { ...search, type: undefined },
        replace: true,
      })
    }
    throw redirect({
      to: '/usage/$tab',
      params: { tab: 'logs' },
      search,
      replace: true,
    })
  },
  validateSearch: usageLogsSearchSchema,
})
