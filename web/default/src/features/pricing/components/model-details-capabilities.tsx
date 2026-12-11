import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { getCurrentIntlLocale } from '@/i18n/languages'

import { getModelFeatures } from '../lib/capabilities'
import { formatTokenCount } from '../lib/model-helpers'
import type { ModelCapability, PricingModel } from '../types'
import { ModelFeatureChips } from './model-feature-chips'

const CAPABILITY_LABEL_KEYS: Record<ModelCapability, string> = {
  function_calling: 'Function calling',
  streaming: 'Streaming',
  vision: 'Vision',
  json_mode: 'JSON mode',
  structured_output: 'Structured output',
  reasoning: 'Reasoning',
  tools: 'Tools',
  system_prompt: 'System prompt',
  web_search: 'Web search',
  code_interpreter: 'Code interpreter',
  caching: 'Prompt caching',
  embeddings: 'Embeddings',
  image_generation: 'Image generation',
  image_editing: 'Image editing',
  video_generation: 'Video generation',
  image_to_video: 'Image to video',
  native_audio: 'Native audio',
  speech_synthesis: 'Speech synthesis',
  transcription: 'Transcription',
  speech_to_speech: 'Speech to speech',
  sound_generation: 'Sound generation',
  music_generation: 'Music generation',
  audio_isolation: 'Audio isolation',
  forced_alignment: 'Forced alignment',
  timestamps: 'Timestamps',
}

/** Capabilities already summarised by the feature chips. */
const FEATURE_CAPABILITIES = new Set<string>([
  'vision',
  'tools',
  'function_calling',
  'reasoning',
  'image_generation',
  'image_editing',
  'video_generation',
  'image_to_video',
  'speech_synthesis',
  'sound_generation',
  'music_generation',
])

const MODALITY_LABEL_KEYS: Record<string, string> = {
  text: 'Text',
  image: 'Image',
  audio: 'Audio',
  video: 'Video',
  file: 'File',
  pdf: 'File',
  embedding: 'Embedding',
}

function formatYearMonth(value?: string): string {
  if (!value) return ''
  const [year, month] = value.split('-').map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(month)) return value
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString(
    getCurrentIntlLocale(),
    { year: 'numeric', month: 'short' }
  )
}

function Stat(props: { label: string; children: ReactNode }) {
  return (
    <div className='bg-card flex min-w-0 flex-col gap-0.5 rounded-lg border px-3 py-2.5'>
      <dt className='text-muted-foreground text-2xs truncate font-medium'>
        {props.label}
      </dt>
      <dd className='text-foreground min-w-0 text-sm font-semibold tabular-nums'>
        {props.children}
      </dd>
    </div>
  )
}

/** Modalities, capability chips and catalog facts for one model. */
export function ModelDetailsCapabilities(props: { model: PricingModel }) {
  const { t } = useTranslation()
  const model = props.model
  const modalityLabels = (items?: readonly string[]) =>
    [...new Set((items ?? []).map((item) => MODALITY_LABEL_KEYS[item] ?? item))]
      .map((key) => t(key))
      .join(', ')
  const input = modalityLabels(model.input_modalities)
  const output = modalityLabels(model.output_modalities)
  // Catalog entries without a label (such as open_weights) are not shown.
  const otherCapabilities = (model.capabilities ?? []).filter(
    (capability) =>
      !FEATURE_CAPABILITIES.has(capability) &&
      capability in CAPABILITY_LABEL_KEYS
  )
  const context = formatTokenCount(model.context_length)
  const maxOutput = formatTokenCount(model.max_output_tokens)
  const knowledgeCutoff = formatYearMonth(model.knowledge_cutoff)
  const releaseDate = formatYearMonth(model.release_date)
  const efforts = model.reasoning_efforts ?? []
  const hasStats = Boolean(
    input ||
    output ||
    context ||
    maxOutput ||
    knowledgeCutoff ||
    releaseDate ||
    efforts.length > 0
  )

  return (
    <div className='space-y-3'>
      <ModelFeatureChips features={getModelFeatures(model)} />
      {otherCapabilities.length > 0 && (
        <ul className='flex flex-wrap gap-1.5'>
          {otherCapabilities.map((capability) => (
            <li
              key={capability}
              className='bg-muted/60 text-muted-foreground rounded-md px-2 py-0.5 text-xs'
            >
              {t(CAPABILITY_LABEL_KEYS[capability])}
            </li>
          ))}
        </ul>
      )}
      {hasStats && (
        <dl className='grid grid-cols-2 gap-2 sm:grid-cols-3'>
          {(input || output) && (
            <Stat label={t('Modalities')}>
              {input || '—'} → {output || '—'}
            </Stat>
          )}
          {context && <Stat label={t('Context length')}>{context}</Stat>}
          {maxOutput && <Stat label={t('Max output')}>{maxOutput}</Stat>}
          {knowledgeCutoff && (
            <Stat label={t('Knowledge cutoff')}>{knowledgeCutoff}</Stat>
          )}
          {releaseDate && <Stat label={t('Released')}>{releaseDate}</Stat>}
          {efforts.length > 0 && (
            <Stat label={t('Reasoning effort')}>{efforts.join(', ')}</Stat>
          )}
        </dl>
      )}
    </div>
  )
}
