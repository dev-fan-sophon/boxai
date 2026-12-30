import { FileText, Prohibit, Question, X } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { BoxField, FieldValue, SpaceFile, WorkspaceMember } from '../api'
import { formatAmount, formatDay } from '../format'
import { useFunding } from '../funding'
import { useTranslated } from '../translation'
import { Avatar } from './avatar'
import { DateField, Picker } from './controls'
import { leaf } from './file-kinds'
import { TranslatedText } from './translatable'

/** A select option in the reader's words. */
export const optionLabel = (field: BoxField | undefined, value: string) => {
  const index = field?.options?.indexOf(value) ?? -1
  return index >= 0 ? (field?.option_labels?.[index] ?? value) : value
}

export const isMissing = (value: FieldValue | undefined): value is { missing: 'unknown' | 'na' } =>
  !!value && typeof value === 'object' && 'missing' in value
export const isPerson = (value: FieldValue | undefined): value is { id: number; name: string } =>
  !!value && typeof value === 'object' && 'id' in value
export const isFile = (value: FieldValue | undefined): value is { file: string; name: string } =>
  !!value && typeof value === 'object' && 'file' in value

/** A value as plain words, for diffs and compact rows. */
export function valueWords(field: BoxField | undefined, value: FieldValue | undefined, t: (key: string) => string): string | undefined {
  if (value === undefined || value === '') return undefined
  if (isMissing(value)) return value.missing === 'na' ? t('Not applicable') : t('Unknown')
  if (isPerson(value) || isFile(value)) return value.name
  if (typeof value === 'number') return formatAmount(value)
  if (field?.type === 'date') return formatDay(String(value))
  if (field?.type === 'select') return optionLabel(field, String(value))
  return String(value)
}

/** A value as plain words in a page: free text is read in the reader's language. */
export function FieldWords(props: { field: BoxField | undefined; value: FieldValue | undefined }) {
  const { t } = useTranslation()
  const words = valueWords(props.field, props.value, t)
  if (words === undefined) return <>—</>
  return props.field?.type === 'text' && typeof props.value === 'string' ? <TranslatedText text={words} /> : <>{words}</>
}

/** A value as a reader sees it: a person with their avatar, a file with its icon, unknown and n/a as quiet chips. */
export function ValueChip(props: { field: BoxField; value: FieldValue | undefined; onOpenFile?: (id: string) => void }) {
  const { t } = useTranslation()
  const { value, field } = props
  if (value === undefined || value === '') return <span className='text-neutral-400'>—</span>
  if (isMissing(value)) {
    const Glyph = value.missing === 'na' ? Prohibit : Question
    return (
      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium ${value.missing === 'na' ? 'bg-neutral-100 text-neutral-500' : 'bg-amber-50 text-amber-700'}`}>
        <Glyph size={12} weight='bold' />
        {value.missing === 'na' ? t('Not applicable') : t('Unknown')}
      </span>
    )
  }
  if (isPerson(value)) {
    return (
      <span className='inline-flex min-w-0 items-center gap-1.5'>
        <Avatar id={value.id} name={value.name} size='xs' ring={false} />
        <span className='truncate text-neutral-900'>{value.name}</span>
      </span>
    )
  }
  if (isFile(value)) {
    return (
      <button
        type='button'
        disabled={!props.onOpenFile}
        onClick={() => props.onOpenFile?.(value.file)}
        className='inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-lg bg-sky-50 px-2 py-0.5 text-[12px] font-medium text-sky-800 enabled:hover:bg-sky-100'
      >
        <FileText size={14} weight='duotone' className='shrink-0' />
        <span className='truncate'>{leaf(value.name)}</span>
      </button>
    )
  }
  if (field.type === 'select') return <span className='rounded-full bg-[#0a7cff]/10 px-2 py-0.5 text-[12px] font-medium text-[#0a62cc]'>{field.option_labels ? optionLabel(field, String(value)) : <TranslatedText text={String(value)} />}</span>
  if (typeof value === 'number') return <span className='font-medium text-neutral-900 tabular-nums'>{formatAmount(value)}</span>
  if (field.type === 'date') return <span className='text-neutral-900 tabular-nums'>{formatDay(String(value))}</span>
  return <span className='text-neutral-900'><TranslatedText text={String(value)} /></span>
}

const TEXT_FIELD =
  'min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 py-1 text-[13px] text-neutral-900 outline-none transition-colors placeholder:text-[#0a7cff]/70 hover:border-ink/[0.1] hover:bg-surface focus:border-[#0a7cff] focus:bg-surface focus:placeholder:text-neutral-300'
const MISSING = '__missing_unknown'
const NA = '__missing_na'

/**
 * Edits one field of any type. Text and numbers save on blur or Enter; a select, person, or file
 * saves on choice. Every type can also say \"unknown\" or \"not applicable\", which is never zero.
 */
export function FieldEditor(props: {
  field: BoxField
  value: FieldValue | undefined
  busy: boolean
  team: WorkspaceMember[]
  files: SpaceFile[]
  required?: boolean
  onSave: (value: unknown) => Promise<unknown>
  onOpenFile?: (id: string) => void
}) {
  const { t } = useTranslation()
  const { field, value } = props
  const plain = value === undefined || isMissing(value) || typeof value === 'object' ? '' : typeof value === 'number' ? formatAmount(value) : String(value)
  const [text, setText] = useState(plain)
  // Translate only the saved value, never a draft or the input submitted on blur.
  const hint = useTranslated(plain, field.type !== 'text' || text !== plain)
  const waiting = useFunding().problem !== null
  useEffect(() => setText(plain), [plain])
  const save = (next: unknown) => void props.onSave(next)
  const missingOptions = [
    { value: MISSING, label: <span className='text-amber-700'>{t('Unknown')}</span> },
    { value: NA, label: <span className='text-neutral-500'>{t('Not applicable')}</span> },
  ]
  const chosen = isMissing(value) ? (value.missing === 'na' ? NA : MISSING) : null
  const pick = (next: string | null, read: (id: string) => unknown) => {
    if (next === MISSING) return save({ missing: 'unknown' })
    if (next === NA) return save({ missing: 'na' })
    save(next ? read(next) : null)
  }
  const ring = props.required && (value === undefined || (isMissing(value) && value.missing === 'unknown')) ? 'ring-1 ring-amber-300' : ''

  if (field.type === 'select') {
    return (
      <Picker
        label={field.label}
        className={`w-full ${ring}`}
        disabled={props.busy}
        placeholder={t('Choose')}
        value={chosen ?? (typeof value === 'string' ? value : null)}
        onChange={(next) => pick(next, (id) => id)}
        options={[...(field.options ?? []).map((option) => ({ value: option, label: field.option_labels ? optionLabel(field, option) : <TranslatedText text={option} /> })), ...missingOptions]}
      />
    )
  }
  if (field.type === 'person') {
    return (
      <Picker
        label={field.label}
        className={`w-full ${ring}`}
        disabled={props.busy}
        placeholder={t('Choose a person')}
        value={chosen ?? (isPerson(value) ? String(value.id) : null)}
        onChange={(next) =>
          pick(next, (id) => {
            const member = props.team.find((item) => String(item.user_id) === id)
            return { id: Number(id), name: member?.display_name || member?.username || id }
          })
        }
        options={[
          ...props.team.map((member) => ({
            value: String(member.user_id),
            label: (
              <span className='flex items-center gap-1.5'>
                <Avatar id={member.user_id} name={member.display_name || member.username} size='xs' ring={false} />
                {member.display_name || member.username}
              </span>
            ),
          })),
          ...missingOptions,
        ]}
      />
    )
  }
  if (field.type === 'file') {
    const active = props.files.filter((file) => file.state === 'active')
    return (
      <div className='flex items-center gap-1'>
      <Picker
        label={field.label}
        className={`w-full ${ring}`}
        disabled={props.busy}
        placeholder={t('Attach a file from the folder')}
        value={chosen ?? (isFile(value) ? value.file : null)}
        onChange={(next) =>
          pick(next, (id) => {
            const file = props.files.find((item) => item.id === id)
            return { file: id, name: file?.path ?? id }
          })
        }
        options={[
          ...(isFile(value) && !active.some((file) => file.id === value.file) ? [{ value: value.file, label: leaf(value.name) }] : []),
          ...active.map((file) => ({
            value: file.id,
            label: (
              <span className='flex items-center gap-1.5'>
                <FileText size={14} weight='duotone' className='text-sky-600' />
                {leaf(file.path)}
              </span>
            ),
            hint: file.facts?.headline && <TranslatedText text={file.facts.headline} />,
          })),
          ...missingOptions,
        ]}
      />
      {isFile(value) && props.onOpenFile && (
        <button type='button' onClick={() => props.onOpenFile!(value.file)} className='t-press min-h-9 shrink-0 rounded-full px-3 text-[13px] font-medium text-[#0a7cff] hover:bg-[#0a7cff]/10'>
          {t('Open')}
        </button>
      )}
      </div>
    )
  }
  if (field.type === 'date') {
    return (
      <div className={`flex items-center gap-1 rounded-lg ${ring}`}>
        <DateField label={field.label} value={typeof value === 'string' ? value : ''} disabled={props.busy} onChange={(next) => next !== value && save(next || null)} />
        <MissingToggle value={value} busy={props.busy} onSave={save} />
      </div>
    )
  }
  const commit = () => {
    if (text.trim() === plain) return
    save(text.trim() === '' ? null : text.trim())
  }
  return (
    <div className={`flex flex-wrap items-center gap-1 rounded-lg ${ring}`}>
      {isMissing(value) ? (
        <button type='button' disabled={props.busy} onClick={() => save(null)} className='flex-1 text-left'>
          <ValueChip field={field} value={value} />
        </button>
      ) : field.type === 'number' ? (
        <input
          type='text'
          aria-label={field.label}
          inputMode='decimal'
          className={`${TEXT_FIELD} tabular-nums`}
          placeholder={t('Add')}
          value={text}
          disabled={props.busy}
          onChange={(event) => setText(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => event.key === 'Enter' && commit()}
        />
      ) : (
        // A name or a note can be longer than the column: it wraps onto more lines, never clips.
        <textarea
          rows={1}
          aria-label={field.label}
          className={`${TEXT_FIELD} field-sizing-content block resize-none leading-5 [overflow-wrap:anywhere]`}
          placeholder={t('Add')}
          value={text}
          disabled={props.busy}
          onChange={(event) => setText(event.target.value.replace(/\n/g, ' '))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            commit()
          }}
        />
      )}
      <MissingToggle value={value} busy={props.busy} onSave={save} />
      {hint.translated && <span className='basis-full px-2 text-[12px] break-words text-neutral-500'>{hint.text}</span>}
      {hint.failed && !waiting && <button type='button' className='basis-full px-2 text-left text-[12px] text-amber-600' onClick={hint.retry}>{t('Could not translate. Retry')}</button>}
    </div>
  )
}

/** A small menu beside a field: mark it unknown or not applicable, so an empty field is never read as zero. */
function MissingToggle(props: { value: FieldValue | undefined; busy: boolean; onSave: (value: unknown) => void }) {
  const { t } = useTranslation()
  if (props.value !== undefined && !isMissing(props.value)) return null
  const next = !isMissing(props.value) ? 'unknown' : props.value.missing === 'unknown' ? 'na' : null
  return (
    <button
      type='button'
      disabled={props.busy}
      title={next === 'unknown' ? t('Mark unknown') : next === 'na' ? t('Mark not applicable') : t('Clear')}
      aria-label={next === 'unknown' ? t('Mark unknown') : next === 'na' ? t('Mark not applicable') : t('Clear')}
      onClick={() => props.onSave(next ? { missing: next } : null)}
      className='flex size-6 shrink-0 items-center justify-center rounded-full text-neutral-400 t-press t-press--icon hover:bg-ink/[0.06] hover:text-neutral-700'
    >
      {next === 'na' ? <Prohibit size={14} /> : next === null ? <X size={13} /> : <Question size={14} />}
    </button>
  )
}
