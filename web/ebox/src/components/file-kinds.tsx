import { Buildings, ChartBar, ClipboardText, File, FileAudio, FileDoc, FileImage, FilePdf, FilePpt, FileText, FileVideo, FileXls, Handshake, IdentificationCard, Receipt, Scroll, Tag, UserList } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { FileKind } from '../api'
import { monthWords } from './desk-visuals'

/** How each kind of document looks: the same tile in the folder, the detail, and anywhere it is cited. */
export const KINDS: Record<FileKind, { label: string; icon: Icon; tone: string }> = {
  cv: { label: 'CV', icon: UserList, tone: 'bg-violet-100 text-violet-700' },
  employee: { label: 'Employee', icon: IdentificationCard, tone: 'bg-sky-100 text-sky-700' },
  supplier: { label: 'Supplier', icon: Buildings, tone: 'bg-amber-100 text-amber-700' },
  contract: { label: 'Contract', icon: Handshake, tone: 'bg-violet-100 text-violet-700' },
  quote: { label: 'Quote', icon: Tag, tone: 'bg-amber-100 text-amber-700' },
  invoice: { label: 'Invoice', icon: Receipt, tone: 'bg-sky-100 text-sky-700' },
  policy: { label: 'Policy', icon: Scroll, tone: 'bg-emerald-100 text-emerald-700' },
  form: { label: 'Form', icon: ClipboardText, tone: 'bg-sky-100 text-sky-700' },
  report: { label: 'Report', icon: ChartBar, tone: 'bg-neutral-100 text-neutral-700' },
  other: { label: 'Document', icon: FileText, tone: 'bg-neutral-100 text-neutral-600' },
}

export function KindTile(props: { kind: FileKind | undefined; size?: 'md' | 'lg' }) {
  const kind = KINDS[props.kind ?? 'other']
  const Glyph = kind.icon
  return (
    <span className={`flex shrink-0 items-center justify-center ${kind.tone} ${props.size === 'lg' ? 'size-12 rounded-2xl' : 'size-10 rounded-xl'}`}>
      <Glyph size={props.size === 'lg' ? 24 : 20} weight='duotone' />
    </span>
  )
}

export type FileType = 'sheet' | 'document' | 'pdf' | 'image' | 'other'
export function fileType(name: string): FileType {
  if (/\.(xlsx?|xlsm|csv|tsv)$/i.test(name)) return 'sheet'
  if (/\.(docx?|rtf|odt)$/i.test(name)) return 'document'
  if (/\.pdf$/i.test(name)) return 'pdf'
  return /\.(png|jpe?g|webp|gif|heic|bmp|svg)$/i.test(name) ? 'image' : 'other'
}

const TYPE_LOOKS: Record<FileType, { icon: Icon; tone: string }> = {
  sheet: { icon: FileXls, tone: 'bg-emerald-100 text-emerald-700' },
  document: { icon: FileDoc, tone: 'bg-sky-100 text-sky-700' },
  pdf: { icon: FilePdf, tone: 'bg-rose-100 text-rose-700' },
  image: { icon: FileImage, tone: 'bg-violet-100 text-violet-700' },
  other: { icon: File, tone: 'bg-neutral-100 text-neutral-600' },
}

/** A file as people know it, by its type: green for Excel, blue for Word, red for PDF, and a picture as itself. */
export function TypeTile(props: { name: string; /** A picture's address, for its thumbnail. */ picture?: string; size?: 'md' | 'lg' }) {
  const [broken, setBroken] = useState(false)
  const type = fileType(props.name)
  const look = TYPE_LOOKS[type]
  const Glyph = /\.pptx?$/i.test(props.name) ? FilePpt : /\.(mp3|m4a|wav|ogg|aac)$/i.test(props.name) ? FileAudio : /\.(mp4|mov|webm)$/i.test(props.name) ? FileVideo : /\.(txt|md)$/i.test(props.name) ? FileText : look.icon
  const box = props.size === 'lg' ? 'size-12 rounded-2xl' : 'size-10 rounded-xl'
  if (props.picture && type === 'image' && !broken) return <img src={props.picture} alt='' loading='lazy' onError={() => setBroken(true)} className={`shrink-0 bg-ink/[0.05] object-cover ${box}`} />
  return (
    <span className={`flex shrink-0 items-center justify-center ${look.tone} ${box}`}>
      <Glyph size={props.size === 'lg' ? 26 : 22} weight='duotone' />
    </span>
  )
}

/** Folders Ebox keeps itself, in words; the ones people named keep their name. */
const FOLDERS: Record<string, string> = { knowledge: 'Documents and policies', payroll: 'Monthly payroll', CV: 'Résumés' }
export function folderWords(path: string, t: (key: string) => string, language: string): string {
  const [top = '', ...rest] = path.split('/')
  const inside = rest.map((part) => (top === 'payroll' && /^\d{4}-\d{2}$/.test(part) ? monthWords(part, language) : top === 'CV' && part === 'unsorted' ? t('Position to confirm') : part))
  return [FOLDERS[top] ? t(FOLDERS[top]) : top, ...inside].join(' › ')
}
export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

export const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
export const leaf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

const DAY = 24 * 60 * 60 * 1000
/** Days from today to a YYYY-MM-DD date in the reader's calendar: negative once it has passed. */
export function daysUntil(day: string): number {
  const [year, month, date] = day.split('-').map(Number)
  const now = new Date()
  return Math.round((Date.UTC(year!, month! - 1, date!) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY)
}

/** "in 18 days", colored by how close it is. */
export function Countdown(props: { day: string }) {
  const { t } = useTranslation()
  const days = daysUntil(props.day)
  const tone = days < 0 ? 'bg-neutral-100 text-neutral-500' : days <= 30 ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-sky-700'
  const label = days === 0 ? t('Today') : days > 0 ? t('in {{count}} days', { count: days }) : t('{{count}} days ago', { count: -days })
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${tone}`}>{label}</span>
}
