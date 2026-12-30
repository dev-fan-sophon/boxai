import { CaretDown, CheckCircle, ClipboardText, ListChecks, PencilSimpleLine, Question, X } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { createElement, Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api } from '../api'
import type { ArtifactComment, ArtifactDetails, ArtifactDocument, ArtifactKind } from '../api'
import { reduced } from '../motion'
import { SPACE_CHANGED, wording } from './box'
import { Button } from './button'
import { Translatable, TranslatedText } from './translatable'
import { useTranslated, useTranslatedMap } from '../translation'
import { toast } from './liquid-glass/glass-toast'

/**
 * An artifact card in the feed. Its HTML is never inserted as markup: it is
 * parsed and rebuilt as React elements from a fixed vocabulary, so scripts,
 * styles, handlers, and unknown tags cannot reach the page. og-* tags become
 * controls whose values the user sends back to the agent.
 */

const TAGS = new Set([
  'section', 'h2', 'h3', 'h4', 'p', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'code', 'pre', 'blockquote',
  'a', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'br', 'img', 'details', 'summary', 'span', 'div',
])
const VOID = new Set(['hr', 'br', 'img'])

const KIND_ICON: Record<ArtifactKind, Icon> = { plan: ListChecks, decision: Question, report: ClipboardText }
const KIND_LABEL: Record<ArtifactKind, string> = { plan: 'Plan', decision: 'Decision', report: 'Report' }

type Values = Record<string, string | string[] | number>

type Controls = {
  values: Values
  set: (name: string, value: string | string[] | number) => void
  editable: boolean
  onAction: (value: string) => void
  onSubmit: () => void
  sending: boolean
}

const safeUrl = (value: string | null) => (value && /^https:\/\//i.test(value) ? value : undefined)

function Choice({ element, controls }: { element: Element; controls: Controls }) {
  const { t } = useTranslation()
  const name = element.getAttribute('name') ?? ''
  const multiple = element.hasAttribute('multiple')
  const options = [...element.querySelectorAll('og-option')].map((option) => ({
    value: option.getAttribute('value') ?? option.textContent?.trim() ?? '',
    label: option.textContent?.trim() ?? '',
    recommended: option.hasAttribute('recommended'),
  }))
  const current = controls.values[name]
  const picked = Array.isArray(current) ? current : current === undefined ? [] : [String(current)]
  const toggle = (value: string) => {
    if (!multiple) return controls.set(name, value)
    controls.set(name, picked.includes(value) ? picked.filter((item) => item !== value) : [...picked, value])
  }
  return (
    <div role={multiple ? 'group' : 'radiogroup'} className='my-2.5 flex flex-col gap-1.5'>
      {options.map((option) => {
        const on = picked.includes(option.value)
        return (
          <button
            key={option.value}
            type='button'
            role={multiple ? 'checkbox' : 'radio'}
            aria-checked={on}
            disabled={!controls.editable}
            onClick={() => toggle(option.value)}
            className='flex items-center gap-2.5 rounded-xl border border-ink/[0.08] bg-surface/80 px-3 py-2.5 text-left text-[14px] text-neutral-800 t-hover hover:border-[#0a7cff]/40 disabled:cursor-default disabled:hover:border-ink/[0.08] aria-checked:border-[#0a7cff] aria-checked:bg-[#0a7cff]/[0.06]'
          >
            <span
              className={`flex size-4.5 shrink-0 items-center justify-center border-2 ${multiple ? 'rounded-md' : 'rounded-full'} ${on ? 'border-[#0a7cff] bg-[#0a7cff]' : 'border-neutral-300'}`}
            >
              {on && <span className={`bg-surface ${multiple ? 'size-2 rounded-[2px]' : 'size-1.5 rounded-full'}`} />}
            </span>
            <span className='min-w-0 flex-1'>
              <TranslatedText text={option.label} />
            </span>
            {option.recommended && (
              <span className='shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700'>
                {t('Recommended')}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/** A note field; its placeholder is in the agent's words, so it is translated for the reader. */
function TextControl({ element, controls }: { element: Element; controls: Controls }) {
  const { t } = useTranslation()
  const name = element.getAttribute('name') ?? ''
  const placeholder = useTranslated(element.getAttribute('placeholder') ?? '').text || t('Add a note (optional)')
  const props = {
    value: String(controls.values[name] ?? ''),
    disabled: !controls.editable,
    placeholder,
    onChange: (event: { target: { value: string } }) => controls.set(name, event.target.value),
    className:
      'my-2 w-full rounded-xl border border-ink/[0.08] bg-surface/80 px-3 py-2 text-[14px] text-neutral-800 outline-none focus:border-[#0a7cff] disabled:bg-transparent',
  }
  return element.hasAttribute('multiline') ? (
    <textarea rows={3} {...props} className={`${props.className} field-sizing-content resize-none`} />
  ) : (
    <input type='text' {...props} />
  )
}
function render(node: Node, controls: Controls, key: string): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent
  if (node.nodeType !== Node.ELEMENT_NODE) return null
  const element = node as Element
  const tag = element.tagName.toLowerCase()
  const children = () => [...element.childNodes].map((child, index) => render(child, controls, `${key}.${index}`))
  if (tag === 'og-choice') return <Choice key={key} element={element} controls={controls} />
  if (tag === 'og-text') return <TextControl key={key} element={element} controls={controls} />
  if (tag === 'og-range') {
    const name = element.getAttribute('name') ?? ''
    const min = Number(element.getAttribute('min') ?? 0)
    const max = Number(element.getAttribute('max') ?? 10)
    const step = Number(element.getAttribute('step') ?? 1)
    const value = Number(controls.values[name] ?? element.getAttribute('value') ?? min)
    return (
      <div key={key} className='my-2.5 flex items-center gap-3'>
        <input
          type='range'
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={!controls.editable}
          onChange={(event) => controls.set(name, Number(event.target.value))}
          className='flex-1 accent-[#0a7cff]'
        />
        <span className='w-10 text-right text-[14px] tabular-nums text-neutral-700'>{value}</span>
      </div>
    )
  }
  if (tag === 'og-submit') {
    if (!controls.editable) return null
    return (
      <div key={key} className='mt-3'>
        <Button variant='primary' disabled={controls.sending} onClick={controls.onSubmit}>
          {element.getAttribute('label') ? <TranslatedText text={element.getAttribute('label')!} /> : <SendLabel />}
        </Button>
      </div>
    )
  }
  if (tag === 'og-action') {
    if (!controls.editable) return null
    const value = element.getAttribute('value') ?? element.textContent?.trim() ?? ''
    // The first action, usually approve, leads; the others are alternatives.
    const first = element.ownerDocument.querySelector('og-action') === element
    return (
      <Button
        key={key}
        variant={first ? 'primary' : 'secondary'}
        disabled={controls.sending}
        className='my-1 mr-2 align-top'
        onClick={() => controls.onAction(value)}
      >
        <TranslatedText text={element.textContent?.trim() ?? ''} />
      </Button>
    )
  }
  if (!TAGS.has(tag)) return <Fragment key={key}>{children()}</Fragment>
  const props: Record<string, unknown> = { key }
  const id = element.getAttribute('id')
  if (id && /^[\w-]{1,64}$/.test(id)) props['data-anchor'] = id
  if (tag === 'a') {
    const href = safeUrl(element.getAttribute('href'))
    if (!href) return <Fragment key={key}>{children()}</Fragment>
    Object.assign(props, { href, target: '_blank', rel: 'noopener noreferrer' })
  }
  if (tag === 'img') {
    const src = safeUrl(element.getAttribute('src'))
    if (!src) return null
    Object.assign(props, { src, alt: element.getAttribute('alt') ?? '', loading: 'lazy' })
  }
  if (tag === 'td' || tag === 'th') {
    const span = Number(element.getAttribute('colspan'))
    if (span > 1 && span < 20) props.colSpan = span
  }
  return createElement(tag, props, VOID.has(tag) ? undefined : children())
}

function SendLabel() {
  const { t } = useTranslation()
  return <>{t('Send answer')}</>
}

/** Render Box controls outside the agent's HTML. Ordinary og-action buttons never invoke these. */
function DecisionActions({ decision, sending, take }: {
  decision: NonNullable<ArtifactDocument['decision']>
  sending: boolean
  take: (id: string, note?: string) => void
}) {
  const { t } = useTranslation()
  const [notes, setNotes] = useState<Record<string, string>>({})
  const translate = useTranslatedMap(decision.actions.flatMap((action) => [action.label, action.to, ...action.missing]))
  const { tr } = wording(decision, translate)
  const label = (text: string) => t(tr(text))
  return (
    <section className='mt-3 grid gap-2 rounded-xl border border-ink/[0.08] bg-surface p-3 text-[13px]'>
      <p className='font-semibold break-words text-neutral-900'>
        {t('Box')} · #{decision.number} <bdi><TranslatedText text={decision.title} /></bdi> · v{decision.taskVersion}
      </p>
      {decision.stale ? (
        <p className='text-neutral-500'>{t('This decision is out of date. Check the task in Box.')}</p>
      ) : decision.actions.map((action) => {
        const note = notes[action.id] ?? ''
        const blocked = !action.allowed || action.missing.length > 0
        const prompt = t('Note, needed to: {{actions}}', { actions: label(action.label) })
        return (
          <div key={action.id} className='grid gap-1.5 text-neutral-600'>
            {action.note && !blocked && (
              <textarea
                aria-label={prompt}
                placeholder={prompt}
                value={note}
                disabled={sending}
                maxLength={4000}
                onChange={(event) => setNotes({ ...notes, [action.id]: event.target.value })}
                className='rounded-xl border border-ink/[0.1] px-3 py-2'
              />
            )}
            <Button
              disabled={sending || blocked || (action.note && !note.trim())}
              onClick={() => take(action.id, action.note ? note : undefined)}
            >
              <span><bdi>{label(action.label)}</bdi> · #{decision.number} → <bdi>{label(action.to)}</bdi></span>
            </Button>
            {!action.allowed && <span>{t('This action is not available to you right now.')}</span>}
            {action.missing.length > 0 && <span>{t('Needs')}: {action.missing.map(label).join(' · ')}</span>}
            {action.for && <span>{t('For {{name}}', { name: action.for })}</span>}
            {action.then !== undefined && (
              <span>{action.then ? t('Then drafts it in {{space}}', { space: action.then.name }) : t('No Space to hand it on to yet')}</span>
            )}
            {action.handover && <span>{t('Handover')}: {action.handover}</span>}
          </div>
        )
      })}
    </section>
  )
}

/** The section a selection sits in, so a comment can point at it. */
function anchorOf(node: Node | null, root: HTMLElement): string {
  let current: Node | null = node
  while (current && current !== root) {
    if (current instanceof HTMLElement && current.dataset.anchor) return current.dataset.anchor
    current = current.parentNode
  }
  return 'artifact'
}

const BLOCKS = new Set(['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'table', 'ul', 'ol', 'blockquote', 'pre', 'og-choice', 'og-option', 'details', 'summary'])

/** An artifact's words with a line break after each block, to translate as one text. */
function plainText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  if (node.nodeType !== Node.ELEMENT_NODE) return ''
  const tag = (node as Element).tagName.toLowerCase()
  if (tag === 'br') return '\n'
  const inner = [...node.childNodes].map(plainText).join('')
  return BLOCKS.has(tag) ? `${inner.trim()}\n` : inner
}

/** The reader sent an answer or notes: what comes next is at the end of the conversation. */
export const ANSWERED = 'ebox-answered'

/** Words someone selected and what should change about them. The range keeps them marked until the notes are sent. */
type Mark = { anchor: string; quote: string; range: Range }

const MARKS = 'ebox-notes'

/** Marks these words on the page, without touching it, where the browser can. */
function useMarks(ranges: Range[]) {
  useEffect(() => {
    if (!('highlights' in CSS)) return
    const all = CSS.highlights.get(MARKS) ?? new Highlight()
    CSS.highlights.set(MARKS, all)
    for (const range of ranges) all.add(range)
    return () => {
      for (const range of ranges) all.delete(range)
    }
  }, [ranges])
}

/**
 * Notes on a plan or report: select words, say what should change, and send them to Ebox together. It
 * shows nothing until something is selected.
 */
function Markup(props: { sending: boolean; onSend: (notes: ArtifactComment[]) => void; children: ReactNode }) {
  const { t } = useTranslation()
  const words = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<(Mark & { top: number; left: number; above: boolean }) | null>(null)
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState('')
  const [notes, setNotes] = useState<(Mark & { text: string })[]>([])
  useMarks(useMemo(() => [...notes.map((item) => item.range), ...(writing && picked ? [picked.range] : [])], [notes, writing, picked]))
  const send = useRef<HTMLDivElement>(null)
  // The list grows below the words someone was reading, often behind the message box.
  useEffect(() => {
    if (notes.length > 0) send.current?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' })
  }, [notes.length])

  useEffect(() => {
    if (writing) return
    let timer = 0
    const read = () => {
      const root = words.current
      const selection = window.getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      const quote = selection?.toString().trim() ?? ''
      if (!root || !range || !quote || !root.contains(range.commonAncestorContainer)) return setPicked(null)
      const box = range.getBoundingClientRect()
      const base = root.getBoundingClientRect()
      // Under the words, clear of a phone's own menu over them; over them near the end of the text.
      const above = base.bottom - box.bottom < 48 && box.top - base.top > 48
      setPicked({
        anchor: anchorOf(range.startContainer, root),
        quote: Array.from(quote).slice(0, 300).join(''),
        range: range.cloneRange(),
        top: above ? box.top - base.top - 8 : box.bottom - base.top + 8,
        left: Math.max(0, box.left - base.left),
        above,
      })
    }
    const changed = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(read, 180)
    }
    document.addEventListener('selectionchange', changed)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', changed)
    }
  }, [writing])

  const close = () => {
    setWriting(false)
    setPicked(null)
    setNote('')
  }
  const add = () => {
    if (!picked || !note.trim()) return
    setNotes((list) => [...list, { anchor: picked.anchor, quote: picked.quote, range: picked.range, text: note.trim() }])
    window.getSelection()?.removeAllRanges()
    close()
  }
  const place = picked ? { top: picked.top, left: `min(${picked.left}px, 100% - ${writing ? 'min(20rem, 100%)' : '9rem'})`, transform: picked.above ? 'translateY(-100%)' : undefined } : undefined

  return (
    <>
      <div ref={words} className='relative'>
        {props.children}
        {picked && !writing && (
          <div style={place} className='absolute z-20'>
            <button
              type='button'
              // Pressing it would clear the selection it is about.
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setWriting(true)}
              className='box-reveal t-press inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#0a7cff] px-3.5 text-[13px] font-medium whitespace-nowrap text-white shadow-[0_8px_20px_-6px_rgba(10,124,255,0.6)]'
            >
              <PencilSimpleLine size={14} weight='bold' />
              {t('Mark up')}
            </button>
          </div>
        )}
        {picked && writing && (
          <div style={place} className='absolute z-20 w-[min(20rem,100%)] rounded-2xl border border-ink/[0.1] bg-surface p-3 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.3)]'>
            <p className='mb-2 line-clamp-2 border-l-2 border-[#0a7cff] pl-2 text-[12px] text-neutral-500'>{picked.quote}</p>
            <textarea
              autoFocus
              rows={2}
              value={note}
              maxLength={2000}
              aria-label={t('What should change here?')}
              placeholder={t('What should change here?')}
              onChange={(event) => setNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.stopPropagation()
                  close()
                } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  add()
                }
              }}
              className='field-sizing-content max-h-40 w-full resize-none bg-transparent text-[14px] text-neutral-900 outline-none'
            />
            <div className='mt-2 flex justify-end gap-2'>
              <Button size='sm' onClick={close}>
                {t('Cancel')}
              </Button>
              <Button size='sm' variant='primary' disabled={!note.trim()} onClick={add}>
                {t('Add')}
              </Button>
            </div>
          </div>
        )}
      </div>
      {notes.length > 0 && (
        <section aria-label={t('Mark up')} className='box-reveal mt-4 rounded-2xl bg-[#0a7cff]/[0.05] p-3'>
          <ol className='grid gap-1.5'>
            {notes.map((item, index) => (
              <li key={index} className='flex items-start gap-2.5 text-[13px]'>
                <span className='mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-[#0a7cff] text-[11px] font-semibold text-white tabular-nums'>{index + 1}</span>
                <span className='min-w-0 flex-1'>
                  <span className='line-clamp-1 text-neutral-500'>{item.quote}</span>
                  <span className='block font-medium text-neutral-900 [overflow-wrap:anywhere]'>{item.text}</span>
                </span>
                <button type='button' aria-label={t('Remove {{name}}', { name: item.text })} disabled={props.sending} onClick={() => setNotes((list) => list.filter((_, at) => at !== index))} className='t-press t-press--icon rounded-full p-1.5 text-neutral-400 hover:text-neutral-800'>
                  <X size={14} />
                </button>
              </li>
            ))}
          </ol>
          <div ref={send} className='mt-3 flex justify-end'>
            <Button size='sm' variant='primary' disabled={props.sending} onClick={() => props.onSend(notes.map(({ anchor, quote, text }) => ({ anchor, quote, text })))}>
              {t('Have Ebox revise it ({{count}})', { count: notes.length })}
            </Button>
          </div>
        </section>
      )}
    </>
  )
}

export function ArtifactCard({
  threadId,
  details,
  revision,
  meId,
}: {
  threadId: string
  /** The reader, to tell their own answer from someone else's. */
  meId?: number
  details: ArtifactDetails
  /** Changes whenever the transcript does, so the card picks up new versions and answers. */
  revision: number
}) {
  const { t } = useTranslation()
  const [document, setDocument] = useState<ArtifactDocument | null>(null)
  const [failed, setFailed] = useState(false)
  const [values, setValues] = useState<Values>({})
  const [sending, setSending] = useState(false)
  const [expanded, setExpanded] = useState<boolean | null>(null)

  useEffect(() => {
    let live = true
    api.artifact(threadId, details.name, details.version).then(
      (value) => live && setDocument(value),
      () => live && setFailed(true)
    )
    return () => {
      live = false
    }
  }, [threadId, details.name, details.version, revision])

  const tree = useMemo(
    () => (document ? new DOMParser().parseFromString(`<body>${document.html}</body>`, 'text/html').body : null),
    [document]
  )

  const plain = useMemo(() => (tree ? plainText(tree).replace(/\n{3,}/g, '\n\n').trim() : ''), [tree])

  const KindIcon = KIND_ICON[details.kind] ?? ClipboardText
  const newest = document ? Math.max(...document.versions.map((item) => item.version)) : details.version
  const state = document?.state ?? 'open'
  const editable = state === 'open' && newest === details.version && (!document || (
    document.thread_id === threadId && document.name === details.name && document.version === details.version
  ))
  // Notes alone ask for another version: nothing was answered or approved.
  const answer = document?.response
  const notesOnly = Boolean(answer && answer.comments.length > 0 && !answer.action && !answer.boxAction && Object.keys(answer.values).length === 0)
  // Answered and replaced cards fold to their title and answer; open ones show in full.
  const open = expanded ?? editable

  const respond = async (action?: string, boxAction?: string, boxNote?: string, comments: ArtifactComment[] = []) => {
    if (!document || !editable || sending) return
    setSending(true)
    try {
      const answered = await api.answer(threadId, document.name, { version: document.version, values: comments.length > 0 ? {} : values, comments, action, boxAction, boxNote })
      setDocument({ ...document, ...answered })
      window.dispatchEvent(new Event(ANSWERED))
      if (answered.response?.boxAction) window.dispatchEvent(new Event(SPACE_CHANGED))
    } catch (error) {
      toast.error(t('Could not send your answer'), { description: error instanceof Error ? t(error.message) : '' })
      if (boxAction) {
        const latest = await api.artifact(threadId, document.name, document.version).catch(() => null)
        if (latest) setDocument(latest)
      }
    } finally {
      setSending(false)
    }
  }

  const controls: Controls = {
    values,
    set: (name, value) => setValues((current) => ({ ...current, [name]: value })),
    editable,
    onAction: (value) => void respond(value),
    onSubmit: () => void respond(),
    sending,
  }

  // The translation can be marked up too: a reader works in their own language.
  const content = (
    <>
      {plain && (
        // A decision is taken on the original: the translation sits above it to help read it, never instead.
        <Translatable text={plain} className='mb-1'>
          {(shown) =>
            shown !== plain && (
              <div className='my-2 rounded-xl bg-sky-50 px-3 py-2 text-[13px] leading-relaxed whitespace-pre-wrap text-sky-950'>
                <p className='mb-1 text-[11px] font-medium text-sky-700'>{t('Translation · the original below is what counts')}</p>
                {shown}
              </div>
            )
          }
        </Translatable>
      )}
      {tree && <div className='artifact-body text-[14px] leading-relaxed text-neutral-800'>{[...tree.childNodes].map((child, index) => render(child, controls, String(index)))}</div>}
    </>
  )

  return (
    <div className='my-2.5 rounded-2xl border border-ink/[0.07] bg-surface/85 shadow-[0_1px_2px_rgba(0,0,0,0.04)]'>
      <button
        type='button'
        aria-expanded={open}
        onClick={() => setExpanded(!open)}
        className='flex w-full items-center gap-2.5 px-4 py-3 text-left'
      >
        <KindIcon size={16} className='shrink-0 text-[#0a7cff]' />
        <span className='min-w-0 flex-1'>
          <span className='block truncate text-[14px] font-semibold text-neutral-900'>
            <TranslatedText text={details.title} />
          </span>
          <span className='block text-[12px] text-neutral-500'>
            {t(KIND_LABEL[details.kind])} · v{details.version}
            {newest > details.version && ` · ${t('Replaced by v{{version}}', { version: newest })}`}
          </span>
        </span>
        {state === 'answered' && !notesOnly && <CheckCircle size={16} weight='fill' className='shrink-0 text-emerald-500' />}
        {editable && details.wait && (
          <span className='shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700'>
            {t('Waiting for an answer')}
          </span>
        )}
        <CaretDown size={14} className={`shrink-0 text-neutral-400 transition-transform duration-(--motion-collapse) ease-out ${open ? 'rotate-180' : ''}`} />
      </button>
      {document?.response && (
        <p className={`border-t border-ink/[0.05] last:rounded-b-[15px] px-4 py-2 text-[13px] ${notesOnly ? 'bg-[#0a7cff]/[0.05] text-neutral-700' : 'bg-emerald-50/60 text-emerald-800'}`}>
          {document.response.by && document.response.by.id !== meId
            ? t(notesOnly ? '{{name}} marked it up' : '{{name}} answered', { name: document.response.by.name })
            : t(notesOnly ? 'Your notes' : 'Your answer')}
          : {document.response.boxAction ? document.response.summary : <TranslatedText text={document.response.summary} />}
        </p>
      )}
      {open && (
        <div className='border-t border-ink/[0.05] px-4 pt-1 pb-4'>
          {failed && <p className='py-3 text-[13px] text-rose-600'>{t('Could not load this artifact.')}</p>}
          {!document && !failed && <p className='py-3 text-[13px] text-neutral-400'>{t('Loading…')}</p>}
          {editable && document && details.kind !== 'decision' ? (
            <Markup key={`${document.name}:${document.version}`} sending={sending} onSend={(notes) => void respond(undefined, undefined, undefined, notes)}>
              {content}
            </Markup>
          ) : (
            content
          )}
          {editable && document?.decision && (
            <DecisionActions
              key={`${threadId}:${document.name}:${document.version}`}
              decision={document.decision}
              sending={sending}
              take={(id, note) => void respond(undefined, id, note)}
            />
          )}
        </div>
      )}
    </div>
  )
}
