import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import type { NavGroup } from '@/components/layout/types'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CacheStatsDialog } from '@/features/system-settings/general/channel-affinity/cache-stats-dialog'
import { useSidebarConfig } from '@/hooks/use-sidebar-config'

import { UserInfoDialog } from './components/dialogs/user-info-dialog'
import {
  type UsageLogsMode,
  type UsageLogsSearch,
  UsageLogsProvider,
  useUsageLogsContext,
} from './components/usage-logs-provider'
import { UsageLogsTable } from './components/usage-logs-table'
import { LOG_TYPE_ALL_VALUE, LOG_TYPE_ENUM } from './constants'
import {
  isUsageLogsSectionId,
  USAGE_LOGS_DEFAULT_SECTION,
  type UsageLogsSectionId,
} from './section-manifest'

const TASK_LOG_SECTIONS = ['drawing', 'task'] as const

const SECTION_META: Record<UsageLogsSectionId, { titleKey: string }> = {
  common: {
    titleKey: 'Common Logs',
  },
  drawing: {
    titleKey: 'Drawing Logs',
  },
  task: {
    titleKey: 'Task Logs',
  },
}

type LogSwitchTab = UsageLogsSectionId | 'audit'

function UsageLogsContent() {
  const { t } = useTranslation()
  const {
    mode,
    section: activeCategory,
    searchParams,
    navigateLogs,
    selectedUserId,
    userInfoDialogOpen,
    setUserInfoDialogOpen,
    affinityTarget,
    affinityDialogOpen,
    setAffinityDialogOpen,
  } = useUsageLogsContext()

  const tabNavGroups = useMemo<NavGroup[]>(
    () => [
      {
        title: 'Task Logs',
        items: TASK_LOG_SECTIONS.map((section) => ({
          title: SECTION_META[section].titleKey,
          url:
            mode === 'site'
              ? `/admin/usage-logs/${section}`
              : `/usage-logs/${section}`,
        })),
      },
    ],
    [mode]
  )
  const filteredTabGroups = useSidebarConfig(tabNavGroups)
  const visibleTaskSections = useMemo(
    () =>
      (filteredTabGroups[0]?.items ?? [])
        .map((item) => {
          if (!('url' in item) || typeof item.url !== 'string') return null
          return item.url.split('/').pop() ?? null
        })
        .filter((section): section is UsageLogsSectionId =>
          Boolean(section && isUsageLogsSectionId(section))
        ),
    [filteredTabGroups]
  )

  const visibleTabs = useMemo<
    Array<{ value: LogSwitchTab; titleKey: string }>
  >(() => {
    const items: Array<{ value: LogSwitchTab; titleKey: string }> = [
      { value: 'common', titleKey: SECTION_META.common.titleKey },
      ...visibleTaskSections.map((section) => ({
        value: section,
        titleKey: SECTION_META[section].titleKey,
      })),
    ]
    if (mode === 'site') {
      items.push({ value: 'audit', titleKey: 'Audit Logs' })
    }
    return items
  }, [mode, visibleTaskSections])

  const selectedTypes = Array.isArray(searchParams.type)
    ? searchParams.type
    : []
  const isAuditTabActive =
    mode === 'site' &&
    activeCategory === 'common' &&
    selectedTypes.length === 1 &&
    selectedTypes[0] === String(LOG_TYPE_ENUM.MANAGE)
  const activeTab: LogSwitchTab = isAuditTabActive ? 'audit' : activeCategory

  const handleTabChange = useCallback(
    (tab: string) => {
      if (tab === 'audit') {
        navigateLogs({
          section: 'common',
          search: {
            ...searchParams,
            type: [String(LOG_TYPE_ENUM.MANAGE)],
            page: 1,
          },
        })
        return
      }
      if (!isUsageLogsSectionId(tab)) return
      if (tab === 'common' && isAuditTabActive) {
        navigateLogs({
          section: 'common',
          search: {
            ...searchParams,
            type: [LOG_TYPE_ALL_VALUE],
            auditAction: undefined,
            adminUsername: undefined,
            auditSuccess: undefined,
            page: 1,
          },
        })
        return
      }
      navigateLogs({ section: tab })
    },
    [isAuditTabActive, navigateLogs, searchParams]
  )

  let titleKey = SECTION_META[activeCategory].titleKey
  if (mode === 'site') {
    if (isAuditTabActive) {
      titleKey = 'Audit Logs'
    } else if (activeCategory === 'common') {
      titleKey = 'Site Common Logs'
    } else if (activeCategory === 'drawing') {
      titleKey = 'Site Drawing Logs'
    } else {
      titleKey = 'Site Task Logs'
    }
  }

  return (
    <>
      <SectionPageLayout fixedContent>
        <SectionPageLayout.Title>{t(titleKey)}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='flex h-full min-h-0 flex-col gap-4'>
            {visibleTabs.length > 1 && (
              <Tabs
                value={activeTab}
                onValueChange={handleTabChange}
                className='-mx-1 max-w-full min-w-0 shrink-0 overflow-x-auto px-1'
              >
                <TabsList className='w-max justify-start'>
                  {visibleTabs.map((tab) => (
                    <TabsTrigger key={tab.value} value={tab.value}>
                      {t(tab.titleKey)}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>
            )}
            <div className='min-h-0 flex-1'>
              <UsageLogsTable logCategory={activeCategory} />
            </div>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <UserInfoDialog
        userId={selectedUserId}
        open={userInfoDialogOpen}
        onOpenChange={setUserInfoDialogOpen}
      />

      <CacheStatsDialog
        open={affinityDialogOpen}
        onOpenChange={setAffinityDialogOpen}
        target={
          affinityTarget
            ? {
                rule_name: affinityTarget.rule_name || '',
                using_group:
                  affinityTarget.using_group ||
                  affinityTarget.selected_group ||
                  '',
                key_hint: affinityTarget.key_hint || '',
                key_fp: affinityTarget.key_fp || '',
              }
            : null
        }
      />
    </>
  )
}

function UsageLogsPanelContent() {
  const {
    section: activeCategory,
    selectedUserId,
    userInfoDialogOpen,
    setUserInfoDialogOpen,
    affinityTarget,
    affinityDialogOpen,
    setAffinityDialogOpen,
  } = useUsageLogsContext()

  return (
    <>
      <div className='h-full min-h-0 flex-1'>
        <UsageLogsTable logCategory={activeCategory} />
      </div>

      <UserInfoDialog
        userId={selectedUserId}
        open={userInfoDialogOpen}
        onOpenChange={setUserInfoDialogOpen}
      />

      <CacheStatsDialog
        open={affinityDialogOpen}
        onOpenChange={setAffinityDialogOpen}
        target={
          affinityTarget
            ? {
                rule_name: affinityTarget.rule_name || '',
                using_group:
                  affinityTarget.using_group ||
                  affinityTarget.selected_group ||
                  '',
                key_hint: affinityTarget.key_hint || '',
                key_fp: affinityTarget.key_fp || '',
              }
            : null
        }
      />
    </>
  )
}

export interface UsageLogsProps {
  mode: UsageLogsMode
  section: string
  searchParams: UsageLogsSearch
}

export function UsageLogsPanel(props: UsageLogsProps) {
  const section = isUsageLogsSectionId(props.section)
    ? props.section
    : USAGE_LOGS_DEFAULT_SECTION
  const basePath = props.mode === 'site' ? '/admin/usage-logs' : '/usage-logs'

  return (
    <UsageLogsProvider
      mode={props.mode}
      basePath={basePath}
      section={section}
      searchParams={props.searchParams}
    >
      <UsageLogsPanelContent />
    </UsageLogsProvider>
  )
}

export function UsageLogs(props: UsageLogsProps) {
  const section = isUsageLogsSectionId(props.section)
    ? props.section
    : USAGE_LOGS_DEFAULT_SECTION
  const basePath = props.mode === 'site' ? '/admin/usage-logs' : '/usage-logs'

  return (
    <UsageLogsProvider
      mode={props.mode}
      basePath={basePath}
      section={section}
      searchParams={props.searchParams}
    >
      <UsageLogsContent />
    </UsageLogsProvider>
  )
}
