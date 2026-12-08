import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/ui/segmented-control'
import type { AudioModelCapabilities } from '@/features/playground/lib/studio/audio-capabilities'
import {
  MINIMAX_DEFAULT_VOICES,
  MINIMAX_EMOTIONS,
  MINIMAX_LANGUAGES,
} from '@/features/playground/lib/studio/audio-settings'
import type { StudioSettings } from '@/features/playground/types'
import { cn } from '@/lib/utils'

import { SliderRow } from './audio-controls'
import { StyledSelect } from './visual-controls'

/** MiniMax Speech controls driven by server-reported audio capabilities. */
export function MiniMaxSpeechSettings(props: {
  capabilities: AudioModelCapabilities
  settings: StudioSettings
  onChange: (patch: Partial<StudioSettings>) => void
}) {
  const { t } = useTranslation()
  const voices = props.capabilities.voices.length
    ? props.capabilities.voices
    : MINIMAX_DEFAULT_VOICES
  const currentVoiceId = props.settings.minimaxVoiceId
  const isPresetVoice = voices.some((voice) => voice.id === currentVoiceId)
  const emotions = props.capabilities.emotions.length
    ? props.capabilities.emotions
    : MINIMAX_EMOTIONS
  const languages = props.capabilities.languages.length
    ? props.capabilities.languages
    : MINIMAX_LANGUAGES
  const formats = props.capabilities.formats.length
    ? props.capabilities.formats
    : ['mp3', 'wav', 'flac']
  const minSpeed = props.capabilities.speedRange?.min ?? 0.5
  const maxSpeed = props.capabilities.speedRange?.max ?? 2.0
  const speedStep = props.capabilities.speedRange?.step ?? 0.05

  return (
    <div className='space-y-4'>
      <div className='space-y-1.5'>
        <Label htmlFor='minimax-voice' className='text-xs'>
          {t('Voice')}
        </Label>
        <StyledSelect
          id='minimax-voice'
          ariaLabel={t('Voice')}
          value={isPresetVoice ? currentVoiceId : '__custom__'}
          onChange={(next) => {
            if (next !== '__custom__') {
              props.onChange({ minimaxVoiceId: next })
            }
          }}
          options={[
            ...voices.map((voice) => ({
              value: voice.id,
              label: voice.language
                ? `${voice.name} (${voice.language})`
                : voice.name,
            })),
            { value: '__custom__', label: t('Custom voice ID') },
          ]}
        />
        <Input
          aria-label={t('Voice ID')}
          value={currentVoiceId}
          onChange={(event) =>
            props.onChange({ minimaxVoiceId: event.target.value })
          }
          placeholder={t('Enter preset or cloned voice ID')}
          className='h-8 text-xs'
        />
      </div>

      {props.capabilities.supportsEmotion && (
        <div className='space-y-1.5'>
          <span className='text-foreground block text-xs font-medium'>
            {t('Emotion')}
          </span>
          <div
            role='radiogroup'
            aria-label={t('Emotion')}
            className='flex flex-wrap gap-1'
          >
            {emotions.map((emotion) => {
              const active = props.settings.minimaxEmotion === emotion
              return (
                <button
                  key={emotion}
                  type='button'
                  role='radio'
                  aria-checked={active}
                  onClick={() => props.onChange({ minimaxEmotion: emotion })}
                  className={cn(
                    'text-2xs focus-visible:ring-ring transition-ui duration-control rounded-full border px-2.5 py-1 font-medium capitalize outline-none focus-visible:ring-2',
                    active
                      ? 'border-primary/60 bg-primary/12 text-foreground'
                      : 'border-border/70 text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                  )}
                >
                  {emotion}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <SliderRow
        id='minimax-speed'
        label={t('Speed')}
        value={props.settings.speed}
        min={minSpeed}
        max={maxSpeed}
        step={speedStep}
        valueLabel={`${props.settings.speed.toFixed(2)}×`}
        onChange={(speed) => props.onChange({ speed })}
      />

      {props.capabilities.supportsPitch && (
        <SliderRow
          id='minimax-pitch'
          label={t('Pitch')}
          value={props.settings.minimaxPitch}
          min={-12}
          max={12}
          step={1}
          valueLabel={`${props.settings.minimaxPitch > 0 ? '+' : ''}${props.settings.minimaxPitch}`}
          onChange={(minimaxPitch) => props.onChange({ minimaxPitch })}
        />
      )}

      {props.capabilities.supportsVolume && (
        <SliderRow
          id='minimax-volume'
          label={t('Volume')}
          value={props.settings.minimaxVolume}
          min={0.1}
          max={10}
          step={0.1}
          valueLabel={props.settings.minimaxVolume.toFixed(1)}
          onChange={(minimaxVolume) => props.onChange({ minimaxVolume })}
        />
      )}

      {props.capabilities.supportsLanguageBoost && (
        <div className='space-y-1.5'>
          <Label htmlFor='minimax-language-boost' className='text-xs'>
            {t('Language boost')}
          </Label>
          <StyledSelect
            id='minimax-language-boost'
            ariaLabel={t('Language boost')}
            value={props.settings.minimaxLanguageBoost}
            onChange={(value) =>
              props.onChange({ minimaxLanguageBoost: value })
            }
            options={languages.map((language) => ({
              value: language,
              label: language === 'auto' ? t('Auto') : language,
            }))}
          />
        </div>
      )}

      <div className='space-y-1.5'>
        <Label htmlFor='minimax-format' className='text-xs'>
          {t('Output format')}
        </Label>
        <SegmentedControl
          fullWidth
          size='sm'
          aria-label={t('Output format')}
          value={props.settings.audioFormat}
          options={formats.map((format) => ({
            value: format,
            label: format.toUpperCase(),
          }))}
          onValueChange={(value) => props.onChange({ audioFormat: value })}
        />
      </div>
    </div>
  )
}
