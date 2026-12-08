import { useNavigate } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'
import { FadeIn } from '@/components/page-enter'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { ClientAppId } from '@/features/downloads/use-app-release'

import { ClientAppConsole } from './client-app-console'

export function AppsHub(props: { app: ClientAppId }) {
  const { t } = useTranslation()
  const navigate = useNavigate()

  const handleTabChange = (nextApp: string) => {
    if (nextApp !== 'connect' && nextApp !== 'desktop') return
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
            </TabsList>
          </Tabs>
          <FadeIn key={props.app}>
            <ClientAppConsole app={props.app} />
          </FadeIn>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
