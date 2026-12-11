import {
  ArrowSquareOut,
  Link,
  Bell,
  ChatCircleText,
  Paperclip,
  Question,
  CaretRight,
  CheckCircle,
  CircleNotch,
  FileText,
  FilmSlate,
  Globe,
  ImageSquare,
  WarningCircle,
  Wrench,
} from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { createContext, useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { attachmentUrl } from '../api'
import type {
  AnswerEntryData,
  ArtifactDetails,
  AssistantMessage,
  Entry,
  UserEntryData,
  Live,
  LiveTool,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from '../api'
import { ArtifactCard } from './artifact'
import { Markdown } from './markdown'

type Asset = { asset_id: number; url: string; name?: string; mime?: string }
type Source = { url: string; title: string; domain: string }

const TOOLS: Record<string, { icon: Icon; running: string; done: string; failed: string; arg: string }> = {
  read_artifact: { icon: FileText, running: 'Reading an artifact', done: 'Read an artifact', failed: 'Could not read the artifact', arg: 'name' },
  list_artifacts: { icon: FileText, running: 'Listing artifacts', done: 'Listed artifacts', failed: 'Could not list artifacts', arg: 'name' },
  notify_user: { icon: Bell, running: 'Notifying you', done: 'Sent you a notification', failed: 'Notification not sent', arg: 'message' },
  publish_artifact: { icon: FileText, running: 'Writing an artifact', done: 'Wrote an artifact', failed: 'Could not publish the artifact', arg: 'title' },
  ask_user: { icon: Question, running: 'Asking you', done: 'Asked you', failed: 'Could not ask', arg: 'prompt' },
  fetch_url: { icon: Link, running: 'Reading a web page', done: 'Read a web page', failed: 'Could not read the page', arg: 'urls' },
  web_search: { icon: Globe, running: 'Searching the web', done: 'Searched the web', failed: 'Web search failed', arg: 'query' },
  generate_image: { icon: ImageSquare, running: 'Creating an image', done: 'Created an image', failed: 'Image creation failed', arg: 'prompt' },
  generate_video: { icon: FilmSlate, running: 'Creating a video', done: 'Created a video', failed: 'Video creation failed', arg: 'prompt' },
  generate_document: { icon: FileText, running: 'Building a file', done: 'Built a file', failed: 'File creation failed', arg: 'request' },
}

const ARTIFACT_TOOLS = new Set(['publish_artifact', 'ask_user'])

/** The open thread and a counter that changes with its transcript, for artifact cards. */
const ThreadContext = createContext<{ id: string; revision: number } | null>(null)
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
  const artifact = (result?.isError ? undefined : (result?.details as ArtifactDetails | undefined))
  if (ARTIFACT_TOOLS.has(call.name) && artifact?.name && threadId) {
    return <ArtifactCard threadId={threadId} details={artifact} revision={revision} />
  }
  const tool = TOOLS[call.name]
  const ToolIcon = tool?.icon ?? Wrench
  const raw = tool ? call.arguments[tool.arg] : undefined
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

  return (
    <div className='my-2 rounded-2xl border border-black/[0.06] bg-white/70 px-3.5 py-2.5'>
      <div className='flex items-center gap-2 text-[13px] text-neutral-600'>
        <ToolIcon size={16} className='shrink-0' />
        <span className='shrink-0 font-medium whitespace-nowrap text-neutral-800'>{title}</span>
        {typeof argument === 'string' && (
          <span className='min-w-0 truncate text-neutral-500'>· {argument}</span>
        )}
        <span className='ml-auto shrink-0'>
          {running && <CircleNotch size={15} className='animate-spin text-neutral-400' />}
          {result && !failed && <CheckCircle size={15} weight='fill' className='text-emerald-500' />}
          {failed && <WarningCircle size={15} weight='fill' className='text-rose-500' />}
        </span>
      </div>
      {errorText && <p className='mt-1.5 text-[13px] text-rose-600'>{errorText}</p>}
      {sources.length > 0 && (
        <div className='mt-2 flex flex-wrap gap-1.5'>
          {sources.slice(0, 8).map((source) => (
            <a
              key={source.url}
              href={source.url}
              target='_blank'
              rel='noopener noreferrer'
              title={source.title}
              className='inline-flex max-w-56 items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-1 text-[12px] text-neutral-600 hover:bg-black/[0.07]'
            >
              <span className='truncate'>{source.domain}</span>
              <ArrowSquareOut size={12} className='shrink-0' />
            </a>
          ))}
        </div>
      )}
      {assets.length > 0 && (
        <div className='mt-2.5 grid gap-2 sm:grid-cols-2'>
          {assets.map((asset) => {
            if (asset.mime?.startsWith('image/') || call.name === 'generate_image') {
              return (
                <a key={asset.asset_id} href={asset.url} target='_blank' rel='noopener noreferrer'>
                  <img src={asset.url} alt={asset.name ?? ''} className='w-full rounded-xl bg-black/5' />
                </a>
              )
            }
            if (asset.mime?.startsWith('video/') || call.name === 'generate_video') {
              return (
                <video key={asset.asset_id} src={asset.url} controls playsInline className='w-full rounded-xl bg-black' />
              )
            }
            return (
              <a
                key={asset.asset_id}
                href={asset.url}
                download={asset.name}
                className='flex items-center gap-2 rounded-xl bg-black/[0.04] px-3 py-2.5 text-[14px] font-medium text-neutral-800 hover:bg-black/[0.07]'
              >
                <FileText size={18} className='shrink-0 text-[#0a7cff]' />
                <span className='truncate'>{asset.name ?? t('Download')}</span>
              </a>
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
        <CaretRight size={12} className='transition-transform duration-150 group-open:rotate-90' />
        {active ? t('Thinking…') : t('Thought process')}
      </summary>
      <p className='mt-1.5 border-l-2 border-black/[0.08] pl-3 whitespace-pre-wrap'>{text}</p>
    </details>
  )
}

function Assistant({
  message,
  results,
  live,
  streaming,
}: {
  message: AssistantMessage
  results: Map<string, ToolResultMessage>
  live: Map<string, LiveTool>
  /** The answer is still being written, or its run is still going. */
  streaming: boolean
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
          return part.text ? <Markdown key={index} text={part.text} /> : null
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
      {message.stopReason === 'error' && (
        <div className='my-2 flex items-start gap-2 rounded-2xl bg-rose-50 px-3.5 py-2.5 text-[13px] text-rose-700'>
          <WarningCircle size={16} weight='fill' className='mt-0.5 shrink-0' />
          <span>{message.errorMessage || t('The model returned an error.')}</span>
        </div>
      )}
      {message.stopReason === 'aborted' && (
        <p className='my-1 text-[13px] text-neutral-400'>{t('Stopped')}</p>
      )}
    </div>
  )
}

/** The conversation as the user sees it: their messages, and each answer with its tool calls inline. */
function UserBubble({ text, attachments, author }: { text: string; attachments: UserEntryData['attachments']; author?: string }) {
  return (
    <div className='flex flex-col items-end gap-1.5'>
      {author && <span className='px-1 text-[12px] text-neutral-500'>{author}</span>}
      {attachments.length > 0 && (
        <div className='flex max-w-[85%] flex-wrap justify-end gap-1.5'>
          {attachments.map((attachment) =>
            attachment.mime.startsWith('image/') ? (
              <a key={attachment.id} href={attachmentUrl(attachment.id)} target='_blank' rel='noopener noreferrer'>
                <img src={attachmentUrl(attachment.id)} alt={attachment.name} className='size-28 rounded-2xl bg-black/5 object-cover' />
              </a>
            ) : (
              <a
                key={attachment.id}
                href={attachmentUrl(attachment.id)}
                className='flex max-w-60 items-center gap-1.5 rounded-2xl border border-black/[0.07] bg-white/80 px-3 py-2 text-[13px] text-neutral-700'
              >
                <Paperclip size={14} className='shrink-0' />
                <span className='truncate'>{attachment.name}</span>
              </a>
            )
          )}
        </div>
      )}
      {text && (
        <div className='max-w-[85%] rounded-3xl rounded-br-lg bg-[#0a7cff] px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-white'>
          {text}
        </div>
      )}
    </div>
  )
}

export function Transcript({ threadId, entries, live }: { threadId: string; entries: Entry[]; live: Live }) {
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

  return (
    <ThreadContext.Provider value={{ id: threadId, revision }}>
    <div className='flex flex-col gap-5'>
      {entries.map((entry) => {
        const message = entry.model?.[0]
        if (!message) return null
        if (entry.kind === 'boxai.answer') {
          const answer = entry.data as AnswerEntryData
          return (
            <div key={entry.id} className='flex justify-end'>
              <div className='flex max-w-[85%] items-start gap-2 rounded-3xl rounded-br-lg bg-[#0a7cff] px-4 py-2.5 text-[15px] leading-relaxed text-white'>
                <ChatCircleText size={17} className='mt-1 shrink-0 opacity-80' />
                <span>
                  <span className='block truncate text-[12px] opacity-80'>{answer.title}</span>
                  {answer.summary}
                </span>
              </div>
            </div>
          )
        }
        if (entry.kind === 'boxai.user') {
          const data = entry.data as UserEntryData
          return <UserBubble key={entry.id} text={data.text} attachments={data.attachments ?? []} author={data.author} />
        }
        if (message.role === 'user') {
          return <UserBubble key={entry.id} text={userText(message)} attachments={[]} />
        }
        if (message.role === 'assistant') {
          return <Assistant key={entry.id} message={message} results={results} live={liveTools} streaming={running} />
        }
        return null
      })}
      {partial && partial.content.length > 0 && (
        <Assistant message={partial} results={results} live={liveTools} streaming />
      )}
      {running && !(partial && partial.content.length > 0) && liveTools.size === 0 && (
        <div className='flex items-center gap-2 text-[13px] text-neutral-500'>
          <CircleNotch size={15} className='animate-spin' />
          {t('Working…')}
        </div>
      )}
    </div>
    </ThreadContext.Provider>
  )
}
