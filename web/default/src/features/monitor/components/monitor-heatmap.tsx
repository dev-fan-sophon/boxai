import { useTranslation } from 'react-i18next'

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatBucketRange } from '@/features/group-status/lib/status'
import { toIntlLocale } from '@/i18n/languages'
import { cn } from '@/lib/utils'

import { formatPercent } from '../lib/monitor'
import type { MonitorModelSummary, MonitorStatus } from '../types'

// Same cell palette as the group status heatmap.
const CELL_CLASS: Record<MonitorStatus, string> = {
  healthy: 'bg-success/85 hover:bg-success',
  degraded: 'bg-warning/85 hover:bg-warning',
  resting: 'bg-warning/85 hover:bg-warning',
  down: 'bg-destructive/85 hover:bg-destructive',
  disabled: 'bg-destructive/85 hover:bg-destructive',
  no_traffic: 'bg-muted/60 hover:bg-muted',
}

type MonitorHeatmapProps = {
  models: MonitorModelSummary[]
  bucketSeconds: number
  onSelectModel?: (model: string) => void
}

/** Model × time grid: one row per model, one cell per series bucket. */
export function MonitorHeatmap(props: MonitorHeatmapProps) {
  const { i18n, t } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  if (props.models.length === 0) {
    return (
      <p className='text-muted-foreground text-xs'>{t('No series data')}</p>
    )
  }

  return (
    <TooltipProvider delay={200}>
      <div className='space-y-2'>
        {props.models.map((model) => (
          <div
            key={model.model_name}
            className='flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3'
          >
            <button
              type='button'
              className='hover:text-primary w-full truncate text-left font-mono text-xs sm:w-48 sm:shrink-0'
              title={model.model_name}
              onClick={() => props.onSelectModel?.(model.model_name)}
            >
              {model.model_name}
            </button>
            <div className='flex min-w-0 flex-1 flex-wrap gap-0.5'>
              {(model.series ?? []).map((point) => {
                const range = formatBucketRange(
                  point.ts,
                  props.bucketSeconds,
                  locale
                )
                const tip =
                  point.requests === 0
                    ? t('{{range}}, no request samples', { range })
                    : t(
                        '{{range}}, availability {{rate}}, {{count}} requests',
                        {
                          range,
                          rate: formatPercent(point.availability),
                          count: point.requests,
                        }
                      )
                return (
                  <Tooltip key={point.ts}>
                    <TooltipTrigger
                      render={
                        <span
                          tabIndex={0}
                          className={cn(
                            'h-3 w-2 rounded-[2px] transition-colors sm:h-3.5 sm:w-2.5',
                            CELL_CLASS[point.status]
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
          </div>
        ))}
        <div className='text-muted-foreground text-3xs flex flex-wrap gap-3 pt-1'>
          <LegendDot className={CELL_CLASS.healthy} label={t('Healthy')} />
          <LegendDot className={CELL_CLASS.degraded} label={t('Degraded')} />
          <LegendDot className={CELL_CLASS.down} label={t('Down')} />
          <LegendDot
            className={CELL_CLASS.no_traffic}
            label={t('No traffic')}
          />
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
