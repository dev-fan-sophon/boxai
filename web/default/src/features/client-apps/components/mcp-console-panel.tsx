import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ExternalLink, ShieldCheck } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { TitledCard } from '@/components/ui/titled-card'
import {
  MCP_TOOLS,
  mcpClientGuides,
  mcpServerUrl,
} from '@/features/mcp/install'
import { LobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

function CopyBlock(props: { value: string; multiline?: boolean }) {
  return (
    <div className='border-border/60 bg-background/80 relative flex items-start gap-2 rounded-xl border py-2 pr-1.5 pl-3'>
      <pre
        className={cn(
          'text-foreground/85 min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed',
          !props.multiline && 'whitespace-pre'
        )}
      >
        <code>{props.value}</code>
      </pre>
      <CopyButton value={props.value} size='sm' className='size-7 shrink-0' />
    </div>
  )
}

export function McpConsolePanel() {
  const { t } = useTranslation()
  const origin =
    typeof window === 'undefined'
      ? 'https://you-box.com'
      : window.location.origin
  const url = mcpServerUrl(origin)
  const guides = useMemo(() => mcpClientGuides(url), [url])
  const [activeId, setActiveId] = useState(guides[0].id)
  const active = guides.find((guide) => guide.id === activeId) ?? guides[0]

  return (
    <div className='flex flex-col gap-3 sm:gap-4'>
      <section className='bg-card ring-border flex flex-col gap-4 rounded-xl px-4 py-4 ring-1 sm:px-5 sm:py-5'>
        <div className='flex flex-wrap items-start justify-between gap-3'>
          <div className='min-w-0 flex-1'>
            <h2 className='text-base font-semibold tracking-tight'>
              BoxAI MCP
            </h2>
            <p className='text-muted-foreground mt-0.5 text-sm text-pretty'>
              {t(
                'Add one URL to Claude Code, Codex, Cursor, or any MCP client. Your agent can then create images, video, speech, music, and sound effects.'
              )}
            </p>
          </div>
          <Button
            variant='outline'
            size='sm'
            render={<Link to='/mcp-server' />}
          >
            {t('Learn more')}
            <ExternalLink data-icon='inline-end' aria-hidden='true' />
          </Button>
        </div>

        <div className='space-y-1.5'>
          <p className='text-muted-foreground text-xs font-medium'>
            {t('Server URL')}
          </p>
          <CopyBlock value={url} />
        </div>
      </section>

      <TitledCard
        title={t('Pick your agent')}
        description={t(
          'No API key to copy: the first time your agent connects, it opens BoxAI in the browser. Approve and it is ready.'
        )}
        icon={<ShieldCheck className='text-success size-4' />}
        disableHoverEffect
      >
        <div className='space-y-5'>
          <div
            role='tablist'
            aria-label={t('Pick your agent')}
            className='flex flex-wrap gap-1.5'
          >
            {guides.map((guide) => (
              <button
                key={guide.id}
                type='button'
                role='tab'
                aria-selected={guide.id === active.id}
                onClick={() => setActiveId(guide.id)}
                className={cn(
                  'transition-ui duration-control inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium',
                  guide.id === active.id
                    ? 'border-primary/40 bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:text-foreground border-transparent'
                )}
              >
                {guide.icon && <LobeIcon name={guide.icon} size={16} />}
                {guide.name || t('Other clients')}
              </button>
            ))}
          </div>

          <ol role='tabpanel' className='space-y-5'>
            {active.steps.map((step, index) => (
              <li key={step.titleKey} className='flex gap-3.5'>
                <span className='bg-primary/10 text-primary flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold'>
                  {index + 1}
                </span>
                <div className='min-w-0 flex-1 space-y-2.5'>
                  <div>
                    <p className='text-sm font-medium'>{t(step.titleKey)}</p>
                    <p className='text-muted-foreground mt-0.5 text-sm leading-relaxed'>
                      {t(step.bodyKey)}
                    </p>
                  </div>
                  {step.link && (
                    <Button size='sm' render={<a href={step.link.href} />}>
                      {t(step.link.labelKey)}
                      <ExternalLink aria-hidden='true' />
                    </Button>
                  )}
                  {step.copy && (
                    <CopyBlock
                      value={step.copy.value}
                      multiline={step.copy.kind === 'code'}
                    />
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      </TitledCard>

      <TitledCard title={t('Included tools')} disableHoverEffect>
        <div className='grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3'>
          {MCP_TOOLS.map((tool) => (
            <div
              key={tool.name}
              className='border-border/60 bg-muted/20 rounded-xl border p-3'
            >
              <div className='text-sm font-medium'>{t(tool.titleKey)}</div>
              <p className='text-muted-foreground mt-0.5 text-xs'>
                {t(tool.descKey)}
              </p>
            </div>
          ))}
        </div>
      </TitledCard>
    </div>
  )
}
