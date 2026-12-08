import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import {
  Activity,
  AlertCircle,
  Clock,
  Loader2,
  RefreshCcw,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { cn } from '@/lib/utils'

import { useStudioContext } from '../../context/studio-context'

/**
 * Studio-wide render queue popover in the left rail (and mobile header):
 * shows queued, running, and failed runs across all creation modalities
 * with per-job and batch Retry / Cancel / Dismiss controls.
 */
export function QueuePopover(props: {
  compact?: boolean
  side?: 'right' | 'bottom'
  align?: 'start' | 'end'
}) {
  const { t } = useTranslation()
  const studio = useStudioContext()
  const runs = studio.pendingRuns
  const active = runs.filter((job) => job.status !== 'error')
  const queued = runs.filter((job) => job.status === 'queued')
  const failed = runs.filter((job) => job.status === 'error')
  const count = runs.length
  const hasFailures = failed.length > 0 && active.length === 0

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type='button'
            title={
              active.length > 0
                ? t('{{count}} generating', { count: active.length })
                : t('Generation queue')
            }
            aria-label={
              active.length > 0
                ? t('{{count}} generating', { count: active.length })
                : t('Generation queue')
            }
            className={cn(
              'focus-visible:ring-ring transition-ui duration-control relative inline-flex shrink-0 items-center justify-center outline-none focus-visible:ring-2',
              props.compact
                ? 'size-10 rounded-xl text-muted-foreground hover:bg-accent hover:text-foreground'
                : 'h-7 gap-1.5 rounded-full bg-muted/70 px-2.5 text-xs font-medium text-muted-foreground ring-1 ring-border/60 hover:text-foreground',
              active.length > 0 && 'text-primary',
              hasFailures && 'text-destructive'
            )}
          />
        }
      >
        {active.length > 0 ? (
          <Loader2
            className={cn(
              'animate-spin',
              props.compact ? 'size-4' : 'size-3.5'
            )}
            aria-hidden='true'
          />
        ) : (
          <Activity
            className={props.compact ? 'size-4' : 'size-3.5'}
            aria-hidden='true'
          />
        )}
        {!props.compact && (
          <span className='tabular-nums'>
            {active.length > 0
              ? t('{{count}} generating', { count: active.length })
              : t('Queue')}
          </span>
        )}
        {props.compact && count > 0 && (
          <span
            className={cn(
              'text-4xs absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 font-semibold tabular-nums',
              hasFailures
                ? 'bg-destructive text-destructive-foreground'
                : 'bg-primary text-primary-foreground'
            )}
          >
            {count > 99 ? '99+' : count}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent
        side={props.side ?? 'right'}
        align={props.align ?? 'start'}
        sideOffset={8}
        className='w-80 gap-2.5 p-3'
      >
        <PopoverHeader className='flex-row items-center justify-between gap-2 space-y-0'>
          <PopoverTitle className='text-sm'>
            {t('Generation queue')}
          </PopoverTitle>
          <div className='flex items-center gap-1'>
            {queued.length > 1 && (
              <Button
                type='button'
                size='xs'
                variant='ghost'
                className='text-muted-foreground text-2xs h-6 px-1.5'
                onClick={() =>
                  studio.cancelQueued(queued.map((job) => job.clientId))
                }
              >
                {t('Cancel queued')}
              </Button>
            )}
            {failed.length > 1 && (
              <Button
                type='button'
                size='xs'
                variant='ghost'
                className='text-destructive text-2xs h-6 px-1.5'
                onClick={() =>
                  studio.retryRuns(failed.map((job) => job.clientId))
                }
              >
                {t('Retry all')}
              </Button>
            )}
          </div>
        </PopoverHeader>

        {runs.length === 0 ? (
          <p className='text-muted-foreground py-5 text-center text-xs'>
            {t('No active or failed jobs right now.')}
          </p>
        ) : (
          <ul className='max-h-72 space-y-1.5 overflow-y-auto overscroll-contain pr-0.5'>
            {runs.map((job) => (
              <li
                key={job.clientId}
                className='border-border/60 bg-muted/30 flex items-start gap-2 rounded-xl border p-2'
              >
                <span className='mt-0.5 shrink-0'>
                  {job.status === 'running' && (
                    <Loader2
                      className='text-primary size-3.5 animate-spin'
                      aria-hidden='true'
                    />
                  )}
                  {job.status === 'queued' && (
                    <Clock
                      className='text-muted-foreground size-3.5'
                      aria-hidden='true'
                    />
                  )}
                  {job.status === 'error' && (
                    <AlertCircle
                      className='text-destructive size-3.5'
                      aria-hidden='true'
                    />
                  )}
                </span>
                <Link
                  to='/studio/$tool'
                  params={{ tool: job.input.modality }}
                  className='min-w-0 flex-1 space-y-0.5'
                >
                  <p className='text-foreground line-clamp-1 text-xs font-medium'>
                    {job.input.prompt || t('(no prompt)')}
                  </p>
                  <p className='text-muted-foreground text-3xs flex items-center gap-1.5 truncate'>
                    <span className='uppercase'>{job.input.modality}</span>
                    <span>·</span>
                    <span className='truncate font-mono'>
                      {job.input.model}
                    </span>
                  </p>
                  {job.status === 'error' && job.error && (
                    <p className='text-destructive text-3xs line-clamp-1'>
                      {job.error}
                    </p>
                  )}
                </Link>
                <div className='flex shrink-0 items-center gap-0.5'>
                  {job.status === 'error' && (
                    <Button
                      type='button'
                      size='icon-xs'
                      variant='ghost'
                      aria-label={t('Retry')}
                      title={t('Retry')}
                      onClick={() => studio.retryRuns([job.clientId])}
                    >
                      <RefreshCcw className='size-3' />
                    </Button>
                  )}
                  <Button
                    type='button'
                    size='icon-xs'
                    variant='ghost'
                    aria-label={
                      job.status === 'error' ? t('Dismiss') : t('Cancel')
                    }
                    title={job.status === 'error' ? t('Dismiss') : t('Cancel')}
                    onClick={() =>
                      job.status === 'error'
                        ? studio.dismissRuns([job.clientId])
                        : studio.cancelQueued([job.clientId])
                    }
                  >
                    <X className='size-3' />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}
