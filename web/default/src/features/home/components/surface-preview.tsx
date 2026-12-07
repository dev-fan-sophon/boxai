import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AudioLines,
  Clapperboard,
  ImageIcon,
  Network,
  type IconComponent,
} from '@/components/icons'
import { cn } from '@/lib/utils'

/**
 * Live panels inside the "what you get" cards. They draw the three core
 * product pillars at a glance: the API gateway, multi-model Chat, and Studio.
 *
 * Everything here is decorative — screen readers get the card's own prose — so
 * each panel is `aria-hidden` and carries no interactive target.
 */

const ROUTE_CYCLE_MS = 2600

/** The four request shapes the gateway accepts on one host. */
const GATEWAY_ROUTES = [
  { format: 'OpenAI', endpoint: '/v1/chat/completions' },
  { format: 'Responses', endpoint: '/v1/responses' },
  { format: 'Claude', endpoint: '/v1/messages' },
  { format: 'Gemini', endpoint: '/v1beta/…:generateContent' },
] as const

function PreviewFrame(props: { children: ReactNode; className?: string }) {
  return (
    <div
      aria-hidden='true'
      className={cn(
        'border-border/50 bg-muted/30 dark:bg-background/40 relative h-32 overflow-hidden rounded-xl border p-3',
        props.className
      )}
    >
      {props.children}
    </div>
  )
}

/**
 * Index that advances on a timer and freezes for visitors who asked for reduced
 * motion, so the panel shows one steady state instead of a loop they opted out
 * of.
 */
function useAmbientCycle(length: number, intervalMs: number) {
  const [index, setIndex] = useState(0)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const id = setInterval(
      () => setIndex((current) => (current + 1) % length),
      intervalMs
    )
    return () => clearInterval(id)
  }, [length, intervalMs])

  return index
}

export function GatewayPreview() {
  const { t } = useTranslation()
  const active = useAmbientCycle(GATEWAY_ROUTES.length, ROUTE_CYCLE_MS)
  const route = GATEWAY_ROUTES[active]

  return (
    <PreviewFrame className='flex flex-col justify-between'>
      <div className='flex flex-wrap gap-1'>
        {GATEWAY_ROUTES.map((item, index) => (
          <span
            key={item.format}
            className={cn(
              'transition-ui duration-page rounded-md px-1.5 py-0.5 font-mono text-3xs font-medium',
              index === active
                ? 'bg-chart-1/15 text-chart-1'
                : 'text-muted-foreground/60'
            )}
          >
            {item.format}
          </span>
        ))}
      </div>

      <div className='space-y-1.5'>
        <p className='text-muted-foreground/70 text-3xs font-mono tracking-wider uppercase'>
          {t('Base URL')}
        </p>
        <p className='text-foreground/80 truncate font-mono text-xs'>
          {typeof window === 'undefined' ? 'you-box.com' : window.location.host}
        </p>
        <p className='text-foreground/60 truncate font-mono text-xs'>
          <span className='text-chart-1 font-semibold'>POST</span>{' '}
          {route.endpoint}
        </p>
      </div>

      <div className='flex items-center gap-1.5'>
        <span className='bg-success surface-pulse size-1.5 rounded-full' />
        <span className='text-muted-foreground text-3xs font-mono'>200 OK</span>
      </div>
    </PreviewFrame>
  )
}

const CHAT_MODELS = ['Claude', 'GPT', 'Gemini'] as const

export function ChatPreview() {
  const { t } = useTranslation()
  const active = useAmbientCycle(CHAT_MODELS.length, ROUTE_CYCLE_MS)

  return (
    <PreviewFrame className='flex flex-col justify-between'>
      <div className='flex flex-wrap gap-1'>
        {CHAT_MODELS.map((model, index) => (
          <span
            key={model}
            className={cn(
              'transition-ui duration-page rounded-md px-1.5 py-0.5 font-mono text-3xs font-medium',
              index === active
                ? 'bg-chart-4/15 text-chart-4'
                : 'text-muted-foreground/60'
            )}
          >
            {model}
          </span>
        ))}
      </div>

      <div className='border-border/50 bg-background/60 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5'>
        <span className='text-muted-foreground text-2xs truncate'>
          {t('Compare two models side by side')}
        </span>
        <span className='bg-chart-4 surface-caret inline-block h-3 w-px shrink-0' />
      </div>

      <div className='text-muted-foreground text-3xs flex items-center justify-between font-mono'>
        <span>Artifacts · Reasoning</span>
        <span>$0.002</span>
      </div>
    </PreviewFrame>
  )
}

const STUDIO_TILES: { id: string; icon: IconComponent; tone: string }[] = [
  { id: 'image', icon: ImageIcon, tone: 'text-chart-10' },
  { id: 'video', icon: Clapperboard, tone: 'text-chart-2' },
  { id: 'audio', icon: AudioLines, tone: 'text-chart-5' },
  { id: 'canvas', icon: Network, tone: 'text-chart-3' },
]

export function StudioPreview() {
  const { t } = useTranslation()

  return (
    <PreviewFrame className='flex flex-col justify-between'>
      <div className='border-border/50 bg-background/60 flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5'>
        <span className='text-muted-foreground text-2xs truncate'>
          {t('a product shot on a marble table')}
        </span>
        <span className='bg-chart-10 surface-caret inline-block h-3 w-px shrink-0' />
      </div>

      <div className='grid grid-cols-4 gap-1.5'>
        {STUDIO_TILES.map((tile, index) => (
          <div
            key={tile.id}
            className='border-border/50 bg-background/60 relative flex h-12 items-center justify-center overflow-hidden rounded-lg border'
            style={
              { '--loop-delay': `${index * 360}ms` } as React.CSSProperties
            }
          >
            <tile.icon className={cn('size-4', tile.tone)} strokeWidth={1.5} />
            <span className='surface-sweep via-foreground/10 absolute inset-y-0 -left-1/3 w-1/3 bg-gradient-to-r from-transparent to-transparent' />
          </div>
        ))}
      </div>
    </PreviewFrame>
  )
}
