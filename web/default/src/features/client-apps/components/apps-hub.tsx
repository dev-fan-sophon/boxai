import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-enter'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ClientAppId } from '@/features/downloads/use-app-release'

import { ClientAppConsole } from './client-app-console'
import { McpConsolePanel } from './mcp-console-panel'

export type AppsHubTab = ClientAppId | 'mcp'

export function AppsHub(props: { app: AppsHubTab }) {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const handleTabChange = (nextApp: string) => {
    if (nextApp !== 'connect' && nextApp !== 'desktop' && nextApp !== 'mcp') {
      return
    }
    void navigate({
      to: '/apps/$app',
      params: { app: nextApp },
    })
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Apps')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-5xl flex-col gap-4'>
          <Tabs
            value={props.app}
            onValueChange={handleTabChange}
            className='-mx-1 max-w-full min-w-0 overflow-x-auto px-1'
          >
            <TabsList className='w-max justify-start'>
              <TabsTrigger value='connect'>{t('BoxAI Connect')}</TabsTrigger>
              <TabsTrigger value='desktop'>{t('BoxAI Desktop')}</TabsTrigger>
              <TabsTrigger value='mcp'>BoxAI MCP</TabsTrigger>
            </TabsList>
          </Tabs>
          <FadeIn key={props.app}>
            {props.app === 'mcp' ? (
              <McpConsolePanel />
            ) : (
              <ClientAppConsole app={props.app} />
            )}
          </FadeIn>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
