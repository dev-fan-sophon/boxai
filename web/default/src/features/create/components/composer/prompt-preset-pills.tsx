import { useTranslation } from 'react-i18next'

import { cn } from '@/lib/utils'

import type { CreateTool } from '../../constants'
import {
  hasPresetApplied,
  isPromptPresetModality,
  PROMPT_PRESETS_BY_MODALITY,
  togglePresetInPrompt,
} from '../../lib/prompt-presets'

export function PromptPresetPills({
  modality,
  value,
  onChange,
  className,
}: {
  modality: CreateTool
  value: string
  onChange: (next: string) => void
  className?: string
}) {
  const { t } = useTranslation()

  if (!isPromptPresetModality(modality)) return null

  const presets = PROMPT_PRESETS_BY_MODALITY[modality]

  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      role='group'
      aria-label={t('Style presets')}
    >
      {presets.map((preset) => {
        const active = hasPresetApplied(value, preset.snippet)
        return (
          <button
            key={preset.id}
            type='button'
            aria-pressed={active}
            title={preset.snippet}
            onClick={() =>
              onChange(togglePresetInPrompt(value, preset.snippet))
            }
            className={cn(
              'text-2xs transition-ui inline-flex items-center rounded-full border px-2 py-0.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border/70 text-muted-foreground hover:border-border hover:text-foreground'
            )}
          >
            {t(preset.labelKey)}
          </button>
        )
      })}
    </div>
  )
}
