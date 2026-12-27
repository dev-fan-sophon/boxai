import { ArrowUp, CaretDown, CircleNotch, Microphone, Paperclip, Stop, Waveform, WarningCircle, X } from '@phosphor-icons/react'
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, CSSProperties, DragEvent, KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'

import { api, attachmentUrl } from '../api'
import type { Attachment } from '../api'
import { EASE, MOTION, ease, reduced } from '../motion'
import { joinSpeech } from '../voice'
import { DictationBar, DictationTip, DictationWords, useDictation } from './dictation'
import { Avatar } from './avatar'
import { nameColor } from './name-color'
import { GlassButton } from './liquid-glass/glass-button'
import { GlassCard } from './liquid-glass/glass-card'
import { toast } from './liquid-glass/glass-toast'

const coarsePointer = () => window.matchMedia('(pointer: coarse)').matches

const MAX_ATTACHMENTS = 10
const MAX_FILE_BYTES = 20 * 1024 * 1024
const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.json,audio/*,video/mp4,video/webm,.mp3,.m4a,.wav,.webm,.ogg,.mp4'

/** Whether a message calls Ebox by name; the server reads it the same way. */
const callsEbox = (text: string) => /(^|[^\w@])@(ebox|boxai)(?!\w)/i.test(text)

/** Whether a message mentions `handle`. "@an" is not in "@anh", and Chinese may follow a name without a space. */
const mentions = (text: string, handle: string) =>
  new RegExp(`(^|[^\\w@.])@${handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`, 'i').test(text)

/** An attachment in the box: uploading (no id yet) or uploaded and maybe still being read. */
type Pending = { key: string; name: string; mime: string; attachment?: Attachment; error?: string }

/**
 * The message box. Sending while the agent works steers the current run;
 * on touch screens Enter adds a line and the button sends. Files attach by
 * the clip button, paste, or drop; a message waits until documents are read.
 * The microphone writes what is said into the box, and while the box is empty
 * the send button starts a call with Ebox instead. In a Space, a message that
 * mentions colleagues goes to them and not to Ebox: the box takes on the
 * colleague's color and says so before it is sent.
 */
export function Composer({
  running,
  disabled,
  autoFocus,
  onSend,
  onStop,
  model,
  people,
  placeholder,
  voice,
}: {
  running: boolean
  disabled?: boolean
  autoFocus?: boolean
  onSend: (text: string, attachments: string[], mentions: number[]) => Promise<boolean>
  onStop: () => void
  /** The model the next message runs on, picked beside the send button. */
  model?: { value: string; options: string[]; onChange: (value: string) => void }
  /** In a Space: people to @mention, offered before Ebox as you type @. */
  people?: { id: number; name: string; handle: string }[]
  placeholder?: string
  /** Speaking: whether the microphone shows, the desk whose names it should know, and how to call Ebox. */
  voice?: { dictation: boolean; space?: string; onCall?: () => void }
}) {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<Pending[]>([])
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const [dragging, setDragging] = useState(false)
  // The @word being typed before the caret, and which suggestion is highlighted.
  const [query, setQuery] = useState<string | null>(null)
  const [highlight, setHighlight] = useState(0)
  // Names Ebox knew when it wrote down what was said, underlined so they are checked first.
  const [terms, setTerms] = useState<string[]>([])
  const box = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const busy = files.some((file) => !file.error && file.attachment?.status !== 'ready')
  const ready = files.filter((file) => file.attachment?.status === 'ready')
  const canSend = (text.trim().length > 0 || ready.length > 0) && !busy && !sending && !disabled
  const stoppable = running && !canSend
  const dictation = useDictation(voice?.space, (said, known) => {
    setText((current) => joinSpeech(current, said))
    setTerms((current) => [...new Set([...current, ...known])])
    requestAnimationFrame(() => {
      const element = box.current
      element?.focus()
      element?.setSelectionRange(element.value.length, element.value.length)
    })
  })
  const speaking = dictation.phase !== 'off'
  // Who the message goes to: Ebox, unless it mentions colleagues and not Ebox.
  const to = (people ?? []).filter((person) => mentions(text, person.handle))
  const withEbox = to.length === 0 || callsEbox(text)
  const tint = withEbox ? undefined : nameColor(to[0].id)
  // An empty box has nothing to send: the same button calls Ebox.
  const callable = Boolean(voice?.onCall) && !running && !text.trim() && files.length === 0
  const face = stoppable ? 'stop' : callable ? 'call' : 'send'
  const quiet = reduced()
  const swapShown = { opacity: 1, scale: 1, filter: 'blur(0px)' }
  const swapHidden = quiet ? { opacity: 0, scale: 1, filter: 'blur(0px)' } : { opacity: 0, scale: 0.25, filter: 'blur(2px)' }

  // Documents are read in the background: check the ones still processing.
  const processing = files.filter((file) => file.attachment?.status === 'processing').map((file) => file.attachment!.id)
  const processingKey = processing.join(',')
  useEffect(() => {
    if (!processingKey) return
    const timer = setInterval(async () => {
      for (const id of processingKey.split(',')) {
        const attachment = await api.attachment(id).catch(() => undefined)
        if (!attachment || attachment.status === 'processing') continue
        setFiles((list) =>
          list.map((file) =>
            file.attachment?.id === id
              ? { ...file, attachment, error: attachment.status === 'failed' ? t(attachment.error || 'Could not read the file') : undefined }
              : file
          )
        )
      }
    }, 2500)
    return () => clearInterval(timer)
  }, [processingKey, t])

  const add = (list: FileList | File[]) => {
    const chosen = [...list]
    if (files.length + chosen.length > MAX_ATTACHMENTS) {
      toast.error(t('You can attach up to {{count}} files', { count: MAX_ATTACHMENTS }))
      return
    }
    for (const file of chosen) {
      const key = crypto.randomUUID()
      if (file.size > MAX_FILE_BYTES) {
        toast.error(t('{{name}} is larger than 20 MB', { name: file.name }))
        continue
      }
      setFiles((current) => [...current, { key, name: file.name, mime: file.type }])
      api.upload(file).then(
        (attachment) =>
          setFiles((current) => current.map((item) => (item.key === key ? { ...item, attachment } : item))),
        (error: unknown) =>
          setFiles((current) =>
            current.map((item) =>
              item.key === key ? { ...item, error: t(error instanceof Error ? error.message : 'Upload failed') } : item
            )
          )
      )
    }
  }

  const suggestions =
    people && query !== null
      ? [...people, { id: 0, name: 'Ebox', handle: 'Ebox' }]
          .filter((person) => [person.handle, ...person.name.split(/\s+/)].some((word) => word.toLowerCase().startsWith(query.toLowerCase())))
          .slice(0, 6)
      : []

  const typed = (value: string, caret: number) => {
    setText(value)
    const match = people ? /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret)) : null
    setQuery(match ? match[1] : null)
    setHighlight(0)
  }

  // A mention is the person's username, which has no spaces, so "@Ebox test" never reads as @Ebox.
  const includeEbox = () => {
    setText((current) => `@Ebox ${current}`)
    box.current?.focus()
  }

  const pick = (person: { id: number; name: string; handle: string }) => {
    const element = box.current
    const caret = element?.selectionStart ?? text.length
    const start = text.slice(0, caret).lastIndexOf('@')
    const next = `${text.slice(0, start)}@${person.handle} ${text.slice(caret)}`
    setText(next)
    setQuery(null)
    requestAnimationFrame(() => {
      const position = start + person.handle.length + 2
      element?.focus()
      element?.setSelectionRange(position, position)
    })
  }

  const send = async () => {
    // A double tap lands before React re-renders with `sending`, so a ref guards it.
    if (!canSend || inFlight.current) return
    inFlight.current = true
    setSending(true)
    const message = text.trim()
    const sent = await onSend(
      message,
      ready.map((file) => file.attachment!.id),
      to.map((person) => person.id)
    )
    inFlight.current = false
    setSending(false)
    if (!sent) return
    setText('')
    setFiles([])
    setTerms([])
    box.current?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setHighlight((index) => (index + (event.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length)
        return
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.nativeEvent.isComposing) {
        event.preventDefault()
        pick(suggestions[Math.min(highlight, suggestions.length - 1)])
        return
      }
      if (event.key === 'Escape') {
        setQuery(null)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    if (coarsePointer()) return
    event.preventDefault()
    void send()
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (event.clipboardData.files.length === 0) return
    event.preventDefault()
    add(event.clipboardData.files)
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length > 0) add(event.dataTransfer.files)
  }

  return (
    <div
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
    >
      {(dictation.problem || dictation.offline || dictation.hush) && (
        <div className='mb-2'>
          <DictationTip dictation={dictation} />
        </div>
      )}
      <GlassCard
        className={`rounded-[26px] p-2 pl-2 ${dragging || speaking ? 'ring-2 ring-[#0a7cff]/50' : ''}`}
        // An outline, because the glass draws its own box shadow over a ring.
        style={tint ? { outline: `2px solid ${tint}80` } : undefined}
      >
        <AnimatePresence initial={false}>
          {to.length > 0 && (
            <motion.div
              className='overflow-hidden'
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1, transition: ease(MOTION.listEnter, quiet) }}
              exit={{ height: 0, opacity: 0, transition: ease(MOTION.listCollapse, quiet) }}
            >
              <div className='flex min-h-9 items-center gap-2 px-2 pb-1 text-[13px]'>
                <span className='flex shrink-0 -space-x-1.5'>
                  {withEbox && <img src='/ebox/logo.png' alt='' className='size-5 rounded-full ring-2 ring-surface' />}
                  {to.slice(0, 3).map((person) => (
                    <Avatar key={person.id} id={person.id} name={person.name} size='xs' />
                  ))}
                </span>
                <span role='status' className='min-w-0 flex-1 truncate text-neutral-700'>
                  {withEbox
                    ? t('To Ebox and {{names}}', { names: to.map((person) => person.name).join(', ') })
                    : t('To {{names}} · Ebox will not reply', { names: to.map((person) => person.name).join(', ') })}
                </span>
                {!withEbox && (
                  <button
                    type='button'
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={includeEbox}
                    className='t-press min-h-7 shrink-0 rounded-full bg-[#0a7cff]/10 px-2.5 text-[12px] font-medium text-[#0a7cff] hover:bg-[#0a7cff]/15'
                  >
                    {t('Include Ebox')}
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {/* Chips (transitions.dev chip add and remove): a new one blurs in after its gap opens; a removed one fades, then its gap folds. The list hides once the last has left. */}
        <ul className='flex flex-wrap gap-y-1.5 px-1 pt-1 pb-1.5 empty:hidden' aria-label={t('Attachments')}>
          <AnimatePresence initial={false}>
            {files.map((file) => {
              const image = file.mime.startsWith('image/') && file.attachment
              const loading = !file.error && file.attachment?.status !== 'ready'
              return (
                <motion.li
                  key={file.key}
                  className='overflow-hidden pr-1.5'
                  initial={{ width: 0 }}
                  animate={{ width: 'auto', transition: ease(MOTION.listEnter, quiet) }}
                  exit={{ width: 0, paddingRight: 0, transition: { ...ease(MOTION.listCollapse, quiet), delay: MOTION.listExit } }}
                >
                <motion.div
                  className={`flex max-w-56 items-center gap-1.5 rounded-xl border bg-surface/80 py-1 pr-1 pl-1.5 text-[12px] ${file.error ? 'border-rose-200 text-rose-700' : 'border-ink/[0.07] text-neutral-700'}`}
                  title={file.error ?? file.name}
                  initial={quiet ? { opacity: 0 } : { opacity: 0, scale: 0.9, filter: 'blur(3px)' }}
                  animate={{ opacity: 1, scale: 1, filter: 'blur(0px)', transition: { ...ease(MOTION.listEnter, quiet), delay: quiet ? 0 : MOTION.stagger } }}
                  exit={quiet ? { opacity: 0, transition: ease(MOTION.listExit, quiet) } : { opacity: 0, scale: 0.9, filter: 'blur(3px)', transition: ease(MOTION.listExit, quiet) }}
                >
                  {image ? (
                    <img src={attachmentUrl(file.attachment!.id)} alt='' className='size-7 shrink-0 rounded-md object-cover' />
                  ) : loading ? (
                    <CircleNotch size={14} className='t-spinner shrink-0 animate-spin text-neutral-400' />
                  ) : file.error ? (
                    <WarningCircle size={14} weight='fill' className='shrink-0 text-rose-500' />
                  ) : (
                    <Paperclip size={14} className='shrink-0 text-neutral-500' />
                  )}
                  <span className='min-w-0 truncate'>{file.name}</span>
                  {loading && file.attachment && <span className='shrink-0 text-neutral-400'>{t('Reading…')}</span>}
                  <button
                    type='button'
                    aria-label={t('Remove {{name}}', { name: file.name })}
                    onClick={() => setFiles((list) => list.filter((item) => item.key !== file.key))}
                    className='t-press t-press--icon shrink-0 rounded-md p-0.5 text-neutral-400 hover:bg-ink/[0.05] hover:text-neutral-700'
                  >
                    <X size={12} />
                  </button>
                </motion.div>
                </motion.li>
              )
            })}
          </AnimatePresence>
        </ul>
        {suggestions.length > 0 && (
          <ul role='listbox' aria-label={t('Mention')} className='mb-1 px-1 pt-1'>
            {suggestions.map((person, index) => (
              <li key={person.id} role='option' aria-selected={index === highlight}>
                <button
                  type='button'
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(person)}
                  onMouseEnter={() => setHighlight(index)}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-[14px] ${index === highlight ? 'bg-ink/[0.05]' : ''}`}
                >
                  <span className='font-semibold' style={{ color: person.id === 0 ? '#0a7cff' : nameColor(person.id) }}>
                    @{person.handle}
                  </span>
                  {person.name !== person.handle && <span className='text-[13px] text-neutral-700'>{person.name}</span>}
                  <span className='text-[12px] text-neutral-500'>{person.id === 0 ? t('Ask the agent') : t('Send to this person')}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className='sr-only' htmlFor='agent-message'>
          {t('Message')}
        </label>
        {speaking ? (
          <>
            <DictationWords dictation={dictation} before={text} />
            <DictationBar dictation={dictation} />
          </>
        ) : (
          <>
            <div className='relative'>
              {terms.length > 0 && (
                <div ref={mirror} aria-hidden className='pointer-events-none absolute inset-0 overflow-hidden px-2.5 py-2 text-[16px] leading-6 whitespace-pre-wrap text-transparent [overflow-wrap:break-word]'>
                  <Underlined text={text} terms={terms} />
                </div>
              )}
              <textarea
                id='agent-message'
                ref={box}
                value={text}
                rows={1}
                autoFocus={autoFocus}
                onChange={(event) => typed(event.target.value, event.target.selectionStart)}
                onBlur={() => setQuery(null)}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                placeholder={placeholder ?? (running ? t('Add to the current task…') : t('Ask Ebox anything, or drop a file…'))}
                onScroll={(event) => mirror.current && (mirror.current.scrollTop = event.currentTarget.scrollTop)}
                className='field-sizing-content relative block max-h-48 min-h-11 w-full resize-none bg-transparent px-2.5 py-2 leading-6 text-neutral-900 outline-none placeholder:text-neutral-400'
              />
            </div>
            <div className='flex items-center gap-1'>
              <input
                ref={picker}
                type='file'
                multiple
                accept={ACCEPT}
                className='hidden'
                onChange={(event) => {
                  if (event.target.files) add(event.target.files)
                  event.target.value = ''
                }}
              />
              <button
                type='button'
                aria-label={t('Attach files')}
                disabled={disabled}
                onClick={() => picker.current?.click()}
                className='t-press t-press--icon flex size-9 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-800'
              >
                <Paperclip size={20} />
              </button>
              {model && withEbox && model.options.length > 0 && (
                <Select value={model.value} onValueChange={(next: unknown) => typeof next === 'string' && next && model.onChange(next)}>
                  <SelectTrigger
                    aria-label={t('Model')}
                    className='t-press flex h-8 max-w-[min(14rem,55vw)] min-w-0 cursor-pointer items-center gap-1 rounded-lg border border-ink/[0.07] bg-surface/50 pr-2 pl-2.5 text-[13px] font-medium text-neutral-700 backdrop-blur-xl outline-none select-none hover:bg-surface/80 focus-visible:ring-2 focus-visible:ring-[#0a7cff] aria-expanded:bg-surface/80'
                  >
                    <span className='min-w-0 flex-1 truncate text-left'>
                      <SelectValue />
                    </span>
                    <CaretDown size={12} className='shrink-0 opacity-60' />
                  </SelectTrigger>
                  <SelectContent
                    sideOffset={6}
                    className='z-50 min-w-[var(--anchor-width)] rounded-2xl border border-ink/[0.08] bg-surface/80 p-1 text-[14px] text-neutral-900 shadow-[0_12px_32px_rgb(0_0_0/0.12)] backdrop-blur-2xl backdrop-saturate-150 outline-none transition-[opacity,translate] duration-(--motion-overlay-enter) ease-out data-[ending-style]:translate-y-1 data-[ending-style]:duration-(--motion-overlay-exit) data-[ending-style]:opacity-0 data-[starting-style]:translate-y-1 data-[starting-style]:opacity-0'
                  >
                    <SelectList className='max-h-72 overflow-y-auto outline-none'>
                      {model.options.map((option) => (
                        <SelectItem
                          key={option}
                          value={option}
                          className='flex h-9 cursor-pointer items-center rounded-lg px-3 outline-none select-none data-[highlighted]:bg-ink/[0.05] data-[selected]:font-semibold'
                        >
                          {option}
                        </SelectItem>
                      ))}
                    </SelectList>
                  </SelectContent>
                </Select>
              )}
              <span className='flex-1' />
              {voice?.dictation && (
                <button
                  type='button'
                  aria-label={t('Speak instead of typing')}
                  disabled={disabled}
                  onClick={dictation.start}
                  className='t-press t-press--icon flex size-10 shrink-0 items-center justify-center rounded-full text-neutral-600 hover:bg-ink/[0.05] hover:text-neutral-900'
                >
                  <Microphone size={20} />
                </button>
              )}
              {/* One button whose icon swaps (transitions.dev icon swap): the icons cross-fade in place with a small scale and blur. */}
              <GlassButton
                size='md'
                material='tinted'
                aria-label={face === 'stop' ? t('Stop') : face === 'call' ? t('Talk with Ebox') : t('Send')}
                disabled={face === 'send' && !canSend}
                className={`w-10 shrink-0 !px-0 ${stoppable ? 'bg-neutral-900 text-surface' : `${tint ? 'bg-(--to-solid)' : 'bg-[#0a7cff]'} text-white disabled:opacity-40`}`}
                style={tint ? ({ '--to-solid': tint } as CSSProperties) : undefined}
                onClick={face === 'stop' ? onStop : face === 'call' ? voice?.onCall : () => void send()}
              >
                <span className='grid'>
                  {(['send', 'call', 'stop'] as const).map((name) => (
                    <motion.span
                      key={name}
                      className='col-start-1 row-start-1 flex'
                      initial={false}
                      animate={face === name ? swapShown : swapHidden}
                      transition={ease(MOTION.swapIcon, quiet, EASE.swap)}
                    >
                      {name === 'send' ? <ArrowUp size={16} weight='bold' /> : name === 'call' ? <Waveform size={18} weight='bold' /> : <Stop size={16} weight='fill' />}
                    </motion.span>
                  ))}
                </span>
              </GlassButton>
            </div>
          </>
        )}
      </GlassCard>
    </div>
  )
}

/** `text` with the names in it underlined by dots; it lies behind the box, whose own letters show. */
function Underlined({ text, terms }: { text: string; terms: string[] }) {
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'i')
  return text.split(pattern).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} className='underline decoration-[#0a7cff] decoration-dotted decoration-2 underline-offset-4'>
        {part}
      </span>
    ) : (
      part
    )
  )
}
