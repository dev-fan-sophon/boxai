import { useTranslation } from 'react-i18next'

import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import type { AudioModelCapabilities } from '@/features/playground/lib/studio/audio-capabilities'
import {
  AUDIO_FORMATS,
  SPEEDS,
  VOICES,
} from '@/features/playground/lib/studio/generation-options'
import { usePlaygroundStore } from '@/stores/playground-store'

import { useAudioCapabilities } from '../../hooks/use-audio-capabilities'
import { useAudioTool } from '../../hooks/use-audio-tool'
import { useStudioSettingUpdater } from '../../hooks/use-studio-setting-updater'
import { LanguageSelect } from './audio-controls'
import { AudioSpeechSettings } from './audio-speech-settings'
import {
  MusicSettings,
  SoundEffectSettings,
  TranscribeSettings,
  VoiceChangerSettings,
} from './audio-tool-settings'
import { MiniMaxSpeechSettings } from './minimax-speech-settings'
import { SettingRow } from './setting-row'

/** Parameters of the active audio sub-tool. */
export function AudioSettings() {
  const { t } = useTranslation()
  const audio = useAudioTool()
  const group = usePlaygroundStore((state) => state.config.group)
  const settings = usePlaygroundStore((state) => state.studioSettings)
  const setStudioSettings = usePlaygroundStore(
    (state) => state.setStudioSettings
  )
  const capabilityQuery = useAudioCapabilities(group, audio.model, true)
  const capabilities = capabilityQuery.data

  if (audio.tool === 'transcribe') {
    return audio.native ? <TranscribeSettings /> : <OpenAITranscribeSettings />
  }
  switch (audio.tool) {
    case 'sfx':
      return <SoundEffectSettings />
    case 'music':
      return <MusicSettings />
    case 'voice-changer':
      return <VoiceChangerSettings />
    case 'isolate':
      return (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Removes music, noise and room sound, keeping only the voice. No settings needed.'
          )}
        </p>
      )
    case 'align':
      return (
        <p className='text-muted-foreground text-xs'>
          {t(
            'Times every word of your script against the audio, for subtitles and lip-sync.'
          )}
        </p>
      )
    default: {
      if (capabilities?.family === 'minimax') {
        return (
          <MiniMaxSpeechSettings
            capabilities={capabilities}
            settings={settings}
            onChange={(patch) =>
              setStudioSettings((prev) => ({ ...prev, ...patch }))
            }
          />
        )
      }
      if (audio.native) {
        return (
          <AudioSpeechSettings
            model={audio.model}
            capabilities={capabilities}
          />
        )
      }
      return <OpenAISpeechSettings capabilities={capabilities} />
    }
  }
}

/** OpenAI-compatible speech models (voice name, instructions, speed, container). */
function OpenAISpeechSettings(props: {
  capabilities?: AudioModelCapabilities | null
}) {
  const { t } = useTranslation()
  const settings = usePlaygroundStore((state) => state.studioSettings)
  const update = useStudioSettingUpdater()
  const voices = props.capabilities?.voices.length
    ? props.capabilities.voices
    : VOICES.map((voice) => ({ id: voice, name: voice, style: undefined }))
  const formats = props.capabilities?.formats.length
    ? props.capabilities.formats
    : [...AUDIO_FORMATS]

  return (
    <div className='space-y-3'>
      <SettingRow label={t('Voice')} htmlFor='gen-audio-voice'>
        <NativeSelect
          id='gen-audio-voice'
          size='sm'
          className='w-full'
          value={settings.voice}
          onChange={(event) => update('voice', event.target.value)}
        >
          {voices.map((voice) => (
            <NativeSelectOption key={voice.id} value={voice.id}>
              {voice.style ? `${voice.name} (${voice.style})` : voice.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingRow>
      {props.capabilities?.supportsInstructions && (
        <SettingRow
          label={t('Voice instructions')}
          htmlFor='gen-audio-instructions'
        >
          <Textarea
            id='gen-audio-instructions'
            rows={3}
            className='text-xs'
            value={settings.speechInstructions}
            onChange={(event) =>
              update('speechInstructions', event.target.value)
            }
            placeholder={t(
              'Describe tone, accent, pacing or emotion (e.g. warm, cheerful, steady pace)…'
            )}
          />
        </SettingRow>
      )}
      <SettingRow label={t('Speed')} htmlFor='gen-audio-speed'>
        <NativeSelect
          id='gen-audio-speed'
          size='sm'
          className='w-full'
          value={String(settings.speed)}
          onChange={(event) => update('speed', Number(event.target.value))}
        >
          {SPEEDS.map((speed) => (
            <NativeSelectOption key={speed} value={String(speed)}>
              {speed}×
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingRow>
      <SettingRow label={t('Format')} htmlFor='gen-audio-format'>
        <NativeSelect
          id='gen-audio-format'
          size='sm'
          className='w-full'
          value={settings.audioFormat}
          onChange={(event) => update('audioFormat', event.target.value)}
        >
          {formats.map((format) => (
            <NativeSelectOption key={format} value={format}>
              {format}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </SettingRow>
    </div>
  )
}

/** OpenAI Whisper / GPT-4o Transcribe language preference. */
function OpenAITranscribeSettings() {
  const { t } = useTranslation()
  const settings = usePlaygroundStore((state) => state.studioSettings)
  const update = useStudioSettingUpdater()

  return (
    <div className='space-y-3'>
      <SettingRow label={t('Language')} htmlFor='gen-openai-stt-language'>
        <LanguageSelect
          id='gen-openai-stt-language'
          value={settings.sttLanguage}
          autoLabel={t('Detect automatically')}
          onChange={(value) => update('sttLanguage', value)}
        />
      </SettingRow>
      <p className='text-muted-foreground text-2xs'>
        {t('Returns a timed transcript with subtitle (.srt) export.')}
      </p>
    </div>
  )
}
