import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ModelBrandIcon } from '@/features/playground/components/catalog/model-brand-icon'
import { useStatus } from '@/hooks/use-status'

import {
  buildModelAgentGuide,
  resolveGatewayBaseUrl,
} from '../lib/model-agent-guide'
import { formatSavings } from '../lib/price'
import type { IntegrationProfile, PricingModel } from '../types'

export function ModelDetailsHeader(props: {
  model: PricingModel
  integrationProfiles: IntegrationProfile[]
}) {
  const { t } = useTranslation()
  const { status } = useStatus()
  const model = props.model
  const title = model.display_name?.trim() || model.model_name
  const description = model.description || model.vendor_description || null
  const savings = formatSavings(model.savings_percent)
  const siteUrl = typeof window !== 'undefined' ? window.location.origin : ''
  const gatewayBaseUrl = resolveGatewayBaseUrl(status, siteUrl)
  const agentGuide = useMemo(
    () =>
      buildModelAgentGuide({
        model,
        integrationProfiles: props.integrationProfiles,
        gatewayBaseUrl,
        siteUrl,
      }),
    [gatewayBaseUrl, model, props.integrationProfiles, siteUrl]
  )

  return (
    <header className='space-y-4'>
      <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between'>
        <div className='flex min-w-0 items-start gap-4'>
          <span className='bg-card ring-border/60 flex size-12 shrink-0 items-center justify-center rounded-2xl shadow-xs ring-1'>
            <ModelBrandIcon
              modelName={model.model_name}
              icon={model.icon}
              vendorIcon={model.vendor_icon}
              size={26}
            />
          </span>
          <div className='min-w-0'>
            <div className='flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'>
              <h1 className='min-w-0 text-xl font-semibold tracking-tight sm:text-2xl'>
                {title}
              </h1>
              {savings && (
                <span className='bg-success-subtle text-success-subtle-foreground rounded-full px-2 py-0.5 text-sm font-semibold tabular-nums'>
                  {t('{{percent}}% below official price', {
                    percent: Math.round(model.savings_percent ?? 0),
                  })}
                </span>
              )}
            </div>
            {model.vendor_name && (
              <p className='text-muted-foreground mt-0.5 text-sm'>
                {model.vendor_name}
              </p>
            )}
            <div className='mt-1.5 flex min-w-0 items-center gap-1'>
              <code
                className='bg-muted text-foreground min-w-0 truncate rounded-md px-1.5 py-0.5 font-mono text-xs'
                title={model.model_name}
              >
                {model.model_name}
              </code>
              <CopyButton
                value={model.model_name}
                className='size-7 shrink-0'
                iconClassName='size-3.5'
                tooltip={t('Copy model name')}
                successTooltip={t('Copied!')}
                aria-label={t('Copy model name')}
              />
            </div>
          </div>
        </div>
        {agentGuide && (
          <CopyButton
            value={agentGuide}
            variant='outline'
            size='sm'
            className='border-primary/25 bg-primary/5 text-primary hover:bg-primary/10 hover:text-primary w-full shrink-0 justify-center sm:w-auto'
            iconClassName='size-3.5'
            tooltip={t(
              'Copy a self-contained guide with the exact model ID, verified endpoints, authentication, and examples.'
            )}
            successTooltip={t('Agent guide copied!')}
            aria-label={t('Copy Agent guide')}
          >
            {t('Copy Agent guide')}
          </CopyButton>
        )}
      </div>
      {description && (
        <p className='text-muted-foreground max-w-3xl text-sm leading-relaxed text-pretty sm:text-base'>
          {description}
        </p>
      )}
    </header>
  )
}
