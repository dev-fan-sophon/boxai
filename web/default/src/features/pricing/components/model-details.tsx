import { Link, useParams, useSearch } from '@tanstack/react-router'
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { CurrencyToggle } from '@/components/currency-toggle'
import { ArrowLeft } from '@/components/icons'
import { PublicLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useSeo } from '@/hooks/use-page-seo'

import { usePricingData } from '../hooks/use-pricing-data'
import { ModelDetailsCapabilities } from './model-details-capabilities'
import { ModelDetailsConnect } from './model-details-connect'
import { ModelDetailsHeader } from './model-details-header'
import { ModelDetailsPerformance } from './model-details-performance'
import { ModelPriceComparison } from './model-price-comparison'

const SKELETON_KEYS = ['first', 'second', 'third', 'fourth']

function Section(props: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-foreground text-base font-semibold'>
          {props.title}
        </h2>
        {props.action}
      </div>
      {props.children}
    </section>
  )
}

/** `/pricing/$modelId`: price comparison, capabilities and how to connect. */
export function ModelDetails() {
  const { t } = useTranslation()
  const { modelId } = useParams({ from: '/_public/pricing/$modelId/' })
  const listSearch = useSearch({ from: '/_public/pricing/$modelId/' })
  const { models, endpointMap, integrationProfiles, isLoading } =
    usePricingData()

  const model = useMemo(
    () => models.find((item) => item.model_name === modelId) ?? null,
    [models, modelId]
  )

  const modelSeo = useMemo(() => {
    const name = model?.display_name || model?.model_name || modelId
    if (!name) return null
    return {
      title: t('{{name}} Pricing', { name }),
      description: t(
        'Pricing and capabilities for model {{name}} on BoxAI (you-box.com), the unified AI API gateway.',
        { name }
      ),
      // Let useSeo default path to the active router pathname so override keys match.
    }
  }, [model, modelId, t])
  useSeo(modelSeo)

  if (isLoading) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-5xl px-4 sm:px-6'>
          <Skeleton className='mb-4 h-5 w-16' />
          <div className='space-y-2'>
            <Skeleton className='h-7 w-64' />
            <Skeleton className='h-4 w-40' />
            <Skeleton className='h-4 w-full max-w-md' />
          </div>
          <div className='mt-6 space-y-3'>
            {SKELETON_KEYS.map((key) => (
              <Skeleton key={key} className='h-24 w-full' />
            ))}
          </div>
        </div>
      </PublicLayout>
    )
  }

  if (!model) {
    return (
      <PublicLayout>
        <div className='mx-auto max-w-2xl px-4 text-center sm:px-6'>
          <h2 className='mb-1 text-base font-semibold'>
            {t('Model not found')}
          </h2>
          <p className='text-muted-foreground mb-4 text-sm'>
            {t("The model you're looking for doesn't exist.")}
          </p>
          <Button
            variant='outline'
            size='sm'
            render={<Link to='/pricing' search={listSearch} />}
          >
            {t('Back to Models')}
          </Button>
        </div>
      </PublicLayout>
    )
  }

  return (
    <PublicLayout>
      <div className='mx-auto max-w-5xl space-y-8 px-0 pt-6 pb-10 sm:px-6 sm:pt-10'>
        <div className='space-y-4'>
          <Link
            to='/pricing'
            search={listSearch}
            className='text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs'
          >
            <ArrowLeft className='size-3.5' aria-hidden='true' />
            {t('Back to Models')}
          </Link>
          <ModelDetailsHeader
            model={model}
            integrationProfiles={integrationProfiles}
          />
        </div>

        <Section title={t('Pricing')} action={<CurrencyToggle />}>
          <ModelPriceComparison model={model} />
        </Section>

        <Section title={t('Capabilities')}>
          <ModelDetailsCapabilities model={model} />
        </Section>

        <Section title={t('How to connect')}>
          <ModelDetailsConnect
            model={model}
            endpointMap={endpointMap}
            integrationProfiles={integrationProfiles}
          />
        </Section>

        <Section title={t('Performance')}>
          <ModelDetailsPerformance model={model} />
        </Section>

        {model.usage_notes && (
          <Section title={t('Usage notes')}>
            <p className='text-muted-foreground text-sm leading-relaxed whitespace-pre-wrap'>
              {model.usage_notes}
            </p>
          </Section>
        )}
      </div>
    </PublicLayout>
  )
}
