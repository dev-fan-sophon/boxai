import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CopyButton } from '@/components/copy-button'
import { ArrowRight, ExternalLink, ShieldCheck } from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LobeIcon } from '@/lib/lobe-icon'
import { cn } from '@/lib/utils'

import { adminMcpRecipes, adminMcpServerUrl } from './install'

/**
 * How to add Admin MCP to an agent. The console home shows it compact with a
 * link to the full Admin MCP page.
 */
export function AdminMcpInstallCard(props: { compact?: boolean }) {
  const { t } = useTranslation()
  const origin =
    typeof window === 'undefined'
      ? 'https://you-box.com'
      : window.location.origin
  const url = adminMcpServerUrl(origin)
  const recipes = useMemo(() => adminMcpRecipes(url), [url])
  const [activeId, setActiveId] = useState(recipes[0].id)
  const active = recipes.find((recipe) => recipe.id === activeId) ?? recipes[0]

  return (
    <section className='bg-card ring-border flex flex-col gap-4 rounded-2xl p-4 ring-1 sm:p-5'>
      <div className='flex flex-wrap items-start justify-between gap-3'>
        <div className='flex min-w-0 items-start gap-3'>
          <span className='bg-primary/10 text-primary inline-flex size-9 shrink-0 items-center justify-center rounded-xl'>
            <ShieldCheck className='size-5' aria-hidden='true' />
          </span>
          <div className='min-w-0'>
            <h2 className='flex flex-wrap items-center gap-2 text-sm font-semibold sm:text-base'>
              BoxAI Admin MCP
              <Badge variant='outline' className='font-normal'>
                {t('Admins only')}
              </Badge>
            </h2>
            <p className='text-muted-foreground mt-0.5 text-xs sm:text-sm'>
              {t(
                'Let your AI agent run this admin console with your permissions. Sign in once in the browser; no key to copy.'
              )}
            </p>
          </div>
        </div>
        {props.compact && (
          <Button variant='outline' size='sm' render={<Link to='/admin/mcp' />}>
            {t('Manage')}
            <ArrowRight data-icon='inline-end' />
          </Button>
        )}
      </div>

      <div
        role='tablist'
        aria-label={t('MCP clients')}
        className='flex flex-wrap gap-1.5'
      >
        {recipes.map((recipe) => (
          <button
            key={recipe.id}
            type='button'
            role='tab'
            aria-selected={recipe.id === active.id}
            onClick={() => setActiveId(recipe.id)}
            className={cn(
              'duration-control inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
              recipe.id === active.id
                ? 'bg-foreground text-background'
                : 'bg-muted/50 text-muted-foreground hover:text-foreground'
            )}
          >
            {recipe.icon && <LobeIcon name={recipe.icon} size={14} />}
            {recipe.id === 'other' ? t('Other clients') : recipe.name}
          </button>
        ))}
      </div>

      <div className='flex flex-col gap-2' role='tabpanel'>
        <div className='border-border/60 bg-background/80 flex items-start gap-2 rounded-xl border py-2 pr-1.5 pl-3'>
          <pre className='text-foreground/85 min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed whitespace-pre'>
            <code>{active.copy}</code>
          </pre>
          <CopyButton value={active.copy} size='sm' className='size-7' />
        </div>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <p className='text-muted-foreground text-xs'>{t(active.hintKey)}</p>
          {active.link && (
            <Button
              variant='outline'
              size='sm'
              render={<a href={active.link.href} />}
            >
              <ExternalLink data-icon='inline-start' />
              {t(active.link.labelKey)}
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
