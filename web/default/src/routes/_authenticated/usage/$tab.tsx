import { createFileRoute, redirect } from '@tanstack/react-router'

import { UsageHub, type UsageHubTab } from '@/features/usage'

import { usageLogsSearchSchema } from '../usage-logs/$section'

const USAGE_HUB_TABS: readonly UsageHubTab[] = ['overview', 'logs', 'tasks']

function isUsageHubTab(value: string): value is UsageHubTab {
  return (USAGE_HUB_TABS as readonly string[]).includes(value)
}

function UsageHubRoutePage() {
  const { tab } = Route.useParams()
  const searchParams = Route.useSearch()
  const resolvedTab: UsageHubTab = isUsageHubTab(tab) ? tab : 'overview'
  return <UsageHub tab={resolvedTab} searchParams={searchParams} />
}

export const Route = createFileRoute('/_authenticated/usage/$tab')({
  beforeLoad: ({ params, search }) => {
    if (!isUsageHubTab(params.tab)) {
      throw redirect({
        to: '/usage/$tab',
        params: { tab: 'overview' },
        replace: true,
      })
    }
    const hasTypeSearch = Array.isArray(search?.type)
      ? search.type.length > 0
      : search?.type != null && search?.type !== ''
    if (params.tab !== 'logs' && hasTypeSearch) {
      throw redirect({
        to: '/usage/$tab',
        params: { tab: params.tab },
        search: { ...search, type: undefined },
        replace: true,
      })
    }
  },
  validateSearch: usageLogsSearchSchema,
  component: UsageHubRoutePage,
})
