import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { Plus, Trash2, Users } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { usePlaygroundStore } from '@/stores/playground-store'

import { listElevenVoices } from '../../lib/audio-api'

export type DialogueScriptTurn = {
  id: string
  voiceId: string
  text: string
}

const MAX_DIALOGUE_TURNS = 20

/** Multi-speaker turn script editor for ElevenLabs v3 dialogue generation. */
export function DialogueScriptEditor(props: {
  turns: DialogueScriptTurn[]
  onChange: (turns: DialogueScriptTurn[]) => void
  charLimit: number | null
  onSubmit: () => void
  compact?: boolean
}) {
  const { t } = useTranslation()
  const signedIn = useAuthStore((state) => Boolean(state.auth.user))
  const group = usePlaygroundStore((state) => state.config.group)
  const fallbackVoiceId = usePlaygroundStore(
    (state) => state.studioSettings.elevenVoiceId
  )
  const fallbackVoiceName = usePlaygroundStore(
    (state) => state.studioSettings.elevenVoiceName
  )

  const voicesQuery = useQuery({
    queryKey: ['create', 'eleven-voices', group, 'dialogue'],
    queryFn: () => listElevenVoices({ group }),
    enabled: signedIn,
    staleTime: 5 * 60_000,
  })

  const loadedVoices = voicesQuery.data?.voices ?? []
  const voiceOptions = loadedVoices.length
    ? loadedVoices
    : [
        {
          voice_id: fallbackVoiceId,
          name: fallbackVoiceName || fallbackVoiceId,
        },
      ]

  const totalChars = props.turns.reduce(
    (sum, turn) => sum + [...turn.text].length,
    0
  )
  const overLimit = props.charLimit !== null && totalChars > props.charLimit

  const updateTurn = (id: string, patch: Partial<DialogueScriptTurn>) => {
    props.onChange(
      props.turns.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn))
    )
  }

  const addTurn = () => {
    if (props.turns.length >= MAX_DIALOGUE_TURNS) return
    const nextVoice =
      voiceOptions[props.turns.length % voiceOptions.length]?.voice_id ??
      fallbackVoiceId
    props.onChange([
      ...props.turns,
      { id: crypto.randomUUID(), voiceId: nextVoice, text: '' },
    ])
  }

  const removeTurn = (id: string) => {
    if (props.turns.length <= 1) return
    props.onChange(props.turns.filter((turn) => turn.id !== id))
  }

  return (
    <div className='space-y-2.5'>
      <div className='space-y-2'>
        {props.turns.map((turn, index) => {
          const hasVoiceOption = voiceOptions.some(
            (voice) => voice.voice_id === turn.voiceId
          )
          return (
            <div
              key={turn.id}
              className='border-border/70 bg-muted/25 space-y-1.5 rounded-xl border p-2'
            >
              <div className='flex items-center gap-1.5'>
                <span className='bg-muted text-muted-foreground text-3xs flex size-5 shrink-0 items-center justify-center rounded-md font-semibold tabular-nums'>
                  {index + 1}
                </span>
                <NativeSelect
                  size='sm'
                  className='min-w-0 flex-1'
                  aria-label={t('Speaker {{number}} voice', {
                    number: index + 1,
                  })}
                  value={hasVoiceOption ? turn.voiceId : '__custom__'}
                  onChange={(event) => {
                    if (event.target.value !== '__custom__') {
                      updateTurn(turn.id, { voiceId: event.target.value })
                    }
                  }}
                >
                  {voiceOptions.map((voice) => (
                    <NativeSelectOption
                      key={voice.voice_id}
                      value={voice.voice_id}
                    >
                      {voice.name}
                    </NativeSelectOption>
                  ))}
                  <NativeSelectOption value='__custom__'>
                    {t('Custom voice ID')}
                  </NativeSelectOption>
                </NativeSelect>
                {!hasVoiceOption && (
                  <Input
                    value={turn.voiceId}
                    onChange={(event) =>
                      updateTurn(turn.id, { voiceId: event.target.value })
                    }
                    placeholder={t('Voice ID')}
                    className='h-7 w-28 text-xs'
                  />
                )}
                {props.turns.length > 1 && (
                  <Button
                    type='button'
                    size='icon-xs'
                    variant='ghost'
                    className='text-muted-foreground hover:text-destructive shrink-0'
                    aria-label={t('Remove speaker turn')}
                    onClick={() => removeTurn(turn.id)}
                  >
                    <Trash2 className='size-3.5' aria-hidden='true' />
                  </Button>
                )}
              </div>
              <Textarea
                rows={props.compact ? 2 : 2}
                value={turn.text}
                onChange={(event) =>
                  updateTurn(turn.id, { text: event.target.value })
                }
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault()
                    props.onSubmit()
                  }
                }}
                placeholder={t('Dialogue line for speaker {{number}}…', {
                  number: index + 1,
                })}
                className='min-h-14 resize-y text-xs leading-relaxed'
              />
            </div>
          )
        })}
      </div>

      <div className='flex items-center justify-between gap-2'>
        <Button
          type='button'
          size='xs'
          variant='outline'
          disabled={props.turns.length >= MAX_DIALOGUE_TURNS}
          onClick={addTurn}
        >
          <Plus className='size-3.5' aria-hidden='true' />
          {t('Add speaker turn')}
        </Button>
        <span
          className={cn(
            'text-muted-foreground text-2xs inline-flex items-center gap-1 tabular-nums',
            overLimit && 'text-destructive'
          )}
        >
          <Users className='size-3' aria-hidden='true' />
          {props.charLimit === null
            ? totalChars.toLocaleString()
            : `${totalChars.toLocaleString()} / ${props.charLimit.toLocaleString()}`}
        </span>
      </div>
    </div>
  )
}
