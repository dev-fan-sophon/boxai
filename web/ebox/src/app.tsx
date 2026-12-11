import { CaretDown, Kanban, List, Trash } from '@phosphor-icons/react'
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger, SelectValue } from '@ui-sdk/react/select'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, ApiError, setGatewayUser, spaceApi, watchThread } from './api'
import type { Entry, Me, Space, Thread, ThreadInfo, View } from './api'
import { BoxPanel } from './components/box'
import { Button } from './components/button'
import { Composer } from './components/composer'
import { JoinPage } from './components/join'
import { GlassButton } from './components/liquid-glass/glass-button'
import {
  createConfirm,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from './components/liquid-glass/glass-dialog'
import { GlassStyles } from './components/liquid-glass/glass-layer'
import { GlassToaster, toast } from './components/liquid-glass/glass-toast'
import { Sidebar } from './components/sidebar'
import { SpaceForm, SpacePage } from './components/space'
import { TeamPage } from './components/team'
import { Transcript } from './components/transcript'

const MODEL_KEY = 'ebox-model'
const SUGGESTIONS = [
  'Research this week’s AI news in Vietnam and summarize it',
  'Draw a poster for a coffee shop in Da Nang',
  'Make a one-page PDF with a 3-day Hoi An itinerary',
]

function threadIdFromPath(): string | null {
  const match = /^\/ebox\/t\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

function joinCodeFromPath(): string | null {
  const match = /^\/ebox\/join\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

const onTeamPath = () => /^\/ebox\/team\/?$/.test(window.location.pathname)

/** The Space in the path: its ID, 'new' for the create form, or null. */
function spaceIdFromPath(): string | null {
  const match = /^\/ebox\/s\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type Access = 'checking' | 'ok' | 'login' | 'pilot'

export function App() {
  const { t } = useTranslation()
  const [access, setAccess] = useState<Access>('checking')
  const [threads, setThreads] = useState<Thread[]>([])
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState<string>(() => localStorage.getItem(MODEL_KEY) ?? '')
  const [threadId, setThreadId] = useState<string | null>(threadIdFromPath)
  const [me, setMe] = useState<Me | null>(null)
  const [team, setTeam] = useState(onTeamPath)
  const [spaceId, setSpaceId] = useState(spaceIdFromPath)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [threadInfo, setThreadInfo] = useState<ThreadInfo | null>(null)
  const [joinCode] = useState(joinCodeFromPath)
  const [view, setView] = useState<View | null>(null)
  const [earlier, setEarlier] = useState<Entry[]>([])
  const [noMoreEarlier, setNoMoreEarlier] = useState(false)
  const [drawer, setDrawer] = useState(false)
  // The Box sits beside a Space and its tasks; on narrow screens it is a full-screen tab.
  const [boxOpen, setBoxOpen] = useState(() => localStorage.getItem('ebox-box') !== 'closed')
  const [boxWide, setBoxWide] = useState(false)
  const [mobileBox, setMobileBox] = useState(false)
  const [confirmDelete] = useState(() => createConfirm())
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)

  const refreshSpaces = useCallback(() => {
    spaceApi.list().then(setSpaces, () => setSpaces([]))
  }, [])

  const refreshThreads = useCallback(async () => {
    try {
      setThreads(await api.threads())
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setAccess('login')
    }
  }, [])

  useEffect(() => {
    api
      .me()
      .then(async (signedIn) => {
        setMe(signedIn)
        setGatewayUser(signedIn.id)
        // An invite link opens for anyone signed in; joining grants access.
        if (!signedIn.allowed) {
          setAccess(joinCode ? 'ok' : 'pilot')
          return
        }
        setAccess('ok')
        const [list, available] = await Promise.all([api.threads(), api.models()])
        setThreads(list)
        refreshSpaces()
        setModels(available)
        setModel((current) => (available.includes(current) ? current : (available[0] ?? '')))
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 403) setAccess('pilot')
        else setAccess('login')
      })
    const onPop = () => {
      setThreadId(threadIdFromPath())
      setTeam(onTeamPath())
      setSpaceId(spaceIdFromPath())
    }
    window.addEventListener('popstate', onPop)
    // A tapped notification opens its task in this window.
    const onWorker = (event: MessageEvent<{ type?: string; url?: string }>) => {
      if (event.data?.type !== 'open' || !event.data.url) return
      const url = new URL(event.data.url, window.location.origin)
      window.history.pushState(null, '', url.pathname)
      setThreadId(threadIdFromPath())
      setTeam(false)
      setSpaceId(null)
    }
    navigator.serviceWorker?.addEventListener('message', onWorker)
    return () => {
      window.removeEventListener('popstate', onPop)
      navigator.serviceWorker?.removeEventListener('message', onWorker)
    }
  }, [])

  const open = useCallback((id: string | null) => {
    window.history.pushState(null, '', id ? `/ebox/t/${id}` : '/ebox/')
    setThreadId(id)
    setTeam(false)
    setSpaceId(null)
    setDrawer(false)
  }, [])

  const openSpace = useCallback((id: string) => {
    window.history.pushState(null, '', `/ebox/s/${id}`)
    setThreadId(null)
    setTeam(false)
    setSpaceId(id)
    setDrawer(false)
  }, [])

  const openTeam = useCallback(() => {
    window.history.pushState(null, '', '/ebox/team')
    setThreadId(null)
    setSpaceId(null)
    setTeam(true)
    setDrawer(false)
  }, [])

  // Joining or leaving a team changes access and the team name: start over.
  const reload = useCallback(() => window.location.assign(window.location.pathname), [])

  useEffect(() => {
    setView(null)
    setEarlier([])
    setNoMoreEarlier(false)
    stickToBottom.current = true
    setThreadInfo(null)
    if (!threadId) return
    api.thread(threadId).then(setThreadInfo, () => setThreadInfo(null))
    return watchThread(threadId, setView)
  }, [threadId])

  const running = Boolean(view?.live.run)
  useEffect(() => {
    void refreshThreads()
  }, [running, refreshThreads])

  const thread = threads.find((item) => item.id === threadId) ?? (threadInfo?.id === threadId ? threadInfo : undefined)
  useEffect(() => {
    if (thread?.model && models.includes(thread.model)) setModel(thread.model)
  }, [thread?.model, models])

  const entries = useMemo(() => {
    const byId = new Map<number, Entry>()
    for (const entry of [...earlier, ...(view?.entries ?? [])]) byId.set(entry.id, entry)
    return [...byId.values()].sort((a, b) => a.id - b.id)
  }, [earlier, view])

  useEffect(() => {
    const element = scroller.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [entries, view?.live])

  const chooseModel = (value: string | null) => {
    if (!value) return
    setModel(value)
    localStorage.setItem(MODEL_KEY, value)
  }

  const send = async (text: string, attachments: string[] = []): Promise<boolean> => {
    if (!model) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    stickToBottom.current = true
    try {
      if (threadId) {
        await api.send(threadId, text, attachments, model)
      } else {
        const created = await api.createThread(text, attachments, model)
        setThreads((list) => [created, ...list])
        open(created.id)
        // The server names a new task a few seconds after it starts.
        for (const delay of [5_000, 15_000, 45_000, 100_000]) setTimeout(() => void refreshThreads(), delay)
      }
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: message(error) })
      return false
    }
  }

  const stop = async () => {
    if (!threadId) return
    try {
      await api.stop(threadId)
    } catch (error) {
      toast.error(t('Could not stop the task'), { description: message(error) })
    }
  }

  const remove = async () => {
    if (!threadId || !(await confirmDelete())) return
    try {
      await api.remove(threadId)
      setThreads((list) => list.filter((item) => item.id !== threadId))
      if (threadInfo?.space) openSpace(threadInfo.space.id)
      else open(null)
    } catch (error) {
      toast.error(t('Could not delete the task'), { description: message(error) })
    }
  }

  const loadEarlier = async () => {
    const oldest = entries[0]
    if (!threadId || !oldest) return
    stickToBottom.current = false
    try {
      const page = await api.earlier(threadId, oldest.id)
      if (page.length === 0) setNoMoreEarlier(true)
      setEarlier((list) => [...page, ...list])
    } catch (error) {
      toast.error(t('Could not load earlier messages'), { description: message(error) })
    }
  }

  if (access === 'checking') return <GlassStyles />
  if (access === 'ok' && joinCode && me) {
    return (
      <>
        <GlassStyles />
        <JoinPage code={joinCode} me={me} onJoined={() => window.location.assign('/ebox/team')} />
      </>
    )
  }
  if (access !== 'ok' || !me) {
    return (
      <main className='flex h-full items-center justify-center p-6'>
        <GlassStyles />
        <div className='max-w-sm text-center'>
          <img src='/ebox/logo.png' alt='' className='mx-auto size-12 rounded-xl' />
          <h1 className='mt-4 text-xl font-semibold'>Ebox</h1>
          <p className='mt-2 text-[15px] text-neutral-600'>
            {access === 'login'
              ? t('Sign in to BoxAI to use Ebox.')
              : t('Ebox is in a private pilot. Your account is not in it yet.')}
          </p>
          {access === 'login' && (
            <GlassButton asChild size='lg' material='tinted' className='mt-6 bg-[#0a7cff] text-white'>
              <a href={`/sign-in?redirect=${encodeURIComponent(window.location.pathname)}`}>{t('Sign in')}</a>
            </GlassButton>
          )}
        </div>
      </main>
    )
  }

  const modelOptions = models.map((id) => ({ value: id, label: id }))
  const boxSpace = spaceId && spaceId !== 'new' ? spaceId : (threadInfo?.space?.id ?? null)
  const toggleBox = (open: boolean) => {
    setBoxOpen(open)
    localStorage.setItem('ebox-box', open ? 'open' : 'closed')
  }
  const openTask = (id: string) => {
    window.history.pushState(null, '', `/ebox/t/${id}`)
    setSpaceId(null)
    setThreadId(id)
    setMobileBox(false)
  }
  const hasEarlier = view?.before !== null && view?.before !== undefined && !noMoreEarlier

  return (
    <div className='flex h-full'>
      <GlassStyles />
      <GlassToaster />
      <aside className='hidden w-72 shrink-0 border-r border-black/[0.06] bg-white/60 md:block'>
        <Sidebar
          threads={threads}
          current={threadId}
          team={team}
          teamName={me.workspace?.name ?? null}
          onOpen={open}
          onNew={() => open(null)}
          onTeam={openTeam}
          spaces={spaces}
          currentSpace={spaceId}
          onSpace={openSpace}
        />
      </aside>
      {drawer && (
        <div className='fixed inset-0 z-40 md:hidden'>
          <button
            type='button'
            aria-label={t('Close menu')}
            className='absolute inset-0 bg-black/20'
            onClick={() => setDrawer(false)}
          />
          <aside className='absolute inset-y-0 left-0 w-[82%] max-w-80 bg-[#f7f7f9] pt-[env(safe-area-inset-top)] shadow-xl'>
            <Sidebar
          threads={threads}
          current={threadId}
          team={team}
          teamName={me.workspace?.name ?? null}
          onOpen={open}
          onNew={() => open(null)}
          onTeam={openTeam}
          spaces={spaces}
          currentSpace={spaceId}
          onSpace={openSpace}
        />
          </aside>
        </div>
      )}

      <main className='relative flex min-w-0 flex-1 flex-col'>
        <header className='flex items-center gap-2 px-3 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2 md:px-6'>
          <button
            type='button'
            aria-label={t('Open menu')}
            className='rounded-full p-2 text-neutral-700 md:hidden'
            onClick={() => setDrawer(true)}
          >
            <List size={20} />
          </button>
          <h1 className='min-w-0 flex-1 truncate text-[15px] font-semibold text-neutral-900'>
            {threadInfo?.space && (
              <button
                type='button'
                onClick={() => openSpace(threadInfo.space!.id)}
                className='block truncate text-[12px] font-normal text-[#0a7cff]'
              >
                {threadInfo.space.name}
              </button>
            )}
            {team ? t('Team') : spaceId ? t('Space') : (thread?.title ?? '')}
          </h1>
          {!team && spaceId !== 'new' && modelOptions.length > 0 && (
            // Flat frosted glass: the liquid capsule reads as a heavy pill in the header.
            <Select value={model} onValueChange={(next: unknown) => chooseModel((next as string | null) ?? null)}>
              <SelectTrigger
                aria-label={t('Model')}
                className='flex h-9 w-40 cursor-pointer items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/55 pr-2.5 pl-3 text-[14px] font-medium text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.04)] backdrop-blur-xl backdrop-saturate-150 outline-none select-none hover:bg-white/75 focus-visible:ring-2 focus-visible:ring-[#0a7cff] sm:w-56 aria-expanded:bg-white/80'
              >
                <span className='min-w-0 flex-1 truncate text-left'>
                  <SelectValue />
                </span>
                <CaretDown size={14} className='shrink-0 opacity-60' />
              </SelectTrigger>
              <SelectContent
                sideOffset={6}
                className='z-50 min-w-[var(--anchor-width)] rounded-2xl border border-black/[0.08] bg-white/80 p-1 text-[14px] text-neutral-900 shadow-[0_12px_32px_rgb(0_0_0/0.12)] backdrop-blur-2xl backdrop-saturate-150 outline-none transition-[opacity,transform] duration-150 data-[ending-style]:-translate-y-1 data-[ending-style]:opacity-0 data-[starting-style]:-translate-y-1 data-[starting-style]:opacity-0'
              >
                <SelectList className='max-h-72 overflow-y-auto outline-none'>
                  {modelOptions.map((option) => (
                    <SelectItem
                      key={option.value}
                      value={option.value}
                      className='flex h-9 cursor-pointer items-center rounded-lg px-3 outline-none select-none data-[highlighted]:bg-black/[0.05] data-[selected]:font-semibold'
                    >
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectList>
              </SelectContent>
            </Select>
          )}
          {boxSpace && (
            <button
              type='button'
              aria-label={t('Box')}
              aria-pressed={boxOpen}
              className={`hidden rounded-full p-2 lg:block ${boxOpen ? 'bg-black/[0.06] text-neutral-900' : 'text-neutral-500 hover:bg-black/[0.05]'}`}
              onClick={() => toggleBox(!boxOpen)}
            >
              <Kanban size={18} />
            </button>
          )}
          {threadId && (threadInfo?.can_delete ?? true) && (
            <button
              type='button'
              aria-label={t('Delete task')}
              className='rounded-full p-2 text-neutral-500 hover:bg-black/[0.05] hover:text-neutral-800'
              onClick={() => void remove()}
            >
              <Trash size={18} />
            </button>
          )}
        </header>
        {boxSpace && (
          <div className='flex gap-1 px-3 pb-2 lg:hidden' role='tablist'>
            {[false, true].map((box) => (
              <button
                key={String(box)}
                type='button'
                role='tab'
                aria-selected={mobileBox === box}
                onClick={() => setMobileBox(box)}
                className={`flex-1 rounded-full py-1.5 text-[13px] font-medium ${mobileBox === box ? 'bg-neutral-900 text-white' : 'bg-black/[0.04] text-neutral-700'}`}
              >
                {box ? t('Box') : spaceId ? t('Space') : t('Conversation')}
              </button>
            ))}
          </div>
        )}

        {boxSpace && mobileBox ? (
          <div className='min-h-0 flex-1 lg:hidden'>
            <BoxPanel spaceId={boxSpace} me={me} focus={threadId} onOpenThread={openTask} />
          </div>
        ) : null}
        <div className={`flex min-h-0 flex-1 flex-col ${boxSpace && mobileBox ? 'hidden lg:flex' : ''}`}>
        {team ? (
          <TeamPage me={me} onBack={() => open(null)} onChanged={reload} />
        ) : spaceId === 'new' ? (
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <div className='mx-auto w-full max-w-3xl px-4 pt-2 pb-8 md:px-6'>
              <SpaceForm
                me={me}
                onSaved={(id) => {
                  refreshSpaces()
                  openSpace(id)
                }}
                onCancel={() => open(null)}
              />
            </div>
          </div>
        ) : spaceId ? (
          <SpacePage
            key={spaceId}
            me={me}
            spaceId={spaceId}
            model={model}
            onOpenThread={openTask}
            onBack={() => open(null)}
            onChanged={refreshSpaces}
          />
        ) : threadId ? (
          <>
            <div
              ref={scroller}
              className='min-h-0 flex-1 overflow-y-auto'
              onScroll={(event) => {
                const element = event.currentTarget
                stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80
              }}
            >
              <div className='mx-auto w-full max-w-3xl px-4 pt-4 pb-40 md:px-6'>
                {hasEarlier && (
                  <div className='mb-4 flex justify-center'>
                    <Button size='sm' onClick={() => void loadEarlier()}>
                      {t('Load earlier messages')}
                    </Button>
                  </div>
                )}
                {view ? (
                  <Transcript threadId={threadId} entries={entries} live={view.live} />
                ) : (
                  <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
                )}
              </div>
            </div>
            <div className='pointer-events-none absolute inset-x-0 bottom-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:px-6'>
              <div className='pointer-events-auto mx-auto w-full max-w-3xl'>
                <Composer running={running} onSend={send} onStop={() => void stop()} />
              </div>
            </div>
          </>
        ) : (
          <div className='flex min-h-0 flex-1 flex-col items-center justify-center px-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]'>
            <div className='w-full max-w-2xl'>
              <h2 className='mb-6 text-center text-[26px] font-semibold tracking-tight text-neutral-900'>
                {t('What should I work on?')}
              </h2>
              <Composer running={false} autoFocus onSend={send} onStop={() => undefined} />
              <div className='mt-4 flex flex-wrap justify-center gap-2'>
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type='button'
                    onClick={() => void send(t(suggestion))}
                    className='rounded-full border border-black/[0.07] bg-white/70 px-3.5 py-1.5 text-[13px] text-neutral-600 hover:bg-white hover:text-neutral-900'
                  >
                    {t(suggestion)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        </div>
      </main>
      {boxSpace && boxOpen && (
        <aside
          className={`hidden shrink-0 border-l border-black/[0.06] bg-white/70 pt-[env(safe-area-inset-top)] lg:block ${boxWide ? 'w-[min(720px,55vw)]' : 'w-[360px]'}`}
        >
          <BoxPanel
            key={boxSpace}
            spaceId={boxSpace}
            me={me}
            focus={threadId}
            onOpenThread={openTask}
            onExpand={() => setBoxWide((wide) => !wide)}
            wide={boxWide}
            onClose={() => toggleBox(false)}
          />
        </aside>
      )}

      <GlassDialog alert controller={confirmDelete.controller}>
        <GlassDialogContent>
          <GlassDialogTitle>{t('Delete this task?')}</GlassDialogTitle>
          <GlassDialogDescription>{t('Its messages and results will be removed. You can’t undo this.')}</GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose>{t('Cancel')}</GlassDialogClose>
            <GlassDialogClose variant='destructive' value='confirm'>
              {t('Delete')}
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </div>
  )
}
