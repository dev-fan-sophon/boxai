import { useTranslation } from 'react-i18next'

import { ExternalLink } from '@/components/icons'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { getCurrentIntlLocale } from '@/i18n/languages'

import { formatTokenCount } from '../lib/model-helpers'
import {
  EXAMPLE_INPUT_TOKENS,
  EXAMPLE_OUTPUT_TOKENS,
  formatPrice,
  getExampleConversationCost,
  getOfficialLongContextRows,
  getPriceRows,
  shareOfOfficial,
} from '../lib/price'
import type { PricingModel } from '../types'
import { DynamicPricingBreakdown } from './dynamic-pricing-breakdown'

type ComparisonRow = {
  key: string
  label: string
  /** Shown after token prices; request rows carry the unit in the label. */
  unit: string
  price: number | null
  official: number | null
}

function ShareCell(props: { price: number | null; official: number | null }) {
  const share =
    props.price == null ? null : shareOfOfficial(props.price, props.official)
  if (share == null) return <span className='text-muted-foreground'>—</span>
  return (
    <span
      className={
        share < 100 ? 'text-success font-semibold' : 'text-muted-foreground'
      }
    >
      {share}%
    </span>
  )
}

function formatVerifiedDate(value: string): string {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return value
  return new Date(time).toLocaleDateString(getCurrentIntlLocale(), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

/**
 * BoxAI price next to the provider's official price for every price the
 * model sets, plus official long-context rates and a worked example.
 */
export function ModelPriceComparison(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const model = props.model
  const tokenUnit = model.billing_mode === 'per_request' ? '' : '/1M'
  const rows: ComparisonRow[] = [
    ...getPriceRows(model).map((row) => ({
      key: row.key,
      label: t(row.labelKey),
      unit: tokenUnit,
      price: row.price,
      official: row.official,
    })),
    ...getOfficialLongContextRows(model).map((row) => ({
      key: row.key,
      label: `${t(row.labelKey)} · ${t('Long context')} > ${formatTokenCount(row.minContextTokens)}`,
      unit: '/1M',
      price: row.price,
      official: row.official,
    })),
  ]
  const example = getExampleConversationCost(model)
  const official = model.official

  return (
    <div className='space-y-4'>
      {rows.length > 0 && (
        <div className='ring-border overflow-hidden rounded-xl ring-1'>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='text-muted-foreground font-medium'>
                  {t('Price')}
                </TableHead>
                <TableHead className='text-right font-medium'>BoxAI</TableHead>
                <TableHead className='text-muted-foreground text-right font-medium'>
                  {t('Official')}
                </TableHead>
                <TableHead className='text-muted-foreground text-right font-medium'>
                  {t('Share of official')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className='text-muted-foreground min-w-32 whitespace-normal'>
                    {row.label}
                  </TableCell>
                  <TableCell className='text-right font-semibold whitespace-nowrap'>
                    {row.price == null ? '—' : formatPrice(row.price)}
                    {row.price != null && row.unit && (
                      <span className='text-muted-foreground text-2xs ml-0.5 font-normal'>
                        {row.unit}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className='text-muted-foreground text-right whitespace-nowrap'>
                    {row.official == null ? '—' : formatPrice(row.official)}
                  </TableCell>
                  <TableCell className='text-right'>
                    <ShareCell price={row.price} official={row.official} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {model.billing_mode === 'tiered' && (
        <DynamicPricingBreakdown billingExpr={model.billing_expr} />
      )}

      {example && (
        <p className='bg-muted/40 rounded-lg px-3 py-2.5 text-sm'>
          <span className='text-muted-foreground'>
            {t(
              'One conversation of {{input}} input + {{output}} output tokens',
              {
                input: EXAMPLE_INPUT_TOKENS.toLocaleString(
                  getCurrentIntlLocale()
                ),
                output: EXAMPLE_OUTPUT_TOKENS.toLocaleString(
                  getCurrentIntlLocale()
                ),
              }
            )}
            :{' '}
          </span>
          <span className='font-semibold tabular-nums'>
            BoxAI {formatPrice(example.boxai)}
          </span>
          {example.official != null && (
            <span className='text-muted-foreground tabular-nums'>
              {' · '}
              {t('Official')} <s>{formatPrice(example.official)}</s>
            </span>
          )}
        </p>
      )}

      {(official?.source_url || official?.verified_at) && (
        <p className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
          {official.source_url && (
            <a
              href={official.source_url}
              target='_blank'
              rel='noopener noreferrer'
              className='text-primary inline-flex items-center gap-1 hover:underline'
            >
              {t('Official pricing source')}
              <ExternalLink className='size-3' aria-hidden='true' />
            </a>
          )}
          {official.verified_at && (
            <span>
              {t('Verified on {{date}}', {
                date: formatVerifiedDate(official.verified_at),
              })}
            </span>
          )}
        </p>
      )}
    </div>
  )
}
