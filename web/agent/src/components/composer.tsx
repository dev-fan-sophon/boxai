import { ArrowUp, Stop } from '@phosphor-icons/react'
import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { GlassButton } from './liquid-glass/glass-button'
import { GlassCard } from './liquid-glass/glass-card'

const coarsePointer = () => window.matchMedia('(pointer: coarse)').matches

/**
 * The message box. Sending while the agent works steers the current run;
 * on touch screens Enter adds a line and the button sends.
 */
export function Composer({
  running,
  disabled,
  autoFocus,
  onSend,
  onStop,
}: {
  running: boolean
  disabled?: boolean
  autoFocus?: boolean
  onSend: (text: string) => Promise<boolean>
  onStop: () => void
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const canSend = text.trim().length > 0 && !sending && !disabled

  const send = async () => {
    if (!canSend) return
    setSending(true)
    const sent = await onSend(text.trim())
    setSending(false)
    if (!sent) return
    setText('')
    box.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    if (coarsePointer()) return
    event.preventDefault()
    void send()
  }

  return (
    <GlassCard className='rounded-[26px] p-2 pl-4'>
      <div className='flex items-end gap-2'>
        <label className='sr-only' htmlFor='agent-message'>
          {t('Message')}
        </label>
        <textarea
          id='agent-message'
          ref={box}
          value={text}
          rows={1}
          autoFocus={autoFocus}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={running ? t('Add to the current task…') : t('Describe a task…')}
          className='field-sizing-content max-h-48 min-h-11 flex-1 resize-none bg-transparent py-2.5 leading-6 text-neutral-900 outline-none placeholder:text-neutral-400'
        />
        {running && !canSend ? (
          <GlassButton
            size='md'
            material='tinted'
            aria-label={t('Stop')}
            className='w-10 shrink-0 !px-0 bg-neutral-900 text-white'
            onClick={onStop}
          >
            <Stop size={16} weight='fill' />
          </GlassButton>
        ) : (
          <GlassButton
            size='md'
            material='tinted'
            aria-label={t('Send')}
            disabled={!canSend}
            className='w-10 shrink-0 !px-0 bg-[#0a7cff] text-white disabled:opacity-40'
            onClick={() => void send()}
          >
            <ArrowUp size={18} weight='bold' />
          </GlassButton>
        )}
      </div>
    </GlassCard>
  )
}
