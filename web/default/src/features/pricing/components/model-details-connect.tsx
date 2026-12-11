import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { Code2, Laptop, Plug } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import type { IntegrationProfile, PricingModel } from '../types'
import { ModelDetailsApi } from './model-details-api'

/**
 * The three ways to use a model: the Connect desktop app, the MCP media
 * tools, or the API with a key.
 */
export function ModelDetailsConnect(props: {
  model: PricingModel
  endpointMap: Record<string, { path?: string; method?: string }>
  integrationProfiles: IntegrationProfile[]
}) {
  const { t } = useTranslation()

  return (
    <Tabs defaultValue='connect' className='gap-4'>
      <TabsList>
        <TabsTrigger value='connect' className='gap-1.5'>
          <Laptop className='size-3.5' aria-hidden='true' />
          {t('Connect')}
        </TabsTrigger>
        <TabsTrigger value='mcp' className='gap-1.5'>
          <Plug className='size-3.5' aria-hidden='true' />
          {t('MCP')}
        </TabsTrigger>
        <TabsTrigger value='api' className='gap-1.5'>
          <Code2 className='size-3.5' aria-hidden='true' />
          {t('API')}
        </TabsTrigger>
      </TabsList>

      <TabsContent value='connect' className='space-y-3 outline-none'>
        <p className='text-muted-foreground max-w-2xl text-sm leading-relaxed'>
          {t(
            'Use this model in Claude Code, Codex and other coding agents through the BoxAI Connect desktop app. You sign in with your browser; no API key needed.'
          )}
        </p>
        <Button size='sm' render={<Link to='/connect' />}>
          {t('Get BoxAI Connect')}
        </Button>
      </TabsContent>

      <TabsContent value='mcp' className='space-y-3 outline-none'>
        <p className='text-muted-foreground max-w-2xl text-sm leading-relaxed'>
          {t(
            'Give any MCP client BoxAI image, video, speech and music tools. You authorize it in your browser; no API key needed.'
          )}
        </p>
        <Button size='sm' variant='outline' render={<Link to='/mcp-server' />}>
          {t('Install MCP')}
        </Button>
      </TabsContent>

      <TabsContent value='api' className='outline-none'>
        <ModelDetailsApi
          model={props.model}
          endpointMap={props.endpointMap}
          integrationProfiles={props.integrationProfiles}
        />
      </TabsContent>
    </Tabs>
  )
}
