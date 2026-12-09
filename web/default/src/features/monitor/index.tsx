import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { ChannelsSection } from './components/channels-section'
import { ErrorsSection } from './components/errors-section'
import { ModelsSection } from './components/models-section'
import { OverviewSection } from './components/overview-section'
import { SLASection } from './components/sla-section'
import { useMonitorStream } from './hooks/use-monitor-stream'
import { MONITOR_SECTIONS, type MonitorSectionId } from './lib/monitor'
import type { MonitorErrorHours, MonitorWindowName } from './types'

const SECTION_TITLES: Record<MonitorSectionId, string> = {
  overview: 'Overview',
  models: 'Models',
  channels: 'Channels',
  errors: 'Errors',
  sla: 'SLA',
}

const WINDOWS: readonly MonitorWindowName[] = ['1h', '24h', '7d', '30d']
const ERROR_HOURS: readonly MonitorErrorHours[] = [1, 6, 24]

export function MonitorPage(props: {
  section: MonitorSectionId
  focusModel?: string
  focusChannel?: number
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const live = useMonitorStream()
  const [window, setWindow] = useState<MonitorWindowName>('24h')
  const [errorHours, setErrorHours] = useState<MonitorErrorHours>(1)
  const showWindow =
    props.section === 'overview' ||
    props.section === 'models' ||
    (props.section === 'channels' && Boolean(props.focusChannel))

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Monitor')}</SectionPageLayout.Title>
      {showWindow && (
        <SectionPageLayout.Actions>
          <span className='text-muted-foreground text-xs'>
            {live ? t('Live') : t('Polling every 15s')}
          </span>
          <SegmentedControl
            size='sm'
            aria-label={t('Time window')}
            value={window}
            onValueChange={setWindow}
            options={WINDOWS.map((value) => ({ value, label: value }))}
          />
        </SectionPageLayout.Actions>
      )}
      {props.section === 'errors' && (
        <SectionPageLayout.Actions>
          <SegmentedControl
            size='sm'
            aria-label={t('Time window')}
            value={String(errorHours)}
            onValueChange={(value) =>
              setErrorHours(Number(value) as MonitorErrorHours)
            }
            options={ERROR_HOURS.map((value) => ({
              value: String(value),
              label: `${value}h`,
            }))}
          />
        </SectionPageLayout.Actions>
      )}
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-7xl flex-col gap-5'>
          <Tabs
            value={props.section}
            onValueChange={(value) =>
              void navigate({
                to: '/admin/monitor/$section',
                params: { section: String(value) },
              })
            }
            className='-mx-1 max-w-full min-w-0 overflow-x-auto px-1'
          >
            <TabsList className='w-max justify-start'>
              {MONITOR_SECTIONS.map((section) => (
                <TabsTrigger key={section} value={section}>
                  {t(SECTION_TITLES[section])}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
          {props.section === 'overview' && (
            <OverviewSection
              window={window}
              live={live}
              onSelectModel={(model) =>
                void navigate({
                  to: '/admin/monitor/$section',
                  params: { section: 'models' },
                  search: { model },
                })
              }
            />
          )}
          {props.section === 'models' && (
            <ModelsSection
              window={window}
              live={live}
              focusModel={props.focusModel}
            />
          )}
          {props.section === 'channels' && (
            <ChannelsSection
              window={window}
              live={live}
              focusChannel={props.focusChannel}
            />
          )}
          {props.section === 'errors' && <ErrorsSection hours={errorHours} />}
          {props.section === 'sla' && <SLASection />}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
