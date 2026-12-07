import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import {
  BarChartIcon,
  Brain,
  CodeSquareIcon,
  Eye,
  GraduationCapIcon,
  MessageSquarePlusIcon,
  NotepadTextIcon,
  Sparkles,
} from '@/components/icons'
import { StaggerContainer, StaggerItem } from '@/components/page-transition'
import { IconBadge } from '@/components/ui/icon-badge'
import type { PricingModel } from '@/features/pricing/types'

type PlaygroundEmptyStateProps = {
  model?: string
  pricingModel?: PricingModel
  onSelectPrompt: (prompt: string) => void
}

const starterPrompts = [
  {
    icon: BarChartIcon,
    titleKey: 'Analyze data',
    subtitleKey: 'Turn raw metrics or logs into clear insights',
    promptKey:
      'Analyze this dataset and highlight key anomalies, trends, and next steps:',
    tone: 'chart-1',
  },
  {
    icon: NotepadTextIcon,
    titleKey: 'Summarize & translate',
    subtitleKey: 'Condense notes or translate naturally',
    promptKey:
      'Summarize the key takeaways in concise bullet points and preserve technical terms:',
    tone: 'chart-2',
  },
  {
    icon: CodeSquareIcon,
    titleKey: 'Debug or refactor code',
    subtitleKey: 'Spot edge cases and clean up structure',
    promptKey:
      'Review this code for correctness, edge cases, and simpler structure:',
    tone: 'chart-3',
  },
  {
    icon: GraduationCapIcon,
    titleKey: 'Architecture & strategy',
    subtitleKey: 'Compare options with concrete trade-offs',
    promptKey:
      'Compare the architectural trade-offs and recommend a practical plan for:',
    tone: 'chart-4',
  },
] as const

function formatContextWindow(tokens?: number): string | null {
  if (!tokens || tokens <= 0) return null
  if (tokens >= 1_000_000) {
    const millions = Math.round((tokens / 1_000_000) * 10) / 10
    return `${millions}M`
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}K`
  }
  return String(tokens)
}

export function PlaygroundEmptyState({
  model,
  pricingModel,
  onSelectPrompt,
}: PlaygroundEmptyStateProps) {
  const { t } = useTranslation()
  const modelLabel = pricingModel?.display_name || model
  const supportsVision = pricingModel?.input_modalities?.includes('image')
  const supportsReasoning = Boolean(
    pricingModel?.supported_reasoning ||
    (pricingModel?.reasoning_efforts &&
      pricingModel.reasoning_efforts.length > 0)
  )
  const contextLabel = formatContextWindow(pricingModel?.context_length)

  return (
    <div className='flex min-h-[min(520px,calc(100svh-18rem))] items-center justify-center px-1 py-8 md:py-12'>
      <StaggerContainer className='grid w-full max-w-2xl gap-5 text-center'>
        <StaggerItem className='relative mx-auto'>
          <div
            className='bg-brand-glow pointer-events-none absolute -inset-6 rounded-full opacity-60 blur-2xl'
            aria-hidden='true'
          />
          <IconBadge tone='primary' size='lg' className='relative size-12'>
            <MessageSquarePlusIcon weight='duotone' aria-hidden='true' />
          </IconBadge>
        </StaggerItem>

        <StaggerItem className='grid gap-2'>
          <h2 className='text-xl font-semibold tracking-tight text-balance'>
            {t('Start a playground chat')}
          </h2>
          {modelLabel && (
            <div className='flex flex-wrap items-center justify-center gap-1.5'>
              <span className='border-border/80 bg-muted/50 text-foreground text-2xs inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono font-medium'>
                <Sparkles className='text-primary size-3' aria-hidden='true' />
                {modelLabel}
              </span>
              {supportsReasoning && (
                <span className='border-border/70 bg-background text-muted-foreground text-2xs inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium'>
                  <Brain className='size-3' aria-hidden='true' />
                  {t('Reasoning')}
                </span>
              )}
              {supportsVision && (
                <span className='border-border/70 bg-background text-muted-foreground text-2xs inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium'>
                  <Eye className='size-3' aria-hidden='true' />
                  {t('Vision')}
                </span>
              )}
              {contextLabel && (
                <span className='border-border/70 bg-background text-muted-foreground text-2xs inline-flex items-center rounded-full border px-2 py-0.5 font-medium tabular-nums'>
                  {t('{{count}} context', { count: contextLabel })}
                </span>
              )}
            </div>
          )}
          <p className='text-muted-foreground mx-auto max-w-lg text-sm leading-6 text-balance'>
            {t(
              'Test a model with a starter prompt, or write your own request below.'
            )}
          </p>
          <p className='mt-0.5'>
            <Link
              to='/docs/$'
              params={{ _splat: 'start/first-request' }}
              className='text-primary text-ui font-medium underline-offset-4 hover:underline'
            >
              {t('First request guide')}
            </Link>
          </p>
        </StaggerItem>

        <StaggerItem className='grid gap-2.5 text-left sm:grid-cols-2'>
          {starterPrompts.map(
            ({ icon: Icon, titleKey, subtitleKey, promptKey, tone }) => {
              const title = t(titleKey)
              const subtitle = t(subtitleKey)
              const prompt = t(promptKey)

              return (
                <button
                  type='button'
                  className='bg-card ring-border/70 hover:ring-border focus-visible:ring-ring transition-ui flex min-h-14 min-w-0 items-start gap-3 rounded-xl px-3.5 py-3 text-left shadow-xs ring-1 outline-none hover:shadow-sm focus-visible:ring-2'
                  key={titleKey}
                  onClick={() => onSelectPrompt(prompt)}
                >
                  <IconBadge tone={tone} size='sm' className='mt-0.5 shrink-0'>
                    <Icon aria-hidden='true' />
                  </IconBadge>
                  <span className='min-w-0 space-y-0.5'>
                    <span className='text-foreground block truncate text-sm font-medium'>
                      {title}
                    </span>
                    <span className='text-muted-foreground line-clamp-1 block text-xs'>
                      {subtitle}
                    </span>
                  </span>
                </button>
              )
            }
          )}
        </StaggerItem>
      </StaggerContainer>
    </div>
  )
}
