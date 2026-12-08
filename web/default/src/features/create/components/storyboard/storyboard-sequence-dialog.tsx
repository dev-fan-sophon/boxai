import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type SequenceClip = {
  index: number
  src: string
  prompt: string
}

/**
 * Continuous storyboard playback modal: steps sequentially through completed
 * scene videos with clickable scene pills so directors can preview pacing.
 */
export function StoryboardSequenceDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  clips: SequenceClip[]
}) {
  const { t } = useTranslation()
  const [activePos, setActivePos] = useState(0)
  const currentClip = props.clips[activePos] ?? props.clips[0]

  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (next) setActivePos(0)
        props.onOpenChange(next)
      }}
      title={t('Sequence preview')}
      description={
        currentClip
          ? t('Scene {{number}}', { number: currentClip.index + 1 })
          : undefined
      }
      contentClassName='sm:max-w-3xl border-border bg-popover text-foreground'
      footer={
        <div className='flex w-full items-center justify-between gap-2'>
          <span className='text-muted-foreground text-xs tabular-nums'>
            {t('{{current}} / {{total}} scenes', {
              current: Math.min(activePos + 1, props.clips.length),
              total: props.clips.length,
            })}
          </span>
          <Button
            type='button'
            size='sm'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
        </div>
      }
    >
      {currentClip && (
        <div className='space-y-3'>
          <div className='border-border/60 overflow-hidden rounded-xl border bg-black'>
            {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- user-generated storyboard sequence */}
            <video
              key={`${currentClip.index}-${currentClip.src}`}
              controls
              autoPlay
              src={currentClip.src}
              className='aspect-video max-h-[55dvh] w-full'
              onEnded={() => {
                if (activePos + 1 < props.clips.length) {
                  setActivePos(activePos + 1)
                }
              }}
            />
          </div>
          {currentClip.prompt && (
            <p className='text-muted-foreground bg-muted/30 rounded-lg px-3 py-2 text-xs leading-relaxed'>
              {currentClip.prompt}
            </p>
          )}
          <div className='flex flex-wrap gap-1.5'>
            {props.clips.map((clip, pos) => (
              <button
                key={clip.index}
                type='button'
                onClick={() => setActivePos(pos)}
                className={cn(
                  'text-2xs focus-visible:ring-ring transition-ui duration-control rounded-full border px-2.5 py-1 font-medium outline-none focus-visible:ring-2',
                  pos === activePos
                    ? 'border-primary/60 bg-primary/15 text-foreground'
                    : 'border-border/70 text-muted-foreground hover:text-foreground'
                )}
              >
                {t('Scene {{number}}', { number: clip.index + 1 })}
              </button>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  )
}
