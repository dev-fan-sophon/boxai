import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import {
  ArrowRight,
  AudioLines,
  Check,
  Clapperboard,
  ImageIcon,
  Music,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import { CLIENT_APPS } from '@/features/client-apps/constants'
import { cn } from '@/lib/utils'

import { MCP_SERVER_NAME, mcpServerUrl } from './install'

function currentOrigin() {
  return typeof window === 'undefined'
    ? 'https://you-box.com'
    : window.location.origin
}

const MEDIA_CHIPS = [
  { icon: ImageIcon, labelKey: 'Images' },
  { icon: Clapperboard, labelKey: 'Video' },
  { icon: AudioLines, labelKey: 'Speech' },
  { icon: Music, labelKey: 'Music' },
] as const

/**
 * The two ways to bring BoxAI into an agent: the MCP server (media tools only)
 * and Connect (models plus the same media tools). Shown in the homepage hero
 * and at the end of the MCP page so both products read as one choice.
 */
export function McpConnectCards(props: {
  className?: string
  /** Hide the card for the page the visitor is already on. */
  hide?: 'mcp' | 'connect'
}) {
  const { t } = useTranslation()
  const url = mcpServerUrl(currentOrigin())
  const command = `claude mcp add --transport http ${MCP_SERVER_NAME} ${url}`
  const connect = CLIENT_APPS.connect

  return (
    <div
      className={cn(
        'grid gap-4 text-left',
        !props.hide && 'md:grid-cols-2',
        props.className
      )}
    >
      {props.hide !== 'mcp' && (
        <article className='border-border/60 bg-card/90 shadow-raised flex flex-col rounded-2xl border p-5 backdrop-blur sm:p-6'>
          <div className='flex items-center gap-3'>
            <span className='bg-chart-10/10 text-chart-10 flex size-11 items-center justify-center rounded-xl'>
              <ImageIcon className='size-5' aria-hidden='true' />
            </span>
            <div className='min-w-0'>
              <p className='text-muted-foreground text-xs font-medium'>
                {t('Media tools for any agent')}
              </p>
              <h3 className='text-lg font-semibold tracking-tight'>
                BoxAI MCP
              </h3>
            </div>
          </div>
          <p className='text-muted-foreground mt-4 text-sm leading-relaxed text-pretty'>
            {t(
              'Add one URL to Claude Code, Codex, Cursor, or any MCP client. Your agent can then create images, video, speech, music, and sound effects.'
            )}
          </p>
          <ul className='mt-4 flex flex-wrap gap-1.5'>
            {MEDIA_CHIPS.map((chip) => (
              <li
                key={chip.labelKey}
                className='bg-muted text-foreground/80 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium'
              >
                <chip.icon className='size-3.5' aria-hidden='true' />
                {t(chip.labelKey)}
              </li>
            ))}
          </ul>
          <div className='border-border/60 bg-background/70 mt-4 flex items-center gap-2 rounded-xl border py-1.5 pr-1.5 pl-3'>
            <code className='text-foreground/80 min-w-0 flex-1 truncate font-mono text-xs'>
              <span className='text-success-subtle-foreground'>$</span>{' '}
              {command}
            </code>
            <CopyButton value={command} size='sm' className='size-7' />
          </div>
          <div className='mt-auto flex flex-wrap items-center gap-2 pt-5'>
            <Button size='sm' render={<Link to='/mcp-server' />}>
              {t('Install MCP')}
              <ArrowRight aria-hidden='true' />
            </Button>
          </div>
        </article>
      )}

      {props.hide !== 'connect' && (
        <article className='border-border/60 bg-card/90 shadow-raised flex flex-col rounded-2xl border p-5 backdrop-blur sm:p-6'>
          <div className='flex items-center gap-3'>
            <img
              src={connect.logoSrc}
              alt=''
              aria-hidden='true'
              draggable={false}
              className='ring-border/40 size-11 shrink-0 rounded-[22%] object-contain ring-1'
            />
            <div className='min-w-0'>
              <p className='text-muted-foreground text-xs font-medium'>
                {t('Models and media for your coding agents')}
              </p>
              <h3 className='text-lg font-semibold tracking-tight'>
                {t(connect.nameKey)}
              </h3>
            </div>
          </div>
          <p className='text-muted-foreground mt-4 text-sm leading-relaxed text-pretty'>
            {t(
              'A desktop app that signs your agents in to BoxAI: every chat model through one local gateway, with the BoxAI MCP added for you.'
            )}
          </p>
          <ul className='mt-4 space-y-2'>
            {[
              t('Claude Code, Codex, Gemini CLI, OpenCode, and more'),
              t('Switch models per agent in one click'),
              t('Includes every BoxAI MCP media tool'),
            ].map((line) => (
              <li
                key={line}
                className='text-muted-foreground flex items-start gap-2 text-sm'
              >
                <Check
                  className='text-primary mt-0.5 size-4 shrink-0'
                  aria-hidden='true'
                />
                {line}
              </li>
            ))}
          </ul>
          <div className='mt-auto flex flex-wrap items-center gap-2 pt-5'>
            <Button size='sm' render={<Link to='/connect' />}>
              {t('Get BoxAI Connect')}
              <ArrowRight aria-hidden='true' />
            </Button>
          </div>
        </article>
      )}
    </div>
  )
}
