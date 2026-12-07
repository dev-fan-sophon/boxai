import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ArrowRightLeft, Columns3 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { cn } from '@/lib/utils'

export type CompareMediaItem = {
  url: string
  prompt?: string
  model?: string
  label?: string
}

export function StudioCompareDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: [CompareMediaItem, CompareMediaItem] | null
}) {
  const { t } = useTranslation()
  const [mode, setMode] = useState<'side-by-side' | 'split'>('side-by-side')
  const [splitPercent, setSplitPercent] = useState(50)

  if (!props.items) return null
  const [first, second] = props.items
  const firstLabel = first.label || 'A'
  const secondLabel = second.label || 'B'

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='flex max-h-[90vh] max-w-5xl flex-col gap-4 overflow-hidden p-5 sm:max-w-5xl'>
        <DialogHeader className='flex flex-row items-center justify-between gap-3 space-y-0 pr-8'>
          <DialogTitle className='text-base font-semibold'>
            {t('Compare results')}
          </DialogTitle>
          <div
            className='bg-muted/60 border-border/70 inline-flex items-center gap-1 rounded-lg border p-0.5'
            role='group'
            aria-label={t('Comparison view mode')}
          >
            <Button
              type='button'
              size='xs'
              variant={mode === 'side-by-side' ? 'secondary' : 'ghost'}
              onClick={() => setMode('side-by-side')}
            >
              <Columns3 aria-hidden='true' />
              {t('Side by side')}
            </Button>
            <Button
              type='button'
              size='xs'
              variant={mode === 'split' ? 'secondary' : 'ghost'}
              onClick={() => setMode('split')}
            >
              <ArrowRightLeft aria-hidden='true' />
              {t('Split slider')}
            </Button>
          </div>
        </DialogHeader>

        {mode === 'side-by-side' ? (
          <div className='grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto md:grid-cols-2'>
            {[
              { key: 'first', label: firstLabel, item: first },
              { key: 'second', label: secondLabel, item: second },
            ].map(({ key, label, item }) => (
              <figure
                key={key}
                className='border-border/70 bg-muted/20 flex flex-col overflow-hidden rounded-xl border'
              >
                <div className='bg-muted/30 flex items-center justify-between gap-2 border-b px-3 py-1.5 text-xs'>
                  <span className='font-semibold'>{label}</span>
                  {item.model && (
                    <span className='text-muted-foreground truncate'>
                      {item.model}
                    </span>
                  )}
                </div>
                <div className='bg-background/60 flex min-h-60 flex-1 items-center justify-center p-2'>
                  <img
                    src={item.url}
                    alt={item.prompt || label}
                    className='max-h-[56vh] w-full rounded-lg object-contain'
                  />
                </div>
                {item.prompt && (
                  <figcaption className='text-muted-foreground border-t px-3 py-2 text-xs'>
                    <p className='line-clamp-2'>{item.prompt}</p>
                  </figcaption>
                )}
              </figure>
            ))}
          </div>
        ) : (
          <div className='flex min-h-0 flex-1 flex-col gap-3'>
            <div className='border-border/70 bg-muted/20 relative flex h-[min(60vh,520px)] w-full items-center justify-center overflow-hidden rounded-xl border select-none'>
              <img
                src={second.url}
                alt={second.prompt || secondLabel}
                className='h-full w-full object-contain'
              />
              <img
                src={first.url}
                alt={first.prompt || firstLabel}
                style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
                className='pointer-events-none absolute inset-0 h-full w-full object-contain'
              />
              <div
                aria-hidden='true'
                style={{ left: `${splitPercent}%` }}
                className='bg-primary/90 pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2'
              >
                <span className='bg-primary text-primary-foreground text-2xs absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full px-1.5 py-0.5 font-semibold shadow-sm'>
                  {splitPercent}%
                </span>
              </div>
              <span className='bg-background/85 text-2xs absolute top-3 left-3 rounded-md border px-2 py-0.5 font-medium backdrop-blur-xs'>
                {firstLabel}
                {first.model ? ` · ${first.model}` : ''}
              </span>
              <span className='bg-background/85 text-2xs absolute top-3 right-3 rounded-md border px-2 py-0.5 font-medium backdrop-blur-xs'>
                {secondLabel}
                {second.model ? ` · ${second.model}` : ''}
              </span>
            </div>
            <div className='flex items-center gap-3 px-1'>
              <span className='text-muted-foreground text-xs font-medium'>
                {firstLabel}
              </span>
              <input
                type='range'
                min={0}
                max={100}
                value={splitPercent}
                onChange={(event) =>
                  setSplitPercent(Number(event.target.value))
                }
                aria-label={t('Comparison split position')}
                className={cn(
                  'accent-primary h-1.5 w-full cursor-ew-resize rounded-lg'
                )}
              />
              <span className='text-muted-foreground text-xs font-medium'>
                {secondLabel}
              </span>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
