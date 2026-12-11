import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { DetailSection } from '@/components/master-detail'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  combineBillingExpr,
  splitBillingExprAndRequestRules,
} from '@/features/pricing/lib/billing-expr'
import { getCurrentIntlLocale } from '@/i18n/languages'

import { useSaveModelPricing } from '../hooks/use-save-model-pricing'
import {
  TOKEN_PRICE_FIELDS,
  modelPriceFields,
  officialSavingsPercent,
  parsePriceDraft,
  pricesAtOfficialPercent,
  type OfficialPriceSummary,
  type PriceField,
  type TokenPriceField,
} from '../lib'
import type { Model, ModelPriceFields } from '../types'
import { TieredPricingEditor } from './tiered-pricing-editor'

type EditableMode = 'per_token' | 'per_request' | 'tiered'

const TOKEN_PRICE_LABEL_KEYS: Record<TokenPriceField, string> = {
  input_price: 'Input price',
  output_price: 'Output price',
  cache_read_price: 'Cache read',
  cache_write_price: 'Cache write',
  image_input_price: 'Image input',
  audio_input_price: 'Audio input',
  audio_output_price: 'Audio output',
}

const UNPRICED: ModelPriceFields = {
  billing_mode: '',
  input_price: null,
  output_price: null,
  cache_read_price: null,
  cache_write_price: null,
  image_input_price: null,
  audio_input_price: null,
  audio_output_price: null,
  request_price: null,
  billing_expr: '',
}

/**
 * What the model sells for, in USD, next to the official price. Root edits
 * it; other admins see it read-only.
 */
export function ModelPriceSection(props: {
  model: Model
  official: OfficialPriceSummary | null
  canEdit: boolean
}) {
  const { t } = useTranslation()
  const model = props.model
  const official = props.official ?? {}
  const { save, saving } = useSaveModelPricing(model.id)
  const [mode, setMode] = useState<EditableMode>(
    model.billing_mode || 'per_token'
  )
  const [drafts, setDrafts] = useState<Record<PriceField, string>>(() => {
    const saved = modelPriceFields(model)
    const entries = [...TOKEN_PRICE_FIELDS, 'request_price' as const].map(
      (field) => [field, saved[field] == null ? '' : String(saved[field])]
    )
    return Object.fromEntries(entries) as Record<PriceField, string>
  })
  const [billingExpr, setBillingExpr] = useState(
    () => splitBillingExprAndRequestRules(model.billing_expr ?? '').billingExpr
  )
  const [requestRuleExpr, setRequestRuleExpr] = useState(
    () =>
      splitBillingExprAndRequestRules(model.billing_expr ?? '').requestRuleExpr
  )
  const [percent, setPercent] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)

  const usd = new Intl.NumberFormat(getCurrentIntlLocale(), {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 6,
  })
  const parsed = (field: PriceField) => {
    const value = parsePriceDraft(drafts[field])
    return Number.isNaN(value) ? null : value
  }
  const savings =
    mode === 'tiered'
      ? null
      : officialSavingsPercent(
          {
            billing_mode: mode,
            input_price: parsed('input_price'),
            output_price: parsed('output_price'),
            request_price: parsed('request_price'),
          },
          official
        )
  const percentValue = Number(percent)
  const percentValid =
    percent.trim() !== '' && percentValue > 0 && percentValue <= 1000
  const hasOfficialCounterpart =
    mode !== 'tiered' &&
    Object.keys(pricesAtOfficialPercent(official, 100, mode)).length > 0

  const applyPercent = () => {
    if (mode === 'tiered' || !percentValid) return
    const next = { ...drafts }
    const prices = pricesAtOfficialPercent(official, percentValue, mode)
    for (const [field, value] of Object.entries(prices)) {
      next[field as PriceField] = String(value)
    }
    setDrafts(next)
  }

  const submit = async (body: ModelPriceFields) => {
    setError(null)
    const failure = await save({
      ...body,
      official_pricing: model.official_pricing ?? '',
    })
    if (failure) {
      setError(failure)
      return false
    }
    toast.success(t('Price saved'))
    return true
  }

  const savePrice = () => {
    const body: ModelPriceFields = { ...UNPRICED, billing_mode: mode }
    if (mode === 'tiered') {
      body.billing_expr = combineBillingExpr(billingExpr, requestRuleExpr)
    } else {
      const fields: readonly PriceField[] =
        mode === 'per_token' ? TOKEN_PRICE_FIELDS : ['request_price']
      for (const field of fields) {
        const value = parsePriceDraft(drafts[field])
        if (Number.isNaN(value)) {
          setError(t('Prices must be numbers of at least 0.'))
          return
        }
        body[field] = value
      }
    }
    void submit(body)
  }

  const priceRow = (field: PriceField, label: string) => {
    const officialPrice = official[field]
    const price = parsed(field)
    let share = '—'
    if (officialPrice !== undefined && officialPrice > 0 && price !== null) {
      share = t('{{percent}}% of official', {
        percent: Math.round((price / officialPrice) * 100),
      })
    }
    return (
      <div
        key={field}
        className='grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-x-3 gap-y-1 sm:grid-cols-[10rem_9rem_minmax(0,1fr)_minmax(0,1fr)]'
      >
        <label htmlFor={`price-${field}`} className='text-sm'>
          {label}
          {(field === 'input_price' || field === 'output_price') && (
            <span className='text-destructive'> *</span>
          )}
        </label>
        <Input
          id={`price-${field}`}
          inputMode='decimal'
          placeholder={t('Optional')}
          readOnly={!props.canEdit}
          value={drafts[field]}
          onChange={(e) => setDrafts({ ...drafts, [field]: e.target.value })}
          className='h-8 tabular-nums'
        />
        <span className='text-muted-foreground text-xs tabular-nums'>
          {t('Official')}:{' '}
          {officialPrice === undefined ? '—' : usd.format(officialPrice)}
        </span>
        <span className='text-muted-foreground text-xs tabular-nums'>
          {share}
        </span>
      </div>
    )
  }

  let editor
  if (mode === 'per_token') {
    editor = (
      <div className='flex flex-col gap-2'>
        <p className='text-muted-foreground text-xs'>
          {t('USD per 1M tokens')}
        </p>
        {TOKEN_PRICE_FIELDS.map((field) =>
          priceRow(field, t(TOKEN_PRICE_LABEL_KEYS[field]))
        )}
      </div>
    )
  } else if (mode === 'per_request') {
    editor = (
      <div className='flex flex-col gap-2'>
        {priceRow('request_price', t('Request price'))}
        <p className='text-muted-foreground text-xs'>
          {t(
            'USD per call. Video generation models are billed per second instead.'
          )}
        </p>
      </div>
    )
  } else if (props.canEdit) {
    editor = (
      <TieredPricingEditor
        modelName={model.model_name}
        billingExpr={billingExpr}
        requestRuleExpr={requestRuleExpr}
        onBillingExprChange={setBillingExpr}
        onRequestRuleExprChange={setRequestRuleExpr}
      />
    )
  } else {
    editor = (
      <pre className='bg-muted/40 overflow-x-auto rounded-lg border p-3 font-mono text-xs whitespace-pre-wrap'>
        {model.billing_expr || '—'}
      </pre>
    )
  }

  let savingsText = null
  if (savings !== null) {
    savingsText =
      savings >= 0
        ? t('{{percent}}% cheaper than official', { percent: savings })
        : t('{{percent}}% above official', { percent: -savings })
  }

  return (
    <DetailSection
      id='price'
      title={t('Price')}
      description={
        props.canEdit ? undefined : t('Only the root user can change prices.')
      }
      actions={
        props.canEdit &&
        model.billing_mode && (
          <Button
            variant='outline'
            size='sm'
            className='text-destructive'
            disabled={saving}
            onClick={() => setRemoveOpen(true)}
          >
            {t('Remove price')}
          </Button>
        )
      }
    >
      <div className='flex flex-col gap-4'>
        {!model.billing_mode && (
          <p className='text-warning text-sm'>
            {t('This model has no price, so it cannot be sold.')}
          </p>
        )}
        <SegmentedControl<EditableMode>
          size='sm'
          aria-label={t('Billing mode')}
          disabled={!props.canEdit}
          value={mode}
          onValueChange={setMode}
          options={[
            { value: 'per_token', label: t('Per token') },
            { value: 'per_request', label: t('Per request') },
            { value: 'tiered', label: t('Tiered pricing') },
          ]}
        />
        {editor}
        {mode !== 'tiered' && (
          <p className='text-sm'>
            <span className='text-muted-foreground'>
              {mode === 'per_token'
                ? t('Savings (3 input : 1 output blend)')
                : t('Savings')}
              :{' '}
            </span>
            <span className='font-medium tabular-nums'>
              {savingsText ?? '—'}
            </span>
          </p>
        )}
        {props.canEdit && hasOfficialCounterpart && (
          <div className='flex flex-wrap items-center gap-2'>
            <Input
              aria-label={t('Percent of official price')}
              inputMode='decimal'
              placeholder='70'
              value={percent}
              onChange={(e) => setPercent(e.target.value)}
              className='h-8 w-20 tabular-nums'
            />
            <Button
              variant='outline'
              size='sm'
              disabled={!percentValid}
              onClick={applyPercent}
            >
              {t('Set prices to {{percent}}% of official', {
                percent: percentValid ? percentValue : 'X',
              })}
            </Button>
          </div>
        )}
        {error && (
          <Alert variant='destructive'>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {props.canEdit && (
          <div className='flex justify-end'>
            <Button size='sm' disabled={saving} onClick={savePrice}>
              {saving ? t('Saving...') : t('Save price')}
            </Button>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={t('Remove price')}
        desc={t(
          'Without a price, {{name}} cannot be sold until a new price is saved.',
          { name: model.model_name }
        )}
        destructive
        confirmText={t('Remove price')}
        isLoading={saving}
        handleConfirm={async () => {
          if (await submit(UNPRICED)) setRemoveOpen(false)
        }}
      />
    </DetailSection>
  )
}
