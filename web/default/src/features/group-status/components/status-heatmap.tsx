import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import {
  formatBucketRange,
  seriesCellTone,
  type StatusTone,
} from '../lib/status'
import type { GroupStatusSeriesPoint } from '../types'

const CELL_CLASS: Record<StatusTone | 'empty', string> = {
  healthy: 'bg-success/85 hover:bg-success',
  slow: 'bg-warning/85 hover:bg-warning',
  down: 'bg-destructive/85 hover:bg-destructive',
  observing: 'bg-muted',
  empty: 'bg-muted/60 hover:bg-muted',
}

type StatusHeatmapProps = {
  series: GroupStatusSeriesPoint[]
  bucketSeconds: number
}

export function StatusHeatmap(props: StatusHeatmapProps) {
  const { i18n, t } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (!props.series?.length) {
    return (
      <p className='text-muted-foreground text-xs'>{t('No series data')}</p>
    )
  }

  return (
    <TooltipProvider delay={200}>
      <div className='space-y-1.5'>
        <div className='flex flex-wrap gap-0.5'>
          {props.series.map((point) => {
            const tone = seriesCellTone(point.success_rate, point.request_count)
            const range = formatBucketRange(
              point.ts,
              props.bucketSeconds,
              locale
            )
            let tip: string
            if (tone === 'empty') {
              tip = t('{{range}}, no request samples', { range })
            } else {
              tip = t('{{range}}, success rate {{rate}}%', {
                range,
                rate:
                  point.success_rate != null
                    ? point.success_rate.toFixed(1)
                    : '—',
              })
            }

            return (
              <Tooltip key={point.ts}>
                <TooltipTrigger
                  render={
                    <button
                      type='button'
                      className={cn(
                        'h-3 w-2 rounded-[2px] transition-colors sm:h-3.5 sm:w-2.5',
                        CELL_CLASS[tone]
                      )}
                      aria-label={tip}
                    />
                  }
                />
                <TooltipContent side='top' className='text-xs'>
                  {tip}
                </TooltipContent>
              </Tooltip>
            )
          })}
        </div>
        <div className='text-muted-foreground text-3xs flex flex-wrap gap-3'>
          <LegendDot className={CELL_CLASS.healthy} label={t('Smooth')} />
          <LegendDot className={CELL_CLASS.slow} label={t('Slow')} />
          <LegendDot className={CELL_CLASS.down} label={t('Fault')} />
          <LegendDot className={CELL_CLASS.empty} label={t('No samples')} />
        </div>
      </div>
    </TooltipProvider>
  )
}

function LegendDot(props: { className: string; label: string }) {
  return (
    <span className='inline-flex items-center gap-1'>
      <span className={cn('size-2 rounded-[2px]', props.className)} />
      {props.label}
    </span>
  )
}
