import {
  ArrowSquareOut,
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
import { useTranslation } from 'react-i18next'

import type {
  AssistantMessage,
  Entry,
  Live,
  LiveTool,
  ToolCallPart,
  ToolResultMessage,
  UserMessage,
} from '../api'
import { Markdown } from './markdown'

type Asset = { asset_id: number; url: string; name?: string; mime?: string }
type Source = { url: string; title: string; domain: string }

const TOOLS: Record<string, { icon: Icon; running: string; done: string; failed: string; arg: string }> = {
  web_search: { icon: Globe, running: 'Searching the web', done: 'Searched the web', failed: 'Web search failed', arg: 'query' },
  generate_image: { icon: ImageSquare, running: 'Creating an image', done: 'Created an image', failed: 'Image creation failed', arg: 'prompt' },
  generate_video: { icon: FilmSlate, running: 'Creating a video', done: 'Created a video', failed: 'Video creation failed', arg: 'prompt' },
  generate_document: { icon: FileText, running: 'Building a file', done: 'Built a file', failed: 'File creation failed', arg: 'request' },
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
  const tool = TOOLS[call.name]
  const ToolIcon = tool?.icon ?? Wrench
  const argument = tool ? call.arguments[tool.arg] : undefined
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
export function Transcript({ entries, live }: { entries: Entry[]; live: Live }) {
  const { t } = useTranslation()
  const results = new Map<string, ToolResultMessage>()
  for (const entry of entries) {
    const message = entry.model?.[0]
    if (message?.role === 'toolResult') results.set(message.toolCallId, message)
  }
  const liveTools = new Map((live.tools ?? []).map((tool) => [tool.callId, tool]))
  const partial = live.generation?.message
  const running = Boolean(live.run)

  return (
    <div className='flex flex-col gap-5'>
      {entries.map((entry) => {
        const message = entry.model?.[0]
        if (!message) return null
        if (message.role === 'user') {
          return (
            <div key={entry.id} className='flex justify-end'>
              <div className='max-w-[85%] rounded-3xl rounded-br-lg bg-[#0a7cff] px-4 py-2.5 text-[15px] leading-relaxed whitespace-pre-wrap text-white'>
                {userText(message)}
              </div>
            </div>
          )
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
  )
}
