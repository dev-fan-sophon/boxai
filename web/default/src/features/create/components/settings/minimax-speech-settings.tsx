import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import type { AudioModelCapabilities } from '@/features/playground/lib/studio/audio-capabilities'
import {
  MINIMAX_DEFAULT_VOICES,
  MINIMAX_EMOTIONS,
  MINIMAX_LANGUAGES,
} from '@/features/playground/lib/studio/audio-settings'
import type { StudioSettings } from '@/features/playground/types'

import { SliderRow } from './audio-controls'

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
        <NativeSelect
          id='minimax-voice'
          size='sm'
          className='w-full'
          value={isPresetVoice ? currentVoiceId : '__custom__'}
          onChange={(event) => {
            const next = event.target.value
            if (next !== '__custom__') {
              props.onChange({ minimaxVoiceId: next })
            }
          }}
        >
          {voices.map((voice) => (
            <NativeSelectOption key={voice.id} value={voice.id}>
              {voice.language
                ? `${voice.name} (${voice.language})`
                : voice.name}
            </NativeSelectOption>
          ))}
          <NativeSelectOption value='__custom__'>
            {t('Custom voice ID')}
          </NativeSelectOption>
        </NativeSelect>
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
          <Label htmlFor='minimax-emotion' className='text-xs'>
            {t('Emotion')}
          </Label>
          <NativeSelect
            id='minimax-emotion'
            size='sm'
            className='w-full'
            value={props.settings.minimaxEmotion}
            onChange={(event) =>
              props.onChange({ minimaxEmotion: event.target.value })
            }
          >
            {emotions.map((emotion) => (
              <NativeSelectOption key={emotion} value={emotion}>
                {emotion}
              </NativeSelectOption>
            ))}
          </NativeSelect>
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
          <NativeSelect
            id='minimax-language-boost'
            size='sm'
            className='w-full'
            value={props.settings.minimaxLanguageBoost}
            onChange={(event) =>
              props.onChange({ minimaxLanguageBoost: event.target.value })
            }
          >
            {languages.map((language) => (
              <NativeSelectOption key={language} value={language}>
                {language === 'auto' ? t('Auto') : language}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}

      <div className='space-y-1.5'>
        <Label htmlFor='minimax-format' className='text-xs'>
          {t('Output format')}
        </Label>
        <NativeSelect
          id='minimax-format'
          size='sm'
          className='w-full'
          value={props.settings.audioFormat}
          onChange={(event) =>
            props.onChange({ audioFormat: event.target.value })
          }
        >
          {formats.map((format) => (
            <NativeSelectOption key={format} value={format}>
              {format.toUpperCase()}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    </div>
  )
}
