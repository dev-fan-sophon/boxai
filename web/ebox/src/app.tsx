import { FolderSimplePlus, Kanban, List, Trash } from '@phosphor-icons/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { api, ApiError, glossaryApi, setGatewayUser, spaceApi, watchThread } from './api'
import type { ChatMessage, Entry, Me, Space, Thread, ThreadInfo, View } from './api'
import { agentApi } from './api-agents'
import type { AgentDirectory } from './api-agents'
import { SPACE_CHANGED, TaskPanel } from './components/box'
import { ANSWERED } from './components/artifact'
import { BoxPage } from './components/box-page'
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
import { SettingsPage } from './components/settings'
import { Sidebar } from './components/sidebar'
import type { Page } from './components/sidebar'
import { FilingCard } from './components/file-cards'
import { FileViewer } from './components/file-viewer'
import { AllFiles } from './components/files'
import { RulesPage } from './components/rules'
import { applyLook } from './appearance'
import { SpaceForm, SpaceSection } from './components/space'
import type { SpaceSectionId } from './components/space'
import { NameTeam } from './components/name-team'
import { FundingNotice } from './components/problem'
import { TeamPage } from './components/team'
import { MePage } from './components/me-page'
import { CompanyNudge, CompanyPage } from './components/company'
import { ConnectionsPage } from './components/connections'
import { UploadInbox } from './components/intake'
import { AgentGallery } from './components/agents'
import { VoiceCall } from './components/voice-call'
import { ComputerTrail } from './components/devices'
import { RequestCard } from './components/request-card'
import { Transcript } from './components/transcript'
import { TranslatedText } from './components/translatable'
import i18n from './i18n'
import { interfaceLanguage, refreshTranslations, setReader } from './translation'

// Bumped when the default changes, so a remembered old default gives way to the new one.
const MODEL_KEY = 'ebox-model-v2'
// Office work, the reason a team opens Ebox.
const SUGGESTIONS = [
  'Check this invoice against our expense rules',
  'Draft a notice to staff about the Tết holiday schedule',
  'Make an Excel sheet of this month’s overtime by employee',
]

function threadIdFromPath(): string | null {
  const match = /^\/ebox\/t\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

function joinCodeFromPath(): string | null {
  const match = /^\/ebox\/join\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

/** The page in the path that is neither a desk nor a conversation. */
function pageFromPath(): Page | null {
  return (/^\/ebox\/(team|settings|me|connections|company|rules|files)\/?$/.exec(window.location.pathname)?.[1] ?? null) as Page | null
}

/** The Space in the path: its ID, 'new' for the create form, or null. */
function spaceIdFromPath(): string | null {
  const match = /^\/ebox\/s\/([\w-]+)/.exec(window.location.pathname)
  return match?.[1] ?? null
}

/** The meeting open on the desk in the path. */
const meetingFromPath = () => (spaceIdFromPath() ? new URLSearchParams(window.location.search).get('meeting') : null)

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type Access = 'checking' | 'ok' | 'login' | 'pilot'

export function App() {
  const { t, i18n: language } = useTranslation()
  const [access, setAccess] = useState<Access>('checking')
  const [threads, setThreads] = useState<Thread[]>([])
  const [models, setModels] = useState<string[]>([])
  const [model, setModel] = useState<string>(() => localStorage.getItem(MODEL_KEY) ?? '')
  const [threadId, setThreadId] = useState<string | null>(threadIdFromPath)
  const [me, setMe] = useState<Me | null>(null)
  const [page, setPage] = useState(pageFromPath)
  const [spaceId, setSpaceId] = useState(spaceIdFromPath)
  const [meetingId, setMeetingId] = useState(meetingFromPath)
  // A call with Ebox: in a task, or on a desk where its first request starts one.
  const [call, setCall] = useState<{ thread?: string; space?: string } | null>(null)
  const [spaces, setSpaces] = useState<Space[]>([])
  const [directory, setDirectory] = useState<AgentDirectory | 'failed' | null>(null)
  const [threadInfo, setThreadInfo] = useState<ThreadInfo | null>(null)
  // The owner is choosing a desk for this private conversation, which Ebox had not offered.
  const [filing, setFiling] = useState(false)
  // Counts moves to a desk: the server opens the conversation anew there, so the page follows it anew.
  const [moves, setMoves] = useState(0)
  const [joinCode] = useState(joinCodeFromPath)
  const [view, setView] = useState<View | null>(null)
  const [chat, setChat] = useState<ChatMessage[]>([])
  const [people, setPeople] = useState<{ id: number; name: string; handle: string }[]>([])
  const [managesDesk, setManagesDesk] = useState(false)
  const [earlier, setEarlier] = useState<Entry[]>([])
  const [noMoreEarlier, setNoMoreEarlier] = useState(false)
  const [drawer, setDrawer] = useState(false)
  // Someone without a team is asked to name one first; they may put it off for this visit.
  const [teamLater, setTeamLater] = useState(false)
  // An employee's home is My page until they choose to ask Ebox something.
  const [homeAsked, setHomeAsked] = useState(false)
  // The Box sits beside a Space and its tasks; on narrow screens it is a full-screen tab.
  const [boxOpen, setBoxOpen] = useState(() => localStorage.getItem('ebox-box') !== 'closed')
  const [mobileBox, setMobileBox] = useState(false)
  const [confirmDelete] = useState(() => createConfirm())
  const scroller = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const lastScrollInput = useRef(0)

  // Recheck after visiting Team or returning from another tab. The server
  // still reuses translations whose relevant terms have not changed.
  const glossary = useRef<string | null>(null)
  useEffect(() => {
    if (!me?.allowed || me.workspace?.status !== 1) return
    let revision = 0
    const check = () => {
      const current = ++revision
      void glossaryApi.get().then((terms) => {
        if (current !== revision) return
        const next = JSON.stringify(terms)
        if (glossary.current !== null && glossary.current !== next) refreshTranslations()
        glossary.current = next
      }, () => undefined)
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      revision++
      window.removeEventListener('focus', check)
    }
  }, [page, me?.allowed, me?.workspace?.id, me?.workspace?.status])

  // The first visit of a team's admin makes its desks, so the list of desks follows the boards.
  const teamId = me?.workspace?.status === 1 ? me.workspace.id : undefined
  const lang = language.language
  const refreshSpaces = useCallback(() => {
    const list = () => spaceApi.list().then(setSpaces, () => setSpaces([]))
    if (!teamId) return void list()
    agentApi
      .list(lang)
      .then(setDirectory, () => setDirectory((current) => current ?? 'failed'))
      .then(list)
  }, [teamId, lang])
  useEffect(() => {
    if (me?.allowed) refreshSpaces()
  }, [me?.allowed, refreshSpaces])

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
        if (signedIn.prefs) applyLook(signedIn.prefs)
        // The account's language wins over this device's; a first visit saves the device's.
        const lang = signedIn.prefs?.lang ?? interfaceLanguage()
        if (signedIn.prefs?.lang && signedIn.prefs.lang !== interfaceLanguage()) {
          localStorage.setItem('i18nextLng', lang)
          void i18n.changeLanguage(lang)
        }
        setReader(lang, signedIn.prefs?.translate ?? true)
        if (!signedIn.prefs?.lang && signedIn.allowed) void api.setPrefs({ lang, translate: true }).catch(() => undefined)
        // An invite link opens for anyone signed in; joining grants access.
        if (!signedIn.allowed) {
          setAccess(joinCode ? 'ok' : 'pilot')
          return
        }
        setAccess('ok')
        const [list, available] = await Promise.all([api.threads(), api.models()])
        setThreads(list)
        setModels(available)
        // The account's default model, then this device's last pick, then the first.
        const preferred = signedIn.prefs?.model
        setModel((current) => (preferred && available.includes(preferred) ? preferred : available.includes(current) ? current : (available[0] ?? '')))
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 403) setAccess('pilot')
        else setAccess('login')
      })
    const onPop = () => {
      setThreadId(threadIdFromPath())
      setPage(pageFromPath())
      setSpaceId(spaceIdFromPath())
      setMeetingId(meetingFromPath())
    }
    window.addEventListener('popstate', onPop)
    // A tapped notification opens its task, or the meeting whose minutes are ready, in this window.
    const onWorker = (event: MessageEvent<{ type?: string; url?: string }>) => {
      if (event.data?.type !== 'open' || !event.data.url) return
      const url = new URL(event.data.url, window.location.origin)
      window.history.pushState(null, '', url.pathname + url.search)
      onPop()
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
    setSpaceId(null)
    setPage(null)
    setDrawer(false)
  }, [])

  const openSpace = useCallback((id: string, tab?: 'files') => {
    window.history.pushState(null, '', `/ebox/s/${id}${tab ? `?tab=${tab}` : ''}`)
    setMeetingId(null)
    setThreadId(null)
    setSpaceId(id)
    setPage(null)
    setDrawer(false)
  }, [])

  const openPage = useCallback((next: Page) => {
    window.history.pushState(null, '', `/ebox/${next}`)
    setThreadId(null)
    setSpaceId(null)
    setPage(next)
    setDrawer(false)
  }, [])

  // Joining or leaving a team changes access and the team name: start over.
  const reload = useCallback(() => window.location.assign(window.location.pathname), [])

  // Chat arrives from the event stream and from our own sends: keep each message once, in order.
  const addChat = useCallback((messages: ChatMessage[]) => {
    setChat((list) => {
      const byId = new Map(list.map((message) => [message.id, message]))
      for (const message of messages) byId.set(message.id, message)
      return [...byId.values()].sort((a, b) => a.id - b.id)
    })
  }, [])

  useEffect(() => {
    setView(null)
    setChat([])
    setEarlier([])
    setNoMoreEarlier(false)
    stickToBottom.current = true
    setThreadInfo(null)
    setFiling(false)
    if (!threadId) return
    api.thread(threadId).then(setThreadInfo, () => setThreadInfo(null))
    return watchThread(threadId, setView, addChat)
  }, [threadId, addChat, moves])

  // In a Space: the people you can @mention, and, once it is submitted, the task's Box card beside the conversation.
  const deskSpace = threadId ? threadInfo?.space?.id : undefined
  const taskSpace = threadInfo?.discussing ? undefined : deskSpace
  useEffect(() => {
    setPeople([])
    setManagesDesk(false)
    if (!deskSpace) return
    spaceApi.people(deskSpace).then(
      (list) => {
        setPeople(list.filter((person) => person.user_id !== me?.id).map((person) => ({ id: person.user_id, name: person.name, handle: person.username })))
        setManagesDesk(list.some((person) => person.user_id === me?.id && person.role === 'manager'))
      },
      () => setPeople([])
    )
  }, [deskSpace, me?.id])

  // What the conversation is changes with it: a request prepared, submitted, or taken back, a file withdrawn.
  useEffect(() => {
    if (!threadId) return
    const reload = () => api.thread(threadId).then((info) => setThreadInfo((current) => (!current || current.id === info.id ? info : current)), () => undefined)
    window.addEventListener(SPACE_CHANGED, reload)
    // Colleagues submit and take back too.
    const timer = deskSpace ? setInterval(reload, 15_000) : undefined
    return () => {
      window.removeEventListener(SPACE_CHANGED, reload)
      clearInterval(timer)
    }
  }, [threadId, deskSpace])

  const running = Boolean(view?.live.run)
  useEffect(() => {
    void refreshThreads()
    // A run may have suggested a change, drafted a task, or named the thread: the Box beside it and the header reload.
    if (running) return
    window.dispatchEvent(new Event(SPACE_CHANGED))
  }, [running, refreshThreads, threadId])

  const thread = threads.find((item) => item.id === threadId) ?? (threadInfo?.id === threadId ? threadInfo : undefined)
  useEffect(() => {
    if (thread?.model && models.includes(thread.model)) setModel(thread.model)
  }, [thread?.model, models])

  const entries = useMemo(() => {
    const byId = new Map<number, Entry>()
    for (const entry of [...earlier, ...(view?.entries ?? [])]) byId.set(entry.id, entry)
    return [...byId.values()].sort((a, b) => a.id - b.id)
  }, [earlier, view])

  // The transcript keeps growing after it renders (translations, cards, chat), and the composer
  // floats over its end: follow both, so the newest message stays in view above the composer.
  // State, not refs: the transcript can mount again under a new node (as the task's Space loads),
  // and the observer must follow the node on screen.
  const [content, setContent] = useState<HTMLDivElement | null>(null)
  const [composer, setComposer] = useState<HTMLDivElement | null>(null)
  const [composerHeight, setComposerHeight] = useState(160)
  useEffect(() => {
    const element = scroller.current
    if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
  }, [entries, view?.live, chat, composerHeight])
  useEffect(() => {
    const follow = () => {
      stickToBottom.current = true
      if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight
    }
    window.addEventListener(ANSWERED, follow)
    return () => window.removeEventListener(ANSWERED, follow)
  }, [])
  useEffect(() => {
    if (!content) return
    const observer = new ResizeObserver(() => {
      const element = scroller.current
      if (element && stickToBottom.current) element.scrollTop = element.scrollHeight
      if (composer) setComposerHeight(composer.offsetHeight)
    })
    observer.observe(content)
    // The viewport itself changes size when a phone rotates or its keyboard opens.
    if (content.parentElement) observer.observe(content.parentElement)
    if (composer) observer.observe(composer)
    return () => observer.disconnect()
  }, [content, composer])

  const chooseModel = (value: string) => {
    setModel(value)
    localStorage.setItem(MODEL_KEY, value)
  }

  const send = async (text: string, attachments: string[] = [], mentions: number[] = []): Promise<boolean> => {
    if (!model) {
      toast.error(t('No model is available for your account.'))
      return false
    }
    stickToBottom.current = true
    try {
      if (threadId) {
        const sent = await api.send(threadId, text, attachments, model, mentions)
        if (sent?.chat) addChat([sent.chat])
      } else {
        const created = await api.createThread(text, attachments, model)
        setThreads((list) => [created, ...list])
        open(created.id)
        // The server names a new task a few seconds after it starts.
        for (const delay of [5_000, 15_000, 45_000, 100_000]) setTimeout(() => void refreshThreads(), delay)
      }
      return true
    } catch (error) {
      toast.error(t('Could not send the message'), { description: t(message(error)) })
      return false
    }
  }

  const stop = async () => {
    if (!threadId) return
    try {
      await api.stop(threadId)
    } catch (error) {
      toast.error(t('Could not stop the task'), { description: t(message(error)) })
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
      toast.error(t('Could not delete the task'), { description: t(message(error)) })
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
      toast.error(t('Could not load earlier messages'), { description: t(message(error)) })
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

  const modelPicker = { value: model, options: models, onChange: chooseModel }
  const boxSpace = spaceId && spaceId !== 'new' ? spaceId : (threadInfo?.space?.id ?? null)
  const toggleBox = (open: boolean) => {
    setBoxOpen(open)
    localStorage.setItem('ebox-box', open ? 'open' : 'closed')
  }
  // The Space's results, folder, people, and goal close its Box page.
  const spaceSections = (section: SpaceSectionId) =>
    boxSpace ? (
      <SpaceSection
        me={me}
        spaceId={boxSpace}
        section={section}
        onOpenThread={openTask}
        onArchived={() => {
          refreshSpaces()
          open(null)
        }}
      />
    ) : null
  const openTask = (id: string) => {
    window.history.pushState(null, '', `/ebox/t/${id}`)
    setSpaceId(null)
    setPage(null)
    setThreadId(id)
    setMobileBox(false)
  }
  const openMeeting = (id: string | null) => {
    window.history.pushState(null, '', `/ebox/s/${spaceId}${id ? `?meeting=${id}` : ''}`)
    setMeetingId(id)
  }
  const voiceIn = (place: { thread?: string; space?: string }) => ({
    dictation: me.voice.dictation,
    space: place.space,
    onCall: me.voice.call && model ? () => setCall(place) : undefined,
  })
  const canFile = threadId !== null && threadInfo?.id === threadId && !threadInfo.space && me.workspace?.status === 1 && spaces.length > 0
  const leaveDesk = spaces.find((space) => space.template === 'leave')?.id
  const sidebar = (
    <Sidebar
      threads={threads}
      current={threadId}
      page={page}
      onPage={openPage}
      me={me}
      onOpen={open}
      onNew={() => open(null)}
      spaces={spaces}
      directory={directory === 'failed' ? null : directory}
      currentSpace={spaceId}
      onSpace={openSpace}
    />
  )
  const hasEarlier = view?.before !== null && view?.before !== undefined && !noMoreEarlier

  return (
    <div className='flex h-full'>
      <GlassStyles />
      <GlassToaster />
      <aside className='hidden w-72 shrink-0 border-r border-ink/[0.06] bg-surface/60 md:block [@media(max-height:500px)]:hidden'>
        {sidebar}
      </aside>
      {drawer && (
        <div className='fixed inset-0 z-40 md:hidden [@media(max-height:500px)]:block'>
          <button
            type='button'
            aria-label={t('Close menu')}
            className='absolute inset-0 bg-ink/20'
            onClick={() => setDrawer(false)}
          />
          <aside className='absolute inset-y-0 left-0 w-[82%] max-w-80 bg-canvas pt-[env(safe-area-inset-top)] shadow-xl'>
            {sidebar}
          </aside>
        </div>
      )}

      <main className='relative flex min-w-0 flex-1 flex-col'>
        <FundingNotice teamId={me?.workspace?.id} onTeam={() => openPage('team')} />
        <header className='flex items-center gap-2 px-3 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2 md:px-6'>
          <button
            type='button'
            aria-label={t('Open menu')}
            className='t-press t-press--icon rounded-full p-2 text-neutral-700 md:hidden [@media(max-height:500px)]:block'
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
                <TranslatedText text={threadInfo.space.name} />
              </button>
            )}
            {page === 'team' ? t('Team') : page ? '' : spaceId === 'new' ? t('New space') : spaceId ? '' : <TranslatedText text={thread?.title ?? ''} />}
          </h1>
          {threadId && threadInfo?.discussing && (
            <span title={t('Nothing is submitted yet, so nobody is waiting on it.')} className='flex shrink-0 items-center gap-1.5 rounded-full bg-ink/[0.05] px-2.5 py-1 text-[12px] font-medium text-neutral-600'>
              <span className='size-1.5 rounded-full bg-neutral-400' />
              {t('Discussing')}
            </span>
          )}
          {taskSpace && (
            <button
              type='button'
              aria-label={t('Box')}
              aria-pressed={boxOpen}
              className={`t-press t-press--icon hidden rounded-full p-2 lg:block ${boxOpen ? 'bg-ink/[0.06] text-neutral-900' : 'text-neutral-500 hover:bg-ink/[0.05]'}`}
              onClick={() => toggleBox(!boxOpen)}
            >
              <Kanban size={16} />
            </button>
          )}
          {canFile && !filing && !threadInfo.filing && (
            <button
              type='button'
              onClick={() => {
                stickToBottom.current = true
                setFiling(true)
              }}
              className='t-press flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-neutral-600 hover:bg-ink/[0.05] hover:text-neutral-900'
            >
              <FolderSimplePlus size={16} />
              <span className='max-sm:sr-only'>{t('Move to a desk')}</span>
            </button>
          )}
          {threadId && (threadInfo?.can_delete ?? true) && (
            <button
              type='button'
              aria-label={t('Delete conversation')}
              className='t-press t-press--icon rounded-full p-2 text-neutral-500 hover:bg-ink/[0.05] hover:text-neutral-800'
              onClick={() => void remove()}
            >
              <Trash size={16} />
            </button>
          )}
        </header>
        {taskSpace && (
          <div className='flex gap-1 px-3 pb-2 lg:hidden' role='tablist'>
            {[false, true].map((box) => (
              <button
                key={String(box)}
                type='button'
                role='tab'
                aria-selected={mobileBox === box}
                onClick={() => setMobileBox(box)}
                className={`t-press flex-1 rounded-full py-1.5 text-[13px] font-medium ${mobileBox === box ? 'bg-neutral-900 text-surface' : 'bg-ink/[0.04] text-neutral-700'}`}
              >
                {box ? t('Box') : t('Conversation')}
              </button>
            ))}
          </div>
        )}

        {taskSpace && threadId && mobileBox ? (
          <div className='min-h-0 flex-1 lg:hidden'>
            <TaskPanel spaceId={taskSpace} me={me} focus={threadId} onOpenThread={openTask} onOpenBox={() => openSpace(taskSpace)} />
          </div>
        ) : null}
        <div className={`flex min-h-0 flex-1 flex-col ${taskSpace && mobileBox ? 'hidden lg:flex' : ''}`}>
        {page === 'settings' ? (
          <SettingsPage
            me={me}
            models={models}
            onBack={() => window.history.back()}
            onTeam={() => openPage('team')}
            onPrefs={(prefs) => {
              setMe({ ...me, prefs })
              if (prefs.model && models.includes(prefs.model)) chooseModel(prefs.model)
            }}
          />
        ) : page === 'files' ? (
          <AllFiles meId={me.id} spaces={spaces} onOpenDesk={(id) => openSpace(id, 'files')} />
        ) : page === 'rules' ? (
          <RulesPage spaces={spaces} />
        ) : page === 'connections' ? (
          <ConnectionsPage onSpace={openSpace} onSettings={() => openPage('settings')} />
        ) : page === 'company' ? (
          <CompanyPage me={me} first={new URLSearchParams(window.location.search).has('first')} onHome={() => open(null)} />
        ) : page === 'me' ? (
          <MePage me={me} leaveDesk={leaveDesk} onOpenSpace={openSpace} onRules={() => openPage('rules')} />
        ) : page === 'team' ? (
          <TeamPage me={me} onBack={() => open(null)} onChanged={reload} onVoice={(voice) => setMe({ ...me, voice })} />
        ) : spaceId === 'new' ? (
          <div className='min-h-0 flex-1 overflow-y-auto'>
            <div className='mx-auto w-full max-w-3xl px-4 pt-2 pb-8 md:px-6'>
              <SpaceForm
                me={me}
                directory={directory === 'failed' ? null : directory}
                onSaved={(id) => {
                  refreshSpaces()
                  openSpace(id)
                }}
                onCancel={() => open(null)}
              />
            </div>
          </div>
        ) : spaceId ? (
          <BoxPage key={spaceId} me={me} spaceId={spaceId} model={modelPicker} onOpenThread={openTask} meeting={meetingId} onMeeting={openMeeting} onCall={voiceIn({ space: spaceId }).onCall} onConnections={me.workspace?.role === 'admin' ? () => openPage('connections') : undefined} sections={spaceSections} onRules={() => openPage('rules')} />
        ) : threadId ? (
          <>
            <div
              ref={scroller}
              className='min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]'
              // What is scrolled into view stops above the message box, not behind it.
              style={{ scrollPaddingBottom: composerHeight + 16 }}
              // Only the reader leaves the bottom, by touch, wheel, or keys: content that grows or
              // folds after we scrolled (translations, cards, thinking) moves it too, and must not count.
              onWheel={() => (lastScrollInput.current = Date.now())}
              onTouchMove={() => (lastScrollInput.current = Date.now())}
              onKeyDown={() => (lastScrollInput.current = Date.now())}
              // Someone selecting words is reading them: what grows below may not push them away.
              onPointerUp={() => {
                if (window.getSelection()?.toString()) stickToBottom.current = false
              }}
              onScroll={(event) => {
                const element = event.currentTarget
                if (element.scrollHeight - element.scrollTop - element.clientHeight < 80) stickToBottom.current = true
                else if (Date.now() - lastScrollInput.current < 1000) stickToBottom.current = false
              }}
            >
              <div ref={setContent} className='mx-auto w-full max-w-3xl px-4 pt-4 md:px-6' style={{ paddingBottom: composerHeight + 32 }}>
                {hasEarlier && (
                  <div className='mb-4 flex justify-center'>
                    <Button size='sm' onClick={() => void loadEarlier()}>
                      {t('Load earlier messages')}
                    </Button>
                  </div>
                )}
                {view ? (
                  <>
                    <Transcript
                      threadId={threadId}
                      entries={entries}
                      live={view.live}
                      chat={chat}
                      people={people}
                      // Ebox reads unread chat with the next message, so only the files need sending along.
                      onHandOver={threadInfo?.read_only ? undefined : (message) => void send(t('@Ebox please reply to my message above.'), message.attachments.map((file) => file.id))}
                      withdrawn={threadInfo?.withdrawn}
                      manager={managesDesk}
                      readOnly={threadInfo?.read_only}
                      me={me ?? undefined}
                    />
                    {deskSpace && threadInfo?.request && !threadInfo.read_only && (
                      <RequestCard
                        key={`${threadId}:${JSON.stringify(threadInfo.request)}`}
                        threadId={threadId}
                        spaceId={deskSpace}
                        template={spaces.find((space) => space.id === deskSpace)?.template}
                        request={threadInfo.request}
                        running={running}
                        onSubmitted={(task) => {
                          toast.success(t('Submitted as #{{number}}', { number: task.number }), { description: t('You can take it back until someone decides.') })
                          window.dispatchEvent(new Event(SPACE_CHANGED))
                          void refreshThreads()
                        }}
                        onDropped={() => window.dispatchEvent(new Event(SPACE_CHANGED))}
                      />
                    )}
                    {canFile && (filing || threadInfo.filing) && (
                      <FilingCard
                        key={threadInfo.filing ?? 'own'}
                        threadId={threadId}
                        running={running}
                        onMoved={(desk) => {
                          toast.success(t('Moved to {{desk}}', { desk }))
                          setMoves((count) => count + 1)
                          void refreshThreads()
                        }}
                        onClose={() => {
                          setFiling(false)
                          if (threadInfo.filing) void api.dropFiling(threadId).then(() => window.dispatchEvent(new Event(SPACE_CHANGED)), (error: unknown) => toast.error(t(message(error))))
                        }}
                      />
                    )}
                    <ComputerTrail threadId={threadId} />
                  </>
                ) : (
                  <p className='text-[13px] text-neutral-400'>{t('Loading…')}</p>
                )}
              </div>
            </div>
            <div ref={setComposer} className='pointer-events-none absolute inset-x-0 bottom-0 px-3 pb-[max(env(safe-area-inset-bottom),0.75rem)] md:px-6'>
              <div className='pointer-events-auto mx-auto w-full max-w-3xl'>
                {threadInfo?.read_only ? (
                  <p className='rounded-2xl bg-surface/90 px-4 py-3 text-center text-[13px] text-neutral-500 shadow-sm'>
                    {t('You can view this space but not write in it.')}
                  </p>
                ) : (
                  <Composer
                    running={running}
                    onSend={send}
                    onStop={() => void stop()}
                    model={modelPicker}
                    people={deskSpace ? people : undefined}
                    voice={voiceIn({ thread: threadId, space: deskSpace })}
                    placeholder={deskSpace ? t('Ask Ebox, or @ a teammate to message them') : undefined}
                  />
                )}
              </div>
            </div>
          </>
        ) : !me.workspace && !teamLater ? (
          <NameTeam onLater={() => setTeamLater(true)} />
        ) : me.workspace?.status === 1 && me.workspace.role !== 'admin' && !homeAsked ? (
          // An employee lands on what is about them; asking Ebox is one tap away.
          <div className='flex min-h-0 flex-1 flex-col'>
            <div className='mx-auto w-full max-w-3xl px-4 pb-2 md:px-6'>
              <button
                type='button'
                onClick={() => setHomeAsked(true)}
                className='w-full rounded-2xl border border-ink/[0.07] bg-surface/80 px-4 py-3 text-left text-[14px] text-neutral-500 shadow-[0_1px_2px_rgba(0,0,0,0.03)] t-hover hover:bg-surface'
              >
                {t('Ask Ebox anything, or drop a file…')}
              </button>
            </div>
            <MePage me={me} leaveDesk={leaveDesk} onOpenSpace={openSpace} onRules={() => openPage('rules')} />
          </div>
        ) : (
          <div className='min-h-0 flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),1.5rem)]'>
            <div className='mx-auto w-full max-w-2xl pt-[12vh]'>
              {me.workspace?.status === 1 && <CompanyNudge onOpen={() => openPage('company')} />}
              <h2 className='mb-6 text-center text-[26px] font-semibold tracking-tight text-neutral-900'>
                {t('What should I work on?')}
              </h2>
              <Composer running={false} autoFocus onSend={send} onStop={() => undefined} model={modelPicker} voice={voiceIn({})} />
              <div className='mt-4 flex flex-wrap justify-center gap-2'>
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type='button'
                    onClick={() => void send(t(suggestion))}
                    className='t-press rounded-full border border-ink/[0.07] bg-surface/70 px-3.5 py-1.5 text-[13px] text-neutral-600 hover:bg-surface hover:text-neutral-900'
                  >
                    {t(suggestion)}
                  </button>
                ))}
              </div>
              <div className='mt-8'>
                <UploadInbox me={me} onOpenSpace={openSpace} onRules={() => openPage('rules')} />
              </div>
            </div>
            <div className='mx-auto mt-10 w-full max-w-5xl'>
              {me.workspace?.status === 1 && (
                <AgentGallery
                  directory={directory}
                  onRetry={refreshSpaces}
                  onOpenSpace={(id) => {
                    refreshSpaces()
                    openSpace(id)
                  }}
                />
              )}
            </div>
          </div>
        )}
        </div>
      </main>
      {taskSpace && threadId && boxOpen && (
        <aside className='hidden w-[380px] shrink-0 border-l border-ink/[0.06] bg-surface/70 pt-[env(safe-area-inset-top)] lg:block'>
          <TaskPanel
            key={taskSpace}
            spaceId={taskSpace}
            me={me}
            focus={threadId}
            onOpenThread={openTask}
            onOpenBox={() => openSpace(taskSpace)}
            onClose={() => toggleBox(false)}
          />
        </aside>
      )}

      <FileViewer me={me} model={model} onOpenThread={openTask} onRules={() => openPage('rules')} />
      {call && (
        <VoiceCall
          me={me}
          model={model}
          thread={call.thread}
          space={call.space}
          onClose={(used) => {
            setCall(null)
            void refreshThreads()
            if (used && used !== threadId) openTask(used)
          }}
        />
      )}
      <GlassDialog alert controller={confirmDelete.controller}>
        <GlassDialogContent>
          <GlassDialogTitle>{t('Delete this conversation?')}</GlassDialogTitle>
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
