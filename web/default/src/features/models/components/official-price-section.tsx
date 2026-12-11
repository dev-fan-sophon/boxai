import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DetailSection } from '@/components/master-detail'
import { StatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Skeleton } from '@/components/ui/skeleton'

import { useSaveModelPricing } from '../hooks/use-save-model-pricing'
import {
  REQUEST_PRICE_UNITS,
  buildManualOfficialReference,
  modelPriceFields,
  parsePriceDraft,
  summarizeOfficialPrice,
  type RequestPriceUnit,
} from '../lib'
import type {
  Model,
  OfficialPricingReference,
  OfficialPricingSource,
} from '../types'
import { OfficialRatesTable } from './official-rates-table'

const OVERRIDE_PRICE_FIELDS = [
  { key: 'input_price', labelKey: 'Input price' },
  { key: 'output_price', labelKey: 'Output price' },
  { key: 'cache_read_price', labelKey: 'Cache read' },
  { key: 'cache_write_price', labelKey: 'Cache write' },
] as const

type OverrideDraft = Record<
  | (typeof OVERRIDE_PRICE_FIELDS)[number]['key']
  | 'request_price'
  | 'source_url'
  | 'verified_at',
  string
> & { request_unit: RequestPriceUnit }

function draftFromReference(
  reference: OfficialPricingReference | null
): OverrideDraft {
  const summary = reference ? summarizeOfficialPrice(reference) : {}
  const text = (value: number | undefined) =>
    value === undefined ? '' : String(value)
  const unit = REQUEST_PRICE_UNITS.find((u) => u === summary.request_unit)
  return {
    input_price: text(summary.input_price),
    output_price: text(summary.output_price),
    cache_read_price: text(summary.cache_read_price),
    cache_write_price: text(summary.cache_write_price),
    request_price: text(summary.request_price),
    request_unit: unit ?? 'request',
    source_url: reference?.source_url ?? '',
    verified_at: reference?.verified_at ?? '',
  }
}

/**
 * The official price the model is compared with: the provider's published
 * price or a manual override that root can set and clear.
 */
export function OfficialPriceSection(props: {
  model: Model
  reference: OfficialPricingReference | null
  source: OfficialPricingSource
  loading: boolean
  canEdit: boolean
}) {
  const { t } = useTranslation()
  const { save, saving } = useSaveModelPricing(props.model.id)
  const [draft, setDraft] = useState<OverrideDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const reference = props.reference

  const saveOverride = async (officialPricing: string) => {
    setError(null)
    const failure = await save({
      ...modelPriceFields(props.model),
      official_pricing: officialPricing,
    })
    if (failure) {
      setError(failure)
      return
    }
    setDraft(null)
    toast.success(t('Official price saved'))
  }

  const submitDraft = () => {
    if (!draft) return
    const prices = {
      input_price: parsePriceDraft(draft.input_price),
      output_price: parsePriceDraft(draft.output_price),
      cache_read_price: parsePriceDraft(draft.cache_read_price),
      cache_write_price: parsePriceDraft(draft.cache_write_price),
      request_price: parsePriceDraft(draft.request_price),
    }
    const values = Object.values(prices)
    if (values.some((value) => Number.isNaN(value))) {
      setError(t('Prices must be numbers of at least 0.'))
      return
    }
    if (values.every((value) => value === null)) {
      setError(t('Enter at least one official price.'))
      return
    }
    const manual = buildManualOfficialReference({
      ...prices,
      request_unit: draft.request_unit,
      source_url: draft.source_url,
      verified_at: draft.verified_at,
    })
    void saveOverride(JSON.stringify(manual))
  }

  let sourceBadge = null
  if (props.source === 'manual') {
    sourceBadge = (
      <StatusBadge
        label={t('Manual override')}
        variant='info'
        size='sm'
        copyable={false}
      />
    )
  } else if (props.source === 'provider') {
    sourceBadge = (
      <StatusBadge
        label={t('Provider price')}
        variant='neutral'
        size='sm'
        copyable={false}
      />
    )
  }

  const actions = props.canEdit && !draft && (
    <>
      {props.source === 'manual' && (
        <Button
          variant='outline'
          size='sm'
          disabled={saving}
          onClick={() => void saveOverride('')}
        >
          {t('Clear override')}
        </Button>
      )}
      <Button
        variant='outline'
        size='sm'
        onClick={() => {
          setError(null)
          setDraft(draftFromReference(reference))
        }}
      >
        {props.source === 'manual'
          ? t('Edit override')
          : t('Set manual override')}
      </Button>
    </>
  )

  let body
  if (props.loading) {
    body = <Skeleton className='h-24 w-full rounded-lg' />
  } else if (!reference) {
    body = (
      <p className='text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-sm'>
        {t(
          'No official price is known for this model, so savings cannot be shown.'
        )}
      </p>
    )
  } else {
    body = (
      <div className='flex flex-col gap-3'>
        <div className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
          {sourceBadge}
          {reference.provider && (
            <span>
              {t('Official reference from {{provider}}', {
                provider: reference.provider,
              })}
            </span>
          )}
          {reference.source_url && (
            <a
              className='text-primary underline underline-offset-4'
              href={reference.source_url}
              target='_blank'
              rel='noopener noreferrer'
            >
              {t('Official pricing documentation')}
            </a>
          )}
          {reference.verified_at && (
            <span>
              {t('Verified on {{date}}', { date: reference.verified_at })}
            </span>
          )}
        </div>
        <OfficialRatesTable reference={reference} />
        {reference.notes && (
          <p className='text-muted-foreground text-xs leading-relaxed'>
            <span className='font-medium'>
              {t('Conditions (source text)')}:{' '}
            </span>
            {reference.notes}
          </p>
        )}
      </div>
    )
  }

  return (
    <DetailSection
      id='official-price'
      title={t('Official price')}
      description={t('The price savings are compared with, in USD.')}
      actions={actions}
    >
      {body}
      {draft && (
        <div className='mt-4 flex flex-col gap-3 rounded-lg border p-3'>
          <p className='text-sm font-medium'>
            {t('Manual official price (USD)')}
          </p>
          <div className='grid gap-3 sm:grid-cols-2'>
            {OVERRIDE_PRICE_FIELDS.map((field) => (
              <Field key={field.key} className='gap-1.5'>
                <FieldLabel htmlFor={`official-${field.key}`}>
                  {t(field.labelKey)}
                </FieldLabel>
                <Input
                  id={`official-${field.key}`}
                  inputMode='decimal'
                  placeholder={t('USD per 1M tokens')}
                  value={draft[field.key]}
                  onChange={(e) =>
                    setDraft({ ...draft, [field.key]: e.target.value })
                  }
                />
              </Field>
            ))}
            <Field className='gap-1.5'>
              <FieldLabel htmlFor='official-request_price'>
                {t('Request price')}
              </FieldLabel>
              <div className='flex gap-2'>
                <Input
                  id='official-request_price'
                  inputMode='decimal'
                  placeholder='USD'
                  value={draft.request_price}
                  onChange={(e) =>
                    setDraft({ ...draft, request_price: e.target.value })
                  }
                />
                <NativeSelect
                  aria-label={t('Per unit')}
                  value={draft.request_unit}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      request_unit: e.target.value as RequestPriceUnit,
                    })
                  }
                >
                  <NativeSelectOption value='request'>
                    {t('Request')}
                  </NativeSelectOption>
                  <NativeSelectOption value='image'>
                    {t('Image')}
                  </NativeSelectOption>
                  <NativeSelectOption value='second'>
                    {t('Second')}
                  </NativeSelectOption>
                </NativeSelect>
              </div>
            </Field>
            <Field className='gap-1.5'>
              <FieldLabel htmlFor='official-verified_at'>
                {t('Verified date')}
              </FieldLabel>
              <Input
                id='official-verified_at'
                type='date'
                value={draft.verified_at}
                onChange={(e) =>
                  setDraft({ ...draft, verified_at: e.target.value })
                }
              />
            </Field>
            <Field className='gap-1.5 sm:col-span-2'>
              <FieldLabel htmlFor='official-source_url'>
                {t('Source URL')}
              </FieldLabel>
              <Input
                id='official-source_url'
                type='url'
                placeholder='https://'
                value={draft.source_url}
                onChange={(e) =>
                  setDraft({ ...draft, source_url: e.target.value })
                }
              />
            </Field>
          </div>
          {error && (
            <Alert variant='destructive'>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <div className='flex justify-end gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={saving}
              onClick={() => {
                setDraft(null)
                setError(null)
              }}
            >
              {t('Cancel')}
            </Button>
            <Button size='sm' disabled={saving} onClick={submitDraft}>
              {saving ? t('Saving...') : t('Save')}
            </Button>
          </div>
        </div>
      )}
      {!draft && error && (
        <Alert variant='destructive' className='mt-3'>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </DetailSection>
  )
}
