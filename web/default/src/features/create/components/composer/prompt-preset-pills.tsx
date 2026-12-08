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
  singleLine,
  className,
}: {
  modality: CreateTool
  value: string
  onChange: (next: string) => void
  singleLine?: boolean
  className?: string
}) {
  const { t } = useTranslation()

  if (!isPromptPresetModality(modality)) return null

  const presets = PROMPT_PRESETS_BY_MODALITY[modality]

  return (
    <div
      className={cn(
        'flex items-center gap-1.5',
        singleLine
          ? '[scrollbar-width:none] flex-nowrap overflow-x-auto [&::-webkit-scrollbar]:hidden'
          : 'flex-wrap',
        className
      )}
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
              'text-2xs transition-ui focus-visible:ring-ring inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 font-medium whitespace-nowrap outline-none focus-visible:ring-2',
              active
                ? 'border-primary/50 bg-primary/12 text-primary'
                : 'border-border/60 bg-background/50 text-muted-foreground hover:border-border hover:text-foreground'
            )}
          >
            {t(preset.labelKey)}
          </button>
        )
      })}
    </div>
  )
}
