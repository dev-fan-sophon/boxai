import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ArrowRight, ExternalLink, ShieldCheck } from '@/components/icons'
import { PublicLayout } from '@/components/layout'
import { Footer } from '@/components/layout/components/footer'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import {
  BrandGlow,
  MarketingSection,
  SectionIntro,
} from '@/features/home/components/marketing'
import { useSeo } from '@/hooks/use-page-seo'
import { LobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import {
  MCP_FAQ,
  MCP_PROMPTS,
  MCP_TOOLS,
  mcpClientGuides,
  mcpServerUrl,
} from './install'
import { McpConnectCards } from './product-cards'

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
      <CopyButton value={props.value} size='sm' className='size-7' />
    </div>
  )
}

export function McpView() {
  const { t } = useTranslation()
  const origin =
    typeof window === 'undefined'
      ? 'https://you-box.com'
      : window.location.origin
  const url = mcpServerUrl(origin)
  const guides = useMemo(() => mcpClientGuides(url), [url])
  const [activeId, setActiveId] = useState(guides[0].id)
  const active = guides.find((guide) => guide.id === activeId) ?? guides[0]

  useSeo(
    useMemo(
      () => ({
        title: 'BoxAI MCP',
        description: t(
          'Add one URL to Claude Code, Codex, Cursor, or any MCP client. Your agent can then create images, video, speech, music, and sound effects.'
        ),
        path: '/mcp-server',
      }),
      [t]
    )
  )

  return (
    <PublicLayout showMainContainer={false}>
      <main className='relative z-10 min-h-svh'>
        <section className='relative isolate overflow-hidden px-4 pt-28 pb-12 sm:px-6 sm:pt-36 sm:pb-16'>
          <BrandGlow />
          <div className='mx-auto flex max-w-3xl flex-col items-center text-center'>
            <p className='landing-animate-fade-up text-primary mb-4 text-sm font-medium opacity-0'>
              {t('Media tools for any agent')}
            </p>
            <h1
              className='landing-animate-fade-up text-4xl leading-[1.05] font-semibold tracking-tight text-balance opacity-0 sm:text-5xl lg:text-6xl'
              style={{ animationDelay: '60ms' }}
            >
              {t('Give your agent images, video, and sound')}
            </h1>
            <p
              className='landing-animate-fade-up text-muted-foreground mt-5 max-w-2xl text-base leading-relaxed text-pretty opacity-0 sm:text-lg'
              style={{ animationDelay: '120ms' }}
            >
              {t(
                'Add one URL to Claude Code, Codex, Cursor, or any MCP client. Your agent can then create images, video, speech, music, and sound effects.'
              )}
            </p>
            <div
              className='landing-animate-fade-up mt-8 w-full max-w-xl opacity-0'
              style={{ animationDelay: '180ms' }}
            >
              <p className='text-muted-foreground mb-2 text-xs font-medium'>
                {t('Server URL')}
              </p>
              <CopyBlock value={url} />
            </div>
          </div>
        </section>

        <MarketingSection labelledBy='mcp-install' tone='muted'>
          <SectionIntro
            id='mcp-install'
            eyebrow={t('Install')}
            title={t('Pick your agent')}
            description={t(
              'Each client takes about a minute. Usage is billed to the BoxAI account you approve with.'
            )}
          />
          <div className='border-border/60 bg-card rounded-2xl border p-4 shadow-xs sm:p-6'>
            <p className='text-muted-foreground flex items-start gap-2 text-sm'>
              <ShieldCheck
                className='text-success mt-0.5 size-4 shrink-0'
                aria-hidden='true'
              />
              {t(
                'No API key to copy: the first time your agent connects, it opens BoxAI in the browser. Approve and it is ready.'
              )}
            </p>
            <div
              role='tablist'
              aria-label={t('Pick your agent')}
              className='mt-5 flex flex-wrap gap-1.5'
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

            <ol role='tabpanel' className='mt-6 space-y-6'>
              {active.steps.map((step, index) => (
                <li key={step.titleKey} className='flex gap-4'>
                  <span className='bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold'>
                    {index + 1}
                  </span>
                  <div className='min-w-0 flex-1 space-y-3'>
                    <div>
                      <p className='text-sm font-semibold'>
                        {t(step.titleKey)}
                      </p>
                      <p className='text-muted-foreground mt-1 text-sm leading-relaxed'>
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
        </MarketingSection>

        <MarketingSection labelledBy='mcp-tools'>
          <SectionIntro
            id='mcp-tools'
            eyebrow={t('Tools')}
            title={t('Then just ask')}
            description={t(
              'Your agent picks the tool. Results come back as links to files saved in your Studio library.'
            )}
          />
          <div className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
            {MCP_TOOLS.map((tool) => (
              <div
                key={tool.name}
                className='border-border/60 bg-card rounded-xl border p-4 shadow-xs'
              >
                <p className='text-sm font-semibold'>{t(tool.titleKey)}</p>
                <p className='text-muted-foreground mt-1 text-sm leading-relaxed'>
                  {t(tool.descKey)}
                </p>
                <code className='text-muted-foreground/80 mt-3 block font-mono text-xs'>
                  {tool.name}
                </code>
              </div>
            ))}
          </div>
          <div className='mt-8 grid gap-3 md:grid-cols-2'>
            {MCP_PROMPTS.map((prompt) => (
              <div
                key={prompt.promptKey}
                className='border-border/60 bg-surface-sunken/60 rounded-xl border p-4'
              >
                <p className='text-foreground/90 text-sm leading-relaxed'>
                  “{t(prompt.promptKey)}”
                </p>
                <p className='mt-3 flex flex-wrap gap-1.5'>
                  {prompt.tools.map((tool) => (
                    <span
                      key={tool}
                      className='bg-muted text-muted-foreground rounded-md px-2 py-0.5 font-mono text-xs'
                    >
                      {tool}
                    </span>
                  ))}
                </p>
              </div>
            ))}
          </div>
        </MarketingSection>

        <MarketingSection labelledBy='mcp-faq' tone='muted'>
          <SectionIntro
            id='mcp-faq'
            eyebrow={t('FAQ')}
            title={t('Questions')}
          />
          <Accordion className='border-border/60 bg-card rounded-2xl border px-5'>
            {MCP_FAQ.map((item) => (
              <AccordionItem key={item.qKey} value={item.qKey}>
                <AccordionTrigger>{t(item.qKey)}</AccordionTrigger>
                <AccordionContent>
                  <p className='text-muted-foreground text-sm leading-relaxed'>
                    {t(item.aKey)}
                  </p>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </MarketingSection>

        <MarketingSection labelledBy='mcp-connect'>
          <SectionIntro
            id='mcp-connect'
            eyebrow={t('Want models too?')}
            title={t('BoxAI Connect includes this MCP')}
          />
          <div className='mx-auto max-w-xl'>
            <McpConnectCards hide='mcp' />
          </div>
          <div className='mt-6 flex justify-center'>
            <Link
              to='/docs/$'
              params={{ _splat: 'clients/mcp' }}
              className='group text-foreground hover:text-primary inline-flex items-center gap-1.5 text-sm font-medium'
            >
              {t('Documentation')}
              <ArrowRight className='size-3.5' aria-hidden='true' />
            </Link>
          </div>
        </MarketingSection>

        <Footer
          copyright={t(
            'All rights reserved. BoxAI official site: you-box.com. International API service — please comply with applicable local regulations.'
          )}
        />
      </main>
    </PublicLayout>
  )
}
