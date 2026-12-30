import {
  ArrowSquareOut,
  Calculator,
  CalendarDots,
  GraduationCap,
  IdentificationBadge,
  MagicWand,
  Money,
  Repeat,
  Scales,
  Table,
  Translate,
  TrendUp,
  Link,
  Bell,
  Brain,
  ChatCircleText,
  Users,
  Paperclip,
  PaperPlaneTilt,
  Prohibit,
  Car,
  ArrowUUpLeft,
  Receipt,
  ClipboardText,
  Question,
  CaretRight,
  CheckCircle,
  Desktop,
  Factory,
  CircleNotch,
  FileText,
  FilmSlate,
  Globe,
  ImageSquare,
  Folder,
  FolderSimplePlus,
  PencilSimpleLine,
  Kanban,
  Lightbulb,
  MagnifyingGlass,
  Sparkle,
  WarningCircle,
  Waveform,
  Plugs,
  Wrench,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { motion } from 'motion/react'
import { createContext, Fragment, useContext, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { api, assetUrl, attachmentUrl } from '../api'
import { SPACE_CHANGED } from './box'
import { DISTANCE, MOTION, ease, reduced } from '../motion'
import { ProblemNote } from './problem'
import { toast } from './liquid-glass/glass-toast'
import { nameColor } from './name-color'
import { Translatable, TranslatedText } from './translatable'
import type {
  ChatMessage,
  AnswerEntryData,
  ArtifactDetails,
  AssistantMessage,
  Entry,
  UserEntryData,
  Live,
  LiveTool,
  Problem,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
  WithdrawnFile,
} from '../api'
import { openFile } from '../open-file'
import { ArtifactCard } from './artifact'
import { FileEditCard, FoundFiles } from './file-cards'
import type { FoundFile } from './file-cards'
import { leaf, TypeTile } from './file-kinds'
import { Markdown, withoutStrayMarkup } from './markdown'
import { MemoryOfferCard } from './memory'
import { StartedCard } from './started-card'
import type { Started } from './started-card'
import { SaveTemplate } from './picture-templates'

type Asset = { asset_id: number; url: string; name?: string; mime?: string; label?: string; look?: string }
type Source = { url: string; title: string; domain: string }

const TOOLS: Record<string, { icon: Icon; running: string; done: string; failed: string; arg: string }> = {
  read_artifact: { icon: FileText, running: 'Reading an artifact', done: 'Read an artifact', failed: 'Could not read the artifact', arg: 'name' },
  list_artifacts: { icon: FileText, running: 'Listing artifacts', done: 'Listed artifacts', failed: 'Could not list artifacts', arg: 'name' },
  notify_user: { icon: Bell, running: 'Notifying you', done: 'Sent you a notification', failed: 'Notification not sent', arg: 'message' },
  publish_artifact: { icon: FileText, running: 'Writing an artifact', done: 'Wrote an artifact', failed: 'Could not publish the artifact', arg: 'title' },
  ask_user: { icon: Question, running: 'Asking you', done: 'Asked you', failed: 'Could not ask', arg: 'prompt' },
  fetch_url: { icon: Link, running: 'Reading a web page', done: 'Read a web page', failed: 'Could not read the page', arg: 'urls' },
  web_search: { icon: Globe, running: 'Searching the web', done: 'Searched the web', failed: 'Web search failed', arg: 'query' },
  // What pictures, videos and files are made from is written for the model: their cards show the result, not the request.
  generate_image: { icon: ImageSquare, running: 'Creating an image', done: 'Created an image', failed: 'Image creation failed', arg: '' },
  generate_video: { icon: FilmSlate, running: 'Creating a video', done: 'Created a video', failed: 'Video creation failed', arg: '' },
  edit_image: { icon: MagicWand, running: 'Changing the picture', done: 'Changed the picture', failed: 'Could not change the picture', arg: '' },
  id_photo: { icon: IdentificationBadge, running: 'Making the ID photo', done: 'Made the ID photo', failed: 'Could not make the ID photo', arg: 'size' },
  generate_document: { icon: FileText, running: 'Building a file', done: 'Built a file', failed: 'File creation failed', arg: '' },
  list_files: { icon: Folder, running: 'Looking through the files', done: 'Looked through the files', failed: 'Could not list the files', arg: 'folder' },
  search_files: { icon: MagnifyingGlass, running: 'Searching the files', done: 'Searched the files', failed: 'File search failed', arg: 'query' },
  read_file: { icon: FileText, running: 'Reading a file', done: 'Read a file', failed: 'Could not read the file', arg: 'path' },
  propose_supersede: { icon: FileText, running: 'Proposing a newer document', done: 'Proposed a newer document', failed: 'Could not propose it', arg: 'new_path' },
  get_task: { icon: Kanban, running: 'Checking the task', done: 'Checked the task', failed: 'Could not read the task', arg: '' },
  list_tasks: { icon: Kanban, running: 'Checking the Box', done: 'Checked the Box', failed: 'Could not read the Box', arg: '' },
  list_my_tasks: { icon: Kanban, running: 'Checking your desks', done: 'Checked your desks', failed: 'Could not check your desks', arg: '' },
  transcribe_audio: { icon: Waveform, running: 'Listening to the recording', done: 'Listened to the recording', failed: 'Could not hear the recording', arg: '' },
  computer_status: { icon: Desktop, running: 'Checking your computer', done: 'Checked your computer', failed: 'Could not check your computer', arg: '' },
  read_box: { icon: Kanban, running: 'Reading how the Box works', done: 'Read how the Box works', failed: 'Could not read the Box', arg: '' },
  suggest_task_change: { icon: Sparkle, running: 'Suggesting a change', done: 'Suggested a change for a person to accept', failed: 'Could not suggest it', arg: 'reason' },
  draft_task: { icon: Sparkle, running: 'Drafting a task', done: 'Drafted a task for a person to keep', failed: 'Could not draft it', arg: 'title' },
  draft_box: { icon: Kanban, running: 'Drafting a change to the Box', done: 'Drafted a Box change for a manager', failed: 'Could not draft it', arg: 'note' },
  prepare_request: { icon: ClipboardText, running: 'Filling in the request', done: 'Filled in the request', failed: 'Could not fill in the request', arg: '' },
  submit_request: { icon: PaperPlaneTilt, running: 'Submitting it', done: 'Submitted it', failed: 'Could not submit it', arg: '' },
  request_expense: { icon: Receipt, running: 'Filing the expense claim', done: 'Read the expense claim', failed: 'Could not file the expense claim', arg: 'what' },
  request_vehicle: { icon: Car, running: 'Asking for a car', done: 'Read the car request', failed: 'Could not ask for a car', arg: 'to' },
  withdraw_file: { icon: ArrowUUpLeft, running: 'Taking the file back', done: 'Took the file back', failed: 'Could not take the file back', arg: 'name' },
  request_leave: { icon: CalendarDots, running: 'Filing the leave request', done: 'Filed the leave request', failed: 'Could not file the leave request', arg: '' },
  leave_days: { icon: CalendarDots, running: 'Counting leave', done: 'Counted leave', failed: 'Could not count leave', arg: 'name' },
  import_records: { icon: Table, running: 'Reading the sheet', done: 'Read the sheet for a manager to confirm', failed: 'Could not read the sheet', arg: 'path' },
  propose_file_edit: { icon: PencilSimpleLine, running: 'Preparing the changes', done: 'Prepared changes to a file', failed: 'Could not prepare the changes', arg: '' },
  propose_team_file_edit: { icon: PencilSimpleLine, running: 'Preparing the changes', done: 'Prepared changes to a file', failed: 'Could not prepare the changes', arg: '' },
  find_team_files: { icon: MagnifyingGlass, running: 'Looking for the file on your desks', done: 'Looked for the file on your desks', failed: 'Could not search your desks', arg: 'query' },
  read_team_file: { icon: FileText, running: 'Reading a file', done: 'Read a file', failed: 'Could not read the file', arg: 'path' },
  propose_filing: { icon: FolderSimplePlus, running: 'Finding the right desk', done: 'Offered to move this to a desk', failed: 'Could not offer a desk', arg: 'desk' },
  repeat_task: { icon: Repeat, running: 'Setting up repeating work', done: 'Proposed repeating work', failed: 'Could not set up repeating work', arg: 'title' },
  training_progress: { icon: GraduationCap, running: 'Checking who finished', done: 'Checked who finished', failed: 'Could not check the course', arg: '' },
  workforce_forecast: { icon: TrendUp, running: 'Working out headcount', done: 'Worked out headcount', failed: 'Could not work out headcount', arg: '' },
  production_plan: { icon: Factory, running: 'Reading the production plan', done: 'Read the production plan', failed: 'Could not read the production plan', arg: '' },
  try_rush_order: { icon: Factory, running: 'Trying the rush order', done: 'Tried the rush order', failed: 'Could not try the rush order', arg: 'customer' },
  import_production_lists: { icon: Table, running: 'Reading the lists', done: 'Took the lists into the plan', failed: 'Could not read the lists', arg: 'path' },
  answer_production_question: { icon: Factory, running: 'Keeping the answer', done: 'Kept the answer for the plan', failed: 'Could not keep the answer', arg: '' },
  labor_law_search: { icon: Scales, running: 'Searching the law', done: 'Searched the law', failed: 'Could not search the law', arg: 'query' },
  labor_law_article: { icon: Scales, running: 'Reading the article of law', done: 'Read the article of law', failed: 'Could not read the article of law', arg: '' },
  vn_payroll_calc: { icon: Calculator, running: 'Calculating pay', done: 'Calculated pay', failed: 'Could not calculate pay', arg: '' },
  payroll_import: { icon: Money, running: 'Reading the payroll', done: 'Read the payroll', failed: 'Could not read the payroll', arg: '' },
  payroll_import_confirm: { icon: Money, running: 'Saving the payroll', done: 'Saved the payroll', failed: 'Could not save the payroll', arg: '' },
  payroll_check: { icon: Money, running: 'Checking the payroll', done: 'Checked the payroll', failed: 'Could not check the payroll', arg: '' },
  list_records: { icon: Table, running: 'Looking through the records', done: 'Looked through the records', failed: 'Could not read the records', arg: '' },
  get_record: { icon: Table, running: 'Reading a record', done: 'Read a record', failed: 'Could not read the record', arg: '' },
  propose_record: { icon: Table, running: 'Preparing a record', done: 'Prepared a record to confirm', failed: 'Could not prepare the record', arg: '' },
  link_record: { icon: Table, running: 'Linking a record', done: 'Linked a record', failed: 'Could not link the record', arg: '' },
  list_projects: { icon: Folder, running: 'Looking through the projects', done: 'Looked through the projects', failed: 'Could not read the projects', arg: '' },
  create_projects: { icon: Folder, running: 'Setting them up', done: 'Set them up', failed: 'Could not set them up', arg: '' },
  add_project_tasks: { icon: Folder, running: 'Adding the tasks', done: 'Added the tasks', failed: 'Could not add the tasks', arg: '' },
  offer_to_remember: { icon: Brain, running: 'Noting how you want it', done: 'Asked whether to remember it', failed: 'Could not note it', arg: '' },
  create_project: { icon: Folder, running: 'Creating a project', done: 'Created a project', failed: 'Could not create the project', arg: 'name' },
  save_translation: { icon: Translate, running: 'Saving the translation', done: 'Saved the translation', failed: 'Could not save the translation', arg: '' },
  computer: { icon: Desktop, running: 'Using your computer', done: 'Used your computer', failed: 'Could not use your computer', arg: '' },
  propose_knowledge: { icon: Lightbulb, running: 'Writing down how it was handled', done: 'Proposed a note for a manager', failed: 'Could not propose it', arg: 'name' },
}

/** Every tool of a system the team connected: its own name says nothing to the reader, the system's does. */
const CONNECTED_TOOL = { icon: Plugs, running: 'Looking in a connected system', done: 'Looked in a connected system', failed: 'Could not read the connected system', arg: '' }

const ARTIFACT_TOOLS = new Set(['publish_artifact', 'ask_user'])

/** The open thread and a counter that changes with its transcript, for artifact cards. */
const ThreadContext = createContext<{ id: string; revision: number; meId?: number; withdrawn: Map<string, WithdrawnFile>; manager: boolean; readOnly: boolean } | null>(null)
const useThreadId = () => useContext(ThreadContext)?.id
const useRevision = () => useContext(ThreadContext)?.revision ?? 0

/** A URL with its percent-encoding decoded, for display: H%E1%BB%99i_An reads as Hội_An. */
function readableUrl(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

/** A tool error as the harness reports it to the model, without its framing. */
function toolError(result: ToolResultMessage): string {
  return result.content
    .map((part) => ('text' in part ? part.text : ''))
    .join(' ')
    .replace(/<\/?harness>/g, '')
    .replace(/\[error\]/g, '')
    .trim()
}

function userText(message: UserMessage): string {
  if (typeof message.content === 'string') return message.content
  return message.content.map((part) => ('text' in part ? part.text : '')).join('')
}

function assetsOf(details: unknown): Asset[] {
  const assets = (details as { assets?: unknown } | undefined)?.assets
  return Array.isArray(assets) ? (assets as Asset[]) : []
}

function sourcesOf(details: unknown): Source[] {
  const sources = (details as { sources?: unknown } | undefined)?.sources
  return Array.isArray(sources) ? (sources as Source[]) : []
}

function ToolCard({
  call,
  result,
  live,
  active,
}: {
  call: ToolCallPart
  result?: ToolResultMessage
  live?: LiveTool
  active: boolean
}) {
  const { t } = useTranslation()
  const threadId = useThreadId()
  const revision = useRevision()
  const meId = useContext(ThreadContext)?.meId
  const artifact = (result?.isError ? undefined : (result?.details as ArtifactDetails | undefined))
  if (ARTIFACT_TOOLS.has(call.name) && artifact?.name && threadId) {
    return <ArtifactCard threadId={threadId} details={artifact} revision={revision} meId={meId} />
  }
  const tool = TOOLS[call.name] ?? (call.name.startsWith('mcp_') ? CONNECTED_TOOL : undefined)
  const ToolIcon = tool?.icon ?? Wrench
  const raw = tool === CONNECTED_TOOL ? (result?.details as { system?: string } | undefined)?.system : tool?.arg ? call.arguments[tool.arg] : undefined
  const argument = Array.isArray(raw) ? raw.map((url) => readableUrl(String(url))).join(', ') : raw
  const failed = result?.isError === true
  const running = !result && active
  const interrupted = !result && !active
  let title = call.name
  if (tool) title = t(result ? tool.done : tool.running)
  if (failed) title = tool ? t(tool.failed) : t('Tool failed: {{name}}', { name: call.name })
  if (interrupted) title = t('Interrupted: {{name}}', { name: call.name })
  const details = result?.details ?? live?.details
  const assets = assetsOf(details)
  const sources = sourcesOf(details)
  const errorText = failed ? toolError(result) : ''
  const { file_edit: fileEdit, files: found, memory_offer: offer, started } = (failed ? {} : ((details ?? {}) as { file_edit?: { id: string; space_id: string }; files?: FoundFile[]; memory_offer?: string; started?: Started }))
  const readOnly = useContext(ThreadContext)?.readOnly ?? false

  if (offer) return <MemoryOfferCard id={offer} />

  return (
    <div className='my-2 rounded-2xl border border-ink/[0.06] bg-surface/70 px-3.5 py-2.5'>
      <div className='flex items-center gap-2 text-[13px] text-neutral-600'>
        <ToolIcon size={16} className='shrink-0' />
        <span className={`shrink-0 font-medium whitespace-nowrap text-neutral-800 ${running ? 't-shimmer' : ''}`}>{title}</span>
        {typeof argument === 'string' && (
          <span className='min-w-0 truncate text-neutral-500'>
            · {tool && ['message', 'title', 'prompt', 'reason', 'note', 'desk'].includes(tool.arg) ? <TranslatedText text={argument} /> : tool?.arg === 'path' ? leaf(argument) : argument}
          </span>
        )}
        <span className='ml-auto shrink-0'>
          {running && <CircleNotch size={14} className='t-spinner animate-spin text-neutral-400' />}
          {result && !failed && <CheckCircle size={14} weight='fill' className='text-emerald-500' />}
          {failed && <WarningCircle size={14} weight='fill' className='text-rose-500' />}
        </span>
      </div>
      {errorText && <p className='mt-1.5 text-[13px] text-rose-600'><TranslatedText text={t(errorText)} /></p>}
      {sources.length > 0 && (
        <div className='mt-2 flex flex-wrap gap-1.5'>
          {sources.slice(0, 8).map((source) => (
            <a
              key={source.url}
              href={source.url}
              target='_blank'
              rel='noopener noreferrer'
              title={source.title}
              className='inline-flex max-w-56 items-center gap-1 rounded-full bg-ink/[0.04] px-2.5 py-1 text-[12px] text-neutral-600 hover:bg-ink/[0.07]'
            >
              <span className='truncate'>{source.domain}</span>
              <ArrowSquareOut size={12} className='shrink-0' />
            </a>
          ))}
        </div>
      )}
      {found && found.length > 0 && found[0]!.file_id && <FoundFiles files={found} />}
      {started && <StartedCard started={started} />}
      {fileEdit && <FileEditCard space={fileEdit.space_id} edit={fileEdit.id} readOnly={readOnly} />}
      {assets.length > 0 && (
        <div className={`mt-2.5 grid gap-2 ${assets.length > 2 ? 'grid-cols-2 sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          {assets.map((asset) => {
            // Through Ebox, so everyone in the task opens it, not only the person whose run made it.
            const url = threadId ? assetUrl(threadId, asset.asset_id) : asset.url
            if (asset.mime?.startsWith('image/') || call.name === 'generate_image') {
              return (
                <div key={asset.asset_id} className='grid justify-items-start gap-1'>
                  <a href={url} target='_blank' rel='noopener noreferrer' className='w-full'>
                    <img src={url} alt={asset.name ?? ''} className='w-full rounded-xl bg-ink/5' />
                  </a>
                  {(asset.label || asset.look) && (
                    <p className='line-clamp-2 px-0.5 text-[13px] font-medium text-neutral-800'>
                      <TranslatedText text={asset.label || asset.look!} />
                    </p>
                  )}
                  {call.name === 'generate_image' && threadId && typeof call.arguments.prompt === 'string' && <SaveTemplate threadId={threadId} assetId={asset.asset_id} prompt={asset.look ? `${call.arguments.prompt}\n\nLook: ${asset.look}` : call.arguments.prompt} />}
                </div>
              )
            }
            if (asset.mime?.startsWith('video/') || call.name === 'generate_video') {
              return (
                <video key={asset.asset_id} src={url} controls playsInline className='w-full rounded-xl bg-black' />
              )
            }
            return (
              <button
                key={asset.asset_id}
                type='button'
                disabled={!threadId}
                onClick={() => openFile({ asset: asset.asset_id, thread: threadId!, name: asset.name ?? t('Document'), mime: asset.mime })}
                className='t-hover flex items-center gap-2.5 rounded-xl bg-ink/[0.04] p-2 text-left text-[14px] font-medium text-neutral-800 hover:bg-ink/[0.07]'
              >
                <TypeTile name={asset.name ?? ''} />
                <span className='min-w-0 flex-1 truncate'>{asset.name ?? t('Document')}</span>
                <CaretRight size={12} className='shrink-0 text-neutral-400' />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function Thinking({ text, active }: { text: string; active: boolean }) {
  const { t } = useTranslation()
  return (
    <details className='group my-1.5 text-[13px] text-neutral-500'>
      <summary className='flex cursor-pointer list-none items-center gap-1 select-none'>
        <CaretRight size={12} className='transition-transform duration-(--motion-collapse) ease-out group-open:rotate-90' />
        {active ? <span className='t-shimmer'>{t('Thinking…')}</span> : t('Thought process')}
      </summary>
      <p className='mt-1.5 border-l-2 border-ink/[0.08] pl-3 whitespace-pre-wrap'>{text}</p>
    </details>
  )
}

/** A turn that did not go through: why, and, when nothing came after it, a way to run it again. */
function FailedTurn({ problem, last }: { problem: Problem; last: boolean }) {
  const { t } = useTranslation()
  const thread = useContext(ThreadContext)?.id
  const [busy, setBusy] = useState(false)
  const again = async () => {
    if (!thread) return
    setBusy(true)
    try {
      await api.retry(thread)
    } catch (error) {
      toast.error(t(error instanceof Error ? error.message : String(error)))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className='my-2'>
      <ProblemNote what={t('Ebox could not answer')} problem={problem} busy={busy} onRetry={last && thread ? () => void again() : undefined} />
    </div>
  )
}

function Assistant({
  message,
  results,
  live,
  streaming,
  last = false,
}: {
  message: AssistantMessage
  results: Map<string, ToolResultMessage>
  live: Map<string, LiveTool>
  /** The answer is still being written, or its run is still going. */
  streaming: boolean
  /** Nothing came after it and nothing is running. */
  last?: boolean
}) {
  const { t } = useTranslation()
  return (
    <div className='min-w-0'>
      {message.content.map((part, index) => {
        if (part.type === 'thinking') {
          if (!part.thinking.trim()) return null
          const writing = streaming && message.stopReason === 'pending' && index === message.content.length - 1
          return <Thinking key={index} text={part.thinking} active={writing} />
        }
        if (part.type === 'text') {
          if (!part.text) return null
          // A finished answer reads in each reader's language; one still being written stays as it comes.
          const done = !(streaming && message.stopReason === 'pending')
          return (
            <Translatable key={index} text={withoutStrayMarkup(part.text)} skip={!done}>
              {(shown) => <Markdown text={shown} />}
            </Translatable>
          )
        }
        return (
          <ToolCard
            key={part.id}
            call={part}
            result={results.get(part.id)}
            live={live.get(part.id)}
            active={streaming || live.has(part.id)}
          />
        )
      })}
      {message.stopReason === 'error' && <FailedTurn problem={message.problem ?? 'failed'} last={last} />}
      {message.stopReason === 'aborted' && (
        <p className='my-1 text-[13px] text-neutral-400'>{t('Stopped')}</p>
      )}
    </div>
  )
}

/** Text with its @mentions in bold. */
function Mentions({ text }: { text: string }) {
  return text.split(/(@[^\s@.,!?;:]+)/).map((part, index) => (index % 2 === 1 ? <strong key={index}>{part}</strong> : part))
}

const SPACE_ROLE_LABELS: Record<string, string> = { manager: 'Manager', member: 'Member', viewer: 'Viewer' }

type Bubble = {
  text: string
  attachments: { id: string; name: string; mime: string }[]
  /** Someone else's message in a Space: shown on the left with their colored name. */
  from?: { id: number; name: string; badge?: string }
  /** Chat between people, in the color of whom it is for; messages to the agent are solid blue. */
  chat?: { to: { id: number; name: string }[]; handOver?: () => void }
}

/** A file in a message, with the way to take it back for whoever sent it and the desk's managers. */
function SentFile({ file, mine }: { file: Bubble['attachments'][number]; mine: boolean }) {
  const { t } = useTranslation()
  const context = useContext(ThreadContext)
  // The first press asks, the second takes it back.
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const thread = context?.id
  const gone = context?.withdrawn.get(file.id)
  if (gone) {
    const body = (
      <>
        <Prohibit size={14} className='shrink-0' />
        <span className='truncate line-through decoration-neutral-400'>{file.name}</span>
        <span className='shrink-0 font-medium'>{gone.voided ? t('Void') : t('Taken back')}</span>
      </>
    )
    const look = 'flex max-w-72 items-center gap-1.5 rounded-2xl border border-dashed border-ink/[0.15] px-3 py-2 text-[13px] text-neutral-500'
    return gone.voided ? (
      <button type='button' onClick={() => openFile({ upload: file.id, thread, name: file.name, mime: file.mime })} title={t('A decision already used it, so its record stays. Ebox no longer uses it.')} className={look}>
        {body}
      </button>
    ) : (
      <span title={t('{{name}} took it back', { name: gone.by })} className={look}>
        {body}
      </span>
    )
  }
  const takeBack = async () => {
    setBusy(true)
    try {
      const taken = await api.withdraw(thread!, file.id)
      toast.success(taken.voided ? t('Marked void: a decision already used it.') : t('Taken back. Ebox no longer uses it.'))
      window.dispatchEvent(new Event(SPACE_CHANGED))
    } catch (error) {
      toast.error(t(error instanceof Error ? error.message : String(error)))
    } finally {
      setBusy(false)
      setAsking(false)
    }
  }
  const image = file.mime.startsWith('image/')
  const allowed = thread && !context.readOnly && (mine || context.manager)
  return (
    <span className={`group/file flex items-center gap-1 ${mine ? 'flex-row-reverse' : ''}`} onMouseLeave={() => !busy && setAsking(false)}>
      <button
        type='button'
        onClick={() => openFile({ upload: file.id, thread, name: file.name, mime: file.mime })}
        className={image ? '' : 'flex max-w-60 min-w-0 items-center gap-1.5 rounded-2xl border border-ink/[0.07] bg-surface/80 px-3 py-2 text-[13px] text-neutral-700'}
      >
        {image ? (
          <img src={attachmentUrl(file.id, thread)} alt={file.name} className='size-28 rounded-2xl bg-ink/5 object-cover' />
        ) : (
          <>
            <Paperclip size={14} className='shrink-0' />
            <span className='truncate'>{file.name}</span>
          </>
        )}
      </button>
      {allowed && (
        <button
          type='button'
          disabled={busy}
          aria-label={t('Take back {{name}}', { name: file.name })}
          title={t('Take this file back')}
          onClick={() => (asking ? void takeBack() : setAsking(true))}
          onBlur={() => !busy && setAsking(false)}
          className={`t-press flex min-h-8 min-w-8 shrink-0 items-center justify-center gap-1 rounded-full text-[12px] font-medium focus-visible:opacity-100 ${asking ? 'bg-rose-50 px-2.5 text-rose-700' : 'text-neutral-400 hover:bg-ink/[0.05] hover:text-neutral-800 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/file:opacity-100'}`}
        >
          {busy ? <CircleNotch size={14} className='t-spinner animate-spin' /> : <ArrowUUpLeft size={14} weight='bold' />}
          {asking && t('Take it back?')}
        </button>
      )}
    </span>
  )
}

/** One person's message: the viewer's on the right, everyone else's on the left under their name. */
function UserBubble({ text, attachments, from, chat }: Bubble) {
  const { t } = useTranslation()
  const mine = !from
  const tone = mine
    ? chat
      ? 'rounded-br-lg bg-ink/[0.05] text-neutral-900'
      : 'rounded-br-lg bg-[#0a7cff] text-white'
    : chat
      ? 'rounded-bl-lg border border-ink/[0.06] bg-surface text-neutral-900'
      : 'rounded-bl-lg bg-neutral-800 text-surface'
  return (
    <div className={`flex flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}>
      {from && (
        <span className='px-1 text-[12px]'>
          <span className='font-semibold' style={{ color: nameColor(from.id) }}>
            {from.name}
          </span>
          {from.badge && (
            <span className='ml-1.5 text-neutral-400'>
              {from.badge.split(' · ').map((part, index) => (
                <Fragment key={index}>
                  {index > 0 && ' · '}
                  {SPACE_ROLE_LABELS[part] ? t(SPACE_ROLE_LABELS[part]) : <TranslatedText text={part} />}
                </Fragment>
              ))}
            </span>
          )}
        </span>
      )}
      {attachments.length > 0 && (
        <div className={`flex max-w-[85%] flex-wrap gap-1.5 ${mine ? 'justify-end' : ''}`}>
          {attachments.map((attachment) => (
            <SentFile key={attachment.id} file={attachment} mine={mine} />
          ))}
        </div>
      )}
      {text && (
        <Translatable text={text} skip={mine}>
          {(shown) => (
            <div
              className={`max-w-[85%] rounded-3xl px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap ${tone}`}
              // Two hex digits of alpha tint both the light and the dark background.
              style={mine && chat?.to[0] ? { background: `${nameColor(chat.to[0].id)}1f` } : undefined}
            >
              <Mentions text={shown} />
            </div>
          )}
        </Translatable>
      )}
      {chat && (
        <span className='flex items-center gap-1.5 px-1 text-[12px] text-neutral-500'>
          <Users size={13} className='shrink-0' />
          {chat.to.length > 0 ? t('To {{names}}', { names: chat.to.map((person) => person.name).join(', ') }) : t('Team message')}
          {chat.handOver && (
            <button type='button' onClick={chat.handOver} className='t-press -my-1 min-h-7 rounded-full px-2 font-medium text-[#0a7cff] hover:bg-[#0a7cff]/10'>
              {t('Ask Ebox to reply')}
            </button>
          )}
        </span>
      )}
    </div>
  )
}

export function Transcript({
  threadId,
  entries,
  live,
  chat = [],
  people = [],
  onHandOver,
  withdrawn = [],
  manager = false,
  readOnly = false,
  me,
}: {
  threadId: string
  entries: Entry[]
  live: Live
  /** In a Space: what people said to each other, placed between the agent's entries. */
  chat?: ChatMessage[]
  /** In a Space: the viewer's colleagues, to name whom chat is for. */
  people?: { id: number; name: string }[]
  /** Passes the viewer's own chat, which Ebox did not answer, on to Ebox; absent when they cannot write here. */
  onHandOver?: (message: ChatMessage) => void
  /** Files taken back here. */
  withdrawn?: WithdrawnFile[]
  /** Whether the viewer manages the desk, so may take back anyone's file. */
  manager?: boolean
  readOnly?: boolean
  me?: { id: number; username: string }
}) {
  const { t } = useTranslation()
  const results = new Map<string, ToolResultMessage>()
  for (const entry of entries) {
    const message = entry.model?.[0]
    if (message?.role === 'toolResult') results.set(message.toolCallId, message)
  }
  const liveTools = new Map((live.tools ?? []).map((tool) => [tool.callId, tool]))
  const partial = live.generation?.message
  const running = Boolean(live.run)

  const revision = (entries.at(-1)?.id ?? 0) * 2 + (running ? 1 : 0)
  let next = 0

  // History on screen when the thread opened, and chat in the first batch to arrive, stays still;
  // only what is said afterwards enters like a list row (rule 9).
  const [opened] = useState(() => entries.at(-1)?.id ?? 0)
  const [chatOpened, setChatOpened] = useState<number | null>(() => (chat.length > 0 ? chat[chat.length - 1].id : null))
  useEffect(() => {
    if (chatOpened === null && chat.length > 0) setChatOpened(chat[chat.length - 1].id)
  }, [chat, chatOpened])
  const quiet = reduced()
  const enter = (key: string, node: ReactNode) => (
    <motion.div
      key={key}
      initial={quiet ? { opacity: 0 } : { opacity: 0, y: DISTANCE.enter }}
      animate={{ opacity: 1, y: 0 }}
      transition={ease(MOTION.listEnter, quiet)}
    >
      {node}
    </motion.div>
  )

  const chatBubble = (message: ChatMessage, latest = false) => {
    const mine = message.user_id === me?.id
    const to = message.mentions.flatMap((id) => (id === me?.id ? [{ id, name: t('you') }] : people.filter((person) => person.id === id)))
    const bubble = (
      <UserBubble
        key={`chat-${message.id}`}
        chat={{ to, handOver: mine && latest && !running && onHandOver ? () => onHandOver(message) : undefined }}
        text={message.text}
        attachments={message.attachments}
        from={mine ? undefined : { id: message.user_id, name: message.author, badge: message.badge }}
      />
    )
    return chatOpened !== null && message.id > chatOpened ? enter(`chat-${message.id}`, bubble) : bubble
  }

  // A failed turn that was run again is told by what came of the retry, not kept as a second notice.
  const retried = new Set(
    entries.flatMap((entry, index) => {
      const message = entry.model?.[0]
      const next = entries[index + 1]?.model?.[0]
      return message?.role === 'assistant' && message.stopReason === 'error' && message.content.length === 0 && next?.role === 'assistant' ? [entry.id] : []
    })
  )

  // Likewise a tool call that failed and that the agent then made again: only its last attempt is told.
  const redone = new Set<string>()
  const failures = new Map<string, string[]>()
  for (const message of [...entries.map((entry) => entry.model?.[0]), partial]) {
    if (message?.role === 'user') failures.clear()
    if (message?.role !== 'assistant') continue
    const calls = message.content.filter((part) => part.type === 'toolCall')
    for (const call of calls) {
      failures.get(call.name)?.forEach((id) => redone.add(id))
      failures.delete(call.name)
    }
    // Added after the loop: calls made side by side are not attempts at the same thing.
    for (const call of calls) if (results.get(call.id)?.isError) failures.set(call.name, [...(failures.get(call.name) ?? []), call.id])
  }

  const entryNode = (entry: Entry) => {
    const message = entry.model?.[0]
    if (!message || retried.has(entry.id)) return null
    // The agent's own notes on earlier history, never something a person said.
    if (entry.kind === 'pi.compaction') return null
    if (entry.kind === 'boxai.withdrawn') {
      const file = entry.data as { name: string; by: string }
      return (
        <p className='text-center text-[12px] text-balance text-neutral-500 [overflow-wrap:anywhere]'>
          <ArrowUUpLeft size={13} className='mr-1 inline align-[-2px]' />
          {t('{{name}} took back {{file}}', { name: file.by, file: file.name })} · {t('Answers above may still rest on it.')}
        </p>
      )
    }
    if (entry.kind === 'boxai.answer') {
      const answer = entry.data as AnswerEntryData
      const mine = answer.author_id === undefined || answer.author_id === me?.id
      return (
        <div className={`flex flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}>
          {!mine && (
            <span className='px-1 text-[12px] font-semibold' style={{ color: nameColor(answer.author_id ?? 0) }}>
              {answer.author}
            </span>
          )}
          <div
            className={`flex max-w-[85%] min-w-0 items-start gap-2 rounded-3xl px-4 py-2.5 text-[15px] leading-relaxed break-words ${mine ? 'rounded-br-lg bg-[#0a7cff] text-white' : 'rounded-bl-lg bg-neutral-800 text-surface'}`}
          >
            <ChatCircleText size={16} className='mt-1 shrink-0 opacity-80' />
            <span className='min-w-0'>
              <span className='block truncate text-[12px] opacity-80'>
                <TranslatedText text={answer.title} />
              </span>
              <Translatable text={answer.summary} skip={mine} className='block text-white/80 hover:text-white'>
                {(shown) => shown}
              </Translatable>
            </span>
          </div>
        </div>
      )
    }
    if (entry.kind === 'boxai.user') {
      const data = entry.data as UserEntryData
      // Older messages carry only the author's name.
      const mine = data.author_id !== undefined ? data.author_id === me?.id : !data.author || data.author === me?.username
      const from = mine ? undefined : { id: data.author_id ?? 0, name: data.author ?? '', badge: data.badge }
      return <UserBubble text={data.text} attachments={data.attachments ?? []} from={from} />
    }
    if (message.role === 'user') return <UserBubble text={userText(message)} attachments={[]} />
    if (message.role === 'assistant') {
      const content = message.content.filter((part) => part.type !== 'toolCall' || !redone.has(part.id))
      if (content.length === 0 && message.content.length > 0 && message.stopReason !== 'error' && message.stopReason !== 'aborted') return null
      return <Assistant message={{ ...message, content }} results={results} live={liveTools} streaming={running} last={!running && entry.id === entries.at(-1)?.id} />
    }
    return null
  }

  return (
    <ThreadContext.Provider value={{ id: threadId, revision, meId: me?.id, withdrawn: new Map(withdrawn.map((file) => [file.id, file])), manager, readOnly }}>
    <div className='flex flex-col gap-5'>
      {entries.map((entry) => {
        // Chat sent after the previous entry goes before this one.
        const before: ChatMessage[] = []
        while (next < chat.length && chat[next].after_entry < entry.id) before.push(chat[next++])
        const node = entryNode(entry)
        // An answer already entered while it streamed in (below), so it does not enter again once saved.
        const enters = node !== null && entry.id > opened && entry.model?.[0]?.role !== 'assistant'
        return (
          <Fragment key={entry.id}>
            {before.map((message) => chatBubble(message))}
            {enters ? enter(`entry-${entry.id}`, node) : node}
          </Fragment>
        )
      })}
      {chat.slice(next).map((message) => chatBubble(message, message.id === chat[chat.length - 1].id))}
      {/* Mounted once per answer, so the streamed tokens that follow never animate it again. */}
      {partial && partial.content.length > 0 && enter('partial', <Assistant message={partial} results={results} live={liveTools} streaming />)}
      {running && !(partial && partial.content.length > 0) && liveTools.size === 0 && (
        <div className='flex items-center gap-2 text-[13px] text-neutral-500'>
          <CircleNotch size={14} className='t-spinner animate-spin' />
          <span className='t-shimmer'>{t('Working…')}</span>
        </div>
      )}
      {/* A run stopped before the model replied leaves no message of its own to mark it. */}
      {!running &&
        live.runFailure &&
        entries.at(-1)?.kind !== 'boxai.withdrawn' &&
        entries.at(-1)?.model?.[0]?.role === 'user' &&
        (live.runFailure.reason === 'aborted' ? <p className='my-1 text-[13px] text-neutral-400'>{t('Stopped')}</p> : <FailedTurn problem='failed' last />)}
    </div>
    </ThreadContext.Provider>
  )
}
