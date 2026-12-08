import { useCallback, useEffect, useRef } from 'react'

import {
  parseStoryboardDraft,
  serializeStoryboardDraft,
  useCreateStore,
  type StoryboardDraft,
} from '@/stores/create-store'
import { usePlaygroundStore } from '@/stores/playground-store'

import {
  appendConversationMessages,
  createConversation,
  createProject,
  deleteConversation,
  getConversation,
  getProject,
  listConversationMessages,
  listConversations,
  listConversationsSince,
  listProjects,
  putConversationMessages,
  updateConversation,
  updateProject,
  type PlaygroundRun,
  type ServerConversation,
  type ServerConversationMessageInput,
  type ServerMessage,
  type ServerProject,
} from '../api'
import {
  createChatSession,
  createStudioSession,
  getMessageContent,
  hasSessionContent,
  isChatSession,
  isLegacyModelSwitchMarker,
  isStudioSession,
  MAX_SESSION_RUNS,
  type ChatSession,
  type PlaygroundSession,
  type StudioRunSummary,
  type StudioSession,
} from '../lib'
import type { Message } from '../types'

const SYNC_DEBOUNCE_MS = 300
const CONVERSATION_POLL_MS = 60_000
const APPEND_BATCH_SIZE = 40

type ToolPayload = {
  managedTool?: Message['managedTool']
  sources?: Message['sources']
  modelChangeFrom?: string
  modelChangeTo?: string
  reasoning?: Message['reasoning']
}

export function toServerMessages(
  messages: Message[]
): ServerConversationMessageInput[] {
  return messages
    .filter(
      (message) => message.from === 'user' || message.from === 'assistant'
    )
    .filter(
      (message) =>
        message.status !== 'loading' && message.status !== 'streaming'
    )
    .map((message) => {
      const tool: ToolPayload = {}
      if (message.managedTool) tool.managedTool = message.managedTool
      if (message.sources?.length) tool.sources = message.sources
      if (message.reasoning) tool.reasoning = message.reasoning
      const hasTool = Object.keys(tool).length > 0
      const content = getMessageContent(message)
      const contentParts: unknown[] = []
      for (const attachment of message.attachments ?? []) {
        if (!attachment.assetId) continue
        contentParts.push({
          type: 'file',
          mediaType: attachment.mimeType,
          filename: attachment.name,
          url: `/api/playground/assets/${attachment.assetId}/content`,
        })
      }
      if (contentParts.length > 0 && content) {
        contentParts.push({ type: 'text', text: content })
      }
      return {
        role: message.from,
        content,
        content_json: contentParts.length > 0 ? contentParts : undefined,
        model: message.model || undefined,
        client_key: message.key,
        source: 'web',
        created_at:
          message.createdAt && message.createdAt > 1_000_000_000_000
            ? Math.floor(message.createdAt / 1000)
            : message.createdAt || undefined,
        tool_json: hasTool ? tool : undefined,
      }
    })
}

function parseToolJson(raw?: string): ToolPayload {
  if (!raw) return {}
  try {
    return JSON.parse(raw) as ToolPayload
  } catch {
    return {}
  }
}

function fromServerMessages(items: ServerMessage[]): Message[] {
  return items
    .map((item, index) => {
      let from: Message['from'] = 'user'
      if (item.role === 'assistant') from = 'assistant'
      else if (item.role === 'system') from = 'system'
      const tool = parseToolJson(item.tool_json)
      const createdAt =
        item.created_at && item.created_at < 1_000_000_000_000
          ? item.created_at * 1000
          : item.created_at || Date.now()
      return {
        key: item.client_key || `srv-${item.id || index}`,
        from,
        versions: [
          { id: `v-${item.id || index}`, content: item.content || '' },
        ],
        status: 'complete' as const,
        createdAt,
        model: item.model || undefined,
        managedTool: tool.managedTool,
        sources: tool.sources,
        modelChangeFrom: tool.modelChangeFrom,
        modelChangeTo: tool.modelChangeTo,
        reasoning: tool.reasoning,
      }
    })
    .filter((message) => !isLegacyModelSwitchMarker(message))
}

function parsePreviewUrls(raw?: string): string[] | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return undefined
    return parsed
      .filter((item): item is string => typeof item === 'string')
      .slice(0, 12)
  } catch {
    return undefined
  }
}

function parseRunTags(raw?: string): string[] | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return undefined
    const tags = parsed.filter(
      (item): item is string => typeof item === 'string'
    )
    return tags.length > 0 ? tags : undefined
  } catch {
    return undefined
  }
}

function runsFromServer(runs: PlaygroundRun[]): StudioRunSummary[] {
  return runs.map((run) => ({
    id: run.id,
    model: run.model,
    prompt: run.prompt,
    resultUrl: run.result_url,
    assetId: run.asset_id,
    taskId: run.task_id,
    batchId: run.batch_id || undefined,
    paramsJson: run.params_json || undefined,
    favorite: run.favorite === true ? true : undefined,
    tags: parseRunTags(run.tags),
    folder: run.folder || undefined,
    createdAt: run.created_at ? run.created_at * 1000 : undefined,
  }))
}

function studioProjectFingerprint(session: StudioSession): string {
  return JSON.stringify([
    session.title,
    session.model,
    session.group,
    session.lastPrompt ?? '',
    session.previewUrls ?? [],
    Boolean(session.pinned),
  ])
}

function studioFromServerProject(
  project: ServerProject,
  runs: PlaygroundRun[] = []
): StudioSession | null {
  if (
    project.modality !== 'image' &&
    project.modality !== 'video' &&
    project.modality !== 'audio'
  ) {
    return null
  }
  const previewUrls = parsePreviewUrls(project.preview_urls)
  const runSummaries = runsFromServer(runs)
  const fromRuns = runSummaries
    .map((run) => run.resultUrl)
    .filter((url): url is string => Boolean(url))
  const mergedPreviews = [...(previewUrls ?? []), ...fromRuns]
    .filter((url, index, all) => all.indexOf(url) === index)
    .slice(0, 12)
  const session = createStudioSession(project.modality, {
    id: project.client_key || `cloud_proj_${project.id}`,
    serverId: project.id,
    title: project.title || undefined,
    model: project.model || '',
    group: project.group || '',
    lastPrompt: project.last_prompt || undefined,
    previewUrls: mergedPreviews.length ? mergedPreviews : undefined,
    runs: runSummaries,
    isDraft: false,
    createdAt: (project.created_at || 0) * 1000 || Date.now(),
    updatedAt: (project.updated_at || 0) * 1000 || Date.now(),
  })
  session.pinned = Boolean(project.pinned)
  return session
}

function chatSessionFromServerConversation(
  item: ServerConversation,
  messages: Message[]
): ChatSession {
  let duoMeta: ChatSession['duoMeta']
  if (item.meta_json) {
    try {
      const meta = JSON.parse(item.meta_json) as {
        answerModels?: string[]
        summaryModel?: string
      }
      if (Array.isArray(meta.answerModels)) {
        duoMeta = {
          answerModels: meta.answerModels.filter(
            (m): m is string => typeof m === 'string'
          ),
          summaryModel:
            typeof meta.summaryModel === 'string' ? meta.summaryModel : '',
        }
      }
    } catch {
      duoMeta = undefined
    }
  }
  const session = createChatSession({
    id: `cloud_${item.id}`,
    serverId: item.id,
    title: item.title || 'Cloud chat',
    model: item.model || '',
    group: item.group || '',
    messages,
    kind: item.kind === 'duo' ? 'duo' : 'chat',
    duoMeta,
    memorySummary: item.summary || undefined,
    memorySummaryTailKey: item.summary_tail_key || undefined,
    isDraft: false,
    createdAt: (item.created_at || 0) * 1000 || Date.now(),
    updatedAt: (item.updated_at || 0) * 1000 || Date.now(),
  })
  session.pinned = Boolean(item.pinned)
  return session
}

export function patchSessionById(
  sessionId: string,
  patch: Partial<PlaygroundSession>
): void {
  const state = usePlaygroundStore.getState()
  usePlaygroundStore.setState({
    sessions: state.sessions.map((item) =>
      item.id === sessionId
        ? ({ ...item, ...patch } as PlaygroundSession)
        : item
    ),
  })
}

type LegacyChatMigrationOperations = {
  getConversation: typeof getConversation
  createConversation: typeof createConversation
  deleteConversation: typeof deleteConversation
  putConversationMessages: typeof putConversationMessages
  appendConversationMessages: typeof appendConversationMessages
  patchSession: typeof patchSessionById
  getSession: (sessionId: string) => PlaygroundSession | undefined
}

/** Move pre-AI-SDK browser transcripts into boxai-chat exactly once. */
export async function migrateLegacyNormalChats(
  candidates: PlaygroundSession[],
  operations: LegacyChatMigrationOperations
): Promise<void> {
  for (const legacy of candidates) {
    if (
      !isChatSession(legacy) ||
      legacy.kind === 'duo' ||
      finalizedChatMessages(legacy.messages).length === 0
    ) {
      continue
    }
    try {
      let serverId = legacy.serverId
      const localMessages = toServerMessages(
        finalizedChatMessages(legacy.messages)
      )
      if (serverId) {
        const remote = await operations.getConversation(serverId)
        if (Number(remote.conversation.revision ?? 0) > 0) {
          operations.patchSession(legacy.id, { messages: [], isDraft: false })
          continue
        }
        const remoteKeys = new Set(
          remote.messages
            .map((message) => message.client_key)
            .filter((key): key is string => Boolean(key))
        )
        const remoteUnkeyedFingerprints = new Set(
          remote.messages
            .filter((message) => !message.client_key)
            .map((message) => `${message.role}\u0000${message.content}`)
        )
        const pending = localMessages.filter(
          (message) =>
            !(
              (message.client_key && remoteKeys.has(message.client_key)) ||
              remoteUnkeyedFingerprints.has(
                `${message.role}\u0000${message.content}`
              )
            )
        )
        for (
          let index = 0;
          index < pending.length;
          index += APPEND_BATCH_SIZE
        ) {
          await operations.appendConversationMessages(
            serverId,
            pending.slice(index, index + APPEND_BATCH_SIZE),
            { longMemory: false }
          )
        }
      } else {
        const created = await operations.createConversation({
          title: legacy.title,
          model: legacy.model,
          group: legacy.group,
          kind: 'chat',
          source: 'web',
        })
        serverId = created.id
        try {
          await operations.putConversationMessages(serverId, localMessages)
        } catch (error) {
          await operations.deleteConversation(serverId).catch(() => undefined)
          throw error
        }
      }
      const current = operations.getSession(legacy.id)
      if (current?.serverId && current.serverId !== serverId) continue
      operations.patchSession(legacy.id, {
        serverId,
        messages: [],
        isDraft: false,
      })
    } catch {
      // Keep the local transcript intact and retry after the next login.
    }
  }
}

type ChatSyncState = {
  reconciled: boolean
  maxServerMsgId: number
  /** client_key -> content fingerprint of turns known to exist server-side. */
  acked: Map<string, string>
  lastMetaFingerprint: string
  lastLocalFingerprint: string
  inflight: boolean
  rerun: boolean
}

function freshChatSyncState(): ChatSyncState {
  return {
    reconciled: false,
    maxServerMsgId: 0,
    acked: new Map(),
    lastMetaFingerprint: '',
    lastLocalFingerprint: '',
    inflight: false,
    rerun: false,
  }
}

function finalizedChatMessages(messages: Message[]): Message[] {
  return messages.filter(
    (message) =>
      (message.from === 'user' || message.from === 'assistant') &&
      message.status !== 'loading' &&
      message.status !== 'streaming'
  )
}

function chatMetaFingerprint(session: ChatSession): string {
  return JSON.stringify([
    session.title,
    session.model,
    session.group,
    session.kind === 'duo' ? 'duo' : 'chat',
    session.duoMeta ?? null,
    session.pinned ?? false,
  ])
}

function chatLocalFingerprint(session: ChatSession): string {
  const finalized = finalizedChatMessages(session.messages)
  let contentBytes = 0
  for (const message of finalized) {
    contentBytes += getMessageContent(message).length
  }
  return `${finalized.length}:${finalized.at(-1)?.key ?? ''}:${contentBytes}:${chatMetaFingerprint(session)}`
}

/** Append cross-device turns pulled from the server onto the local cache. */
function mergeRemoteMessagesIntoSession(
  sessionId: string,
  remote: Message[]
): void {
  if (remote.length === 0) return
  const state = usePlaygroundStore.getState()
  usePlaygroundStore.setState({
    sessions: state.sessions.map((item) => {
      if (item.id !== sessionId || !isChatSession(item)) return item
      const known = new Set(item.messages.map((message) => message.key))
      const additions = remote.filter((message) => !known.has(message.key))
      if (additions.length === 0) return item
      return {
        ...item,
        messages: [...item.messages, ...additions],
        isDraft: false,
        updatedAt: Date.now(),
      }
    }),
  })
}

/**
 * Cloud sync for chat + studio sessions. Chat threads are server-first for
 * logged-in users:
 * - user/assistant turns are appended per turn (client_key idempotent) as soon
 *   as they finalize; local edits/regenerates fall back to a snapshot replace
 * - opening a thread and window focus pull turns written by other devices
 * - the thread list is polled with an updated_at cursor to pick up new threads
 * - Studio projects keep the debounced metadata push
 * - pre-agent local transcripts are imported once, then removed from Zustand
 */
export function useSessionCloudSync(userId?: number) {
  const isAuthenticated = userId !== undefined
  const sessions = usePlaygroundStore((state) => state.sessions)
  const activeChatId = usePlaygroundStore(
    (state) => state.activeSessionByModality.chat
  )
  const timerRef = useRef<number | null>(null)
  const inflightRef = useRef(false)
  const importedRef = useRef(false)
  const chatStatesRef = useRef<Map<string, ChatSyncState>>(new Map())
  const studioFingerprintRef = useRef<Map<string, string>>(new Map())
  const convCursorRef = useRef<number>(0)

  useEffect(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
    inflightRef.current = false
    importedRef.current = false
    chatStatesRef.current.clear()
    studioFingerprintRef.current.clear()
    convCursorRef.current = 0
  }, [userId])

  const reconcileDuoSession = useCallback(
    async (sessionId: string, options?: { pull?: boolean }) => {
      if (!isAuthenticated) return
      const findSession = () => {
        const found = usePlaygroundStore
          .getState()
          .sessions.find((item) => item.id === sessionId)
        return found && isChatSession(found) && found.kind === 'duo'
          ? found
          : undefined
      }
      let session = findSession()
      if (!session) return

      let st = chatStatesRef.current.get(sessionId)
      if (!st) {
        st = freshChatSyncState()
        chatStatesRef.current.set(sessionId, st)
      }
      if (st.inflight) {
        st.rerun = true
        return
      }
      st.inflight = true
      try {
        let serverId = session.serverId
        const meta = session.duoMeta
          ? {
              answerModels: session.duoMeta.answerModels,
              summaryModel: session.duoMeta.summaryModel,
            }
          : undefined
        if (!serverId) {
          if (finalizedChatMessages(session.messages).length === 0) return
          const created = await createConversation({
            title: session.title,
            model: session.model,
            group: session.group,
            kind: 'duo',
            meta_json: meta,
            source: 'web',
          })
          serverId = created.id
          patchSessionById(session.id, { serverId, isDraft: false })
          st.reconciled = true
          st.lastMetaFingerprint = chatMetaFingerprint(session)
        }

        if (!st.reconciled || options?.pull) {
          if (!st.reconciled) {
            st.maxServerMsgId = 0
            st.acked = new Map()
          }
          const fetched: ServerMessage[] = []
          for (;;) {
            const page = await listConversationMessages(serverId, {
              since_id: st.maxServerMsgId,
              limit: 200,
            })
            fetched.push(...page.messages)
            const tail = page.messages.at(-1)
            if (tail) {
              st.maxServerMsgId = tail.id
            }
            if (!page.has_more) break
          }
          const localKeys = new Set(session.messages.map((m) => m.key))
          const remoteOnly: ServerMessage[] = []
          for (const item of fetched) {
            const key = item.client_key || `srv-${item.id}`
            st.acked.set(key, item.content || '')
            if (!localKeys.has(key)) remoteOnly.push(item)
          }
          st.reconciled = true
          if (remoteOnly.length > 0) {
            mergeRemoteMessagesIntoSession(
              sessionId,
              fromServerMessages(remoteOnly)
            )
            session = findSession()
            if (!session) return
          }
        }

        // Local rewrite (edit / regenerate / delete) invalidates append-only
        // sync; fall back to a full snapshot replace.
        const finalized = finalizedChatMessages(session.messages)
        const localByKey = new Map(
          finalized.map((message) => [message.key, message])
        )
        let rewritten = false
        for (const [key, ackedContent] of st.acked) {
          const local = localByKey.get(key)
          if (!local || getMessageContent(local) !== ackedContent) {
            rewritten = true
            break
          }
        }

        if (rewritten) {
          await putConversationMessages(serverId, toServerMessages(finalized))
          // The replace renumbers seqs and the server wipes the rolling
          // summary; drop the local copy too, or payload-builder keeps
          // substituting a summary of the pre-edit turns for real history.
          patchSessionById(sessionId, {
            memorySummary: undefined,
            memorySummaryTailKey: undefined,
          })
          st.acked = new Map(
            finalized.map((message) => [
              message.key,
              getMessageContent(message),
            ])
          )
          // Server ids were recreated by the replace; refetch on next pull.
          st.reconciled = false
          st.maxServerMsgId = 0
        } else {
          const pending = finalized.filter(
            (message) => !st.acked.has(message.key)
          )
          for (let i = 0; i < pending.length; i += APPEND_BATCH_SIZE) {
            const batch = pending.slice(i, i + APPEND_BATCH_SIZE)
            const result = await appendConversationMessages(
              serverId,
              toServerMessages(batch),
              { longMemory: false }
            )
            for (const message of batch) {
              st.acked.set(message.key, getMessageContent(message))
            }
            for (const inserted of result.messages) {
              if (inserted.id > st.maxServerMsgId) {
                st.maxServerMsgId = inserted.id
              }
            }
          }
        }

        const metaFingerprint = chatMetaFingerprint(session)
        if (metaFingerprint !== st.lastMetaFingerprint) {
          await updateConversation(serverId, {
            title: session.title,
            model: session.model,
            group: session.group,
            kind: 'duo',
            meta_json: meta,
            pinned: session.pinned ?? false,
          })
          st.lastMetaFingerprint = metaFingerprint
        }
        st.lastLocalFingerprint = chatLocalFingerprint(session)
      } catch {
        // Offline / API errors are non-fatal; retry on the next store change.
      } finally {
        st.inflight = false
        if (st.rerun) {
          st.rerun = false
          void reconcileDuoSession(sessionId, options)
        }
      }
    },
    [isAuthenticated]
  )

  const syncStudioSession = useCallback(
    async (session: StudioSession) => {
      if (!isAuthenticated) return
      if (!hasSessionContent(session)) return
      const fingerprint = studioProjectFingerprint(session)
      try {
        let serverId = session.serverId
        if (!serverId) {
          const created = await createProject({
            modality: session.modality,
            title: session.title,
            model: session.model,
            group: session.group,
            client_key: session.id,
            last_prompt: session.lastPrompt,
            preview_urls: session.previewUrls,
            pinned: Boolean(session.pinned),
          })
          serverId = created.id
          patchSessionById(session.id, { serverId, isDraft: false })
          studioFingerprintRef.current.set(session.id, fingerprint)
        } else if (
          studioFingerprintRef.current.get(session.id) !== fingerprint
        ) {
          await updateProject(serverId, {
            title: session.title,
            model: session.model,
            group: session.group,
            last_prompt: session.lastPrompt,
            preview_urls: session.previewUrls,
            pinned: Boolean(session.pinned),
          })
          studioFingerprintRef.current.set(session.id, fingerprint)
        }
      } catch {
        // Best-effort.
      }
    },
    [isAuthenticated]
  )

  // Debounced push is only for the browser-owned Duo and Studio modes.
  // Normal chat is exclusively hydrated and mutated by useAgentChat.
  useEffect(() => {
    if (!isAuthenticated) return
    if (timerRef.current != null) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      const state = usePlaygroundStore.getState()
      for (const session of state.sessions) {
        if (isChatSession(session) && session.kind === 'duo') {
          if (session.messages.length === 0 && !session.serverId) continue
          const st = chatStatesRef.current.get(session.id)
          if (st && st.lastLocalFingerprint === chatLocalFingerprint(session)) {
            continue
          }
          void reconcileDuoSession(session.id)
        } else if (isStudioSession(session) && hasSessionContent(session)) {
          void syncStudioSession(session)
        }
      }
    }, SYNC_DEBOUNCE_MS)

    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current)
    }
  }, [isAuthenticated, sessions, reconcileDuoSession, syncStudioSession])

  // Opening a Duo thread pulls turns other devices appended since last seen.
  // useAgentChat independently hydrates normal AI SDK threads.
  useEffect(() => {
    if (!isAuthenticated || !activeChatId) return
    const active = usePlaygroundStore
      .getState()
      .sessions.find((session) => session.id === activeChatId)
    if (active && isChatSession(active) && active.kind === 'duo') {
      void reconcileDuoSession(activeChatId, { pull: true })
    }
  }, [isAuthenticated, activeChatId, reconcileDuoSession])

  // Thread-list cursor poll (focus + interval): metadata changes, new threads.
  useEffect(() => {
    if (!isAuthenticated) return

    const pullConversationList = async () => {
      if (convCursorRef.current === 0) return // wait for the initial import
      try {
        const { items } = await listConversationsSince(convCursorRef.current)
        if (items.length === 0) return
        for (const item of items) {
          convCursorRef.current = Math.max(
            convCursorRef.current,
            item.updated_at
          )
        }
        const state = usePlaygroundStore.getState()
        const additions: PlaygroundSession[] = []
        for (const item of items) {
          const local = state.sessions.find(
            (s) => isChatSession(s) && s.serverId === item.id
          )
          if (local && isChatSession(local)) {
            const remoteUpdatedAt = (item.updated_at || 0) * 1000
            if (remoteUpdatedAt > local.updatedAt) {
              patchSessionById(local.id, {
                title: item.title || local.title,
                pinned: Boolean(item.pinned),
                memorySummary: item.summary || undefined,
                memorySummaryTailKey: item.summary_tail_key || undefined,
              })
              if (
                local.kind === 'duo' &&
                local.id ===
                  usePlaygroundStore.getState().activeSessionByModality.chat
              ) {
                void reconcileDuoSession(local.id, { pull: true })
              }
            }
            continue
          }
          if (state.sessions.some((s) => s.id === `cloud_${item.id}`)) continue
          additions.push(chatSessionFromServerConversation(item, []))
        }
        if (additions.length > 0) {
          const latest = usePlaygroundStore.getState()
          usePlaygroundStore.setState({
            sessions: [...additions, ...latest.sessions],
          })
        }
      } catch {
        // Poll failures are non-fatal.
      }
    }

    const onFocus = () => void pullConversationList()
    window.addEventListener('focus', onFocus)
    const interval = window.setInterval(
      () => void pullConversationList(),
      CONVERSATION_POLL_MS
    )
    return () => {
      window.removeEventListener('focus', onFocus)
      window.clearInterval(interval)
    }
  }, [isAuthenticated, reconcileDuoSession])

  // One-shot pull of remote conversations + projects after login.
  useEffect(() => {
    if (!isAuthenticated || importedRef.current || inflightRef.current) return
    inflightRef.current = true
    void (async () => {
      const importStartedAt = Date.now()
      try {
        let state = usePlaygroundStore.getState()

        // Converge browser-owned chats from releases before the AI SDK cutover.
        // Once copied, the durable transcript lives only in boxai-chat. Bound
        // agent-managed threads are already authoritative and only need their
        // stale local mirror removed.
        await migrateLegacyNormalChats(state.sessions, {
          getConversation,
          createConversation,
          deleteConversation,
          putConversationMessages,
          appendConversationMessages,
          patchSession: patchSessionById,
          getSession: (sessionId) =>
            usePlaygroundStore
              .getState()
              .sessions.find((session) => session.id === sessionId),
        })

        state = usePlaygroundStore.getState()
        const existingProjectServerIds = new Set(
          state.sessions
            .filter(isStudioSession)
            .map((session) => session.serverId)
            .filter((id): id is number => typeof id === 'number')
        )
        const existingClientKeys = new Set(state.sessions.map((s) => s.id))
        const additions: PlaygroundSession[] = []

        const { items: convItems, total: convTotal } = await listConversations({
          page_size: 50,
        })
        for (const item of convItems.slice(0, 40)) {
          const existing = state.sessions.find(
            (session) => isChatSession(session) && session.serverId === item.id
          )
          if (existing && isChatSession(existing)) {
            const remote = chatSessionFromServerConversation(
              item,
              existing.messages
            )
            if (existing.kind === 'duo') {
              // Duo metadata is browser-owned and may still be waiting for
              // the debounced push. Only hydrate its server-owned memory
              // fields here so an older list snapshot cannot undo that push.
              patchSessionById(existing.id, {
                memorySummary: remote.memorySummary,
                memorySummaryTailKey: remote.memorySummaryTailKey,
                isDraft: false,
              })
              continue
            }
            patchSessionById(existing.id, {
              title: remote.title,
              model: remote.model,
              group: remote.group,
              kind: remote.kind,
              duoMeta: remote.duoMeta,
              memorySummary: remote.memorySummary,
              memorySummaryTailKey: remote.memorySummaryTailKey,
              pinned: remote.pinned,
              isDraft: false,
              createdAt: remote.createdAt,
              updatedAt: remote.updatedAt,
            })
            continue
          }
          // Messages hydrate lazily when the thread is opened (activation pull).
          additions.push(chatSessionFromServerConversation(item, []))
        }

        const { items: projectItems, total: projectTotal } = await listProjects(
          {
            page_size: 50,
            include_runs: true,
          }
        )
        const hydrateRemoteStoryboard = (sessionId: string, raw?: string) => {
          const parsed = parseStoryboardDraft(raw)
          if (parsed) {
            useCreateStore.getState().hydrateStoryboard(sessionId, parsed)
          }
        }
        for (const item of projectItems.slice(0, 40)) {
          if (existingProjectServerIds.has(item.id)) {
            const local = state.sessions.find(
              (s) => isStudioSession(s) && s.serverId === item.id
            )
            if (local && isStudioSession(local)) {
              const nextPinned = Boolean(item.pinned)
              if (Boolean(local.pinned) !== nextPinned) {
                patchSessionById(local.id, { pinned: nextPinned })
              }
              studioFingerprintRef.current.set(
                local.id,
                studioProjectFingerprint({ ...local, pinned: nextPinned })
              )
              hydrateRemoteStoryboard(local.id, item.storyboard_json)
            }
            continue
          }
          if (item.client_key && existingClientKeys.has(item.client_key)) {
            // Bind local session to cloud id without duplicating.
            const local = state.sessions.find((s) => s.id === item.client_key)
            if (local && isStudioSession(local)) {
              const nextPinned = Boolean(item.pinned)
              if (!local.serverId || Boolean(local.pinned) !== nextPinned) {
                patchSessionById(local.id, {
                  serverId: item.id,
                  isDraft: false,
                  pinned: nextPinned,
                })
              }
              existingProjectServerIds.add(item.id)
              studioFingerprintRef.current.set(
                local.id,
                studioProjectFingerprint({ ...local, pinned: nextPinned })
              )
              hydrateRemoteStoryboard(local.id, item.storyboard_json)
            }
            continue
          }
          let runs: PlaygroundRun[] = []
          if (Array.isArray(item.runs)) {
            runs = item.runs
          } else {
            try {
              const detail = await getProject(item.id)
              runs = detail.runs ?? []
            } catch {
              runs = []
            }
          }
          const session = studioFromServerProject(item, runs)
          if (session) {
            studioFingerprintRef.current.set(
              session.id,
              studioProjectFingerprint(session)
            )
            additions.push(session)
            hydrateRemoteStoryboard(session.id, item.storyboard_json)
          }
        }

        const latest = usePlaygroundStore.getState()
        const conversationIds = new Set(convItems.map((item) => item.id))
        const projectIds = new Set(projectItems.map((item) => item.id))
        const completeConversationList = convItems.length >= convTotal
        const completeProjectList = projectItems.length >= projectTotal
        const retained = latest.sessions.filter((session) => {
          if (
            completeConversationList &&
            isChatSession(session) &&
            session.serverId
          ) {
            return (
              session.updatedAt >= importStartedAt ||
              conversationIds.has(session.serverId)
            )
          }
          if (
            completeProjectList &&
            isStudioSession(session) &&
            session.serverId
          ) {
            return projectIds.has(session.serverId)
          }
          return true
        })
        const retainedIds = new Set(retained.map((session) => session.id))
        for (const session of latest.sessions) {
          if (retainedIds.has(session.id)) continue
          chatStatesRef.current.delete(session.id)
          studioFingerprintRef.current.delete(session.id)
        }
        const sessions = [...additions, ...retained]
        const activeSessionByModality = {
          ...latest.activeSessionByModality,
        }
        for (const modality of ['chat', 'image', 'video', 'audio'] as const) {
          const activeId = activeSessionByModality[modality]
          if (activeId && sessions.some((session) => session.id === activeId)) {
            continue
          }
          activeSessionByModality[modality] =
            sessions.find((session) => session.modality === modality)?.id ??
            null
        }
        usePlaygroundStore.setState({ sessions, activeSessionByModality })
        importedRef.current = true
        convCursorRef.current = Math.floor(importStartedAt / 1000)
      } catch {
        // Ignore list failures; user can still work offline.
      } finally {
        inflightRef.current = false
      }
    })()
  }, [isAuthenticated, userId])
}

/**
 * Ensure a studio session is cloud-bound; returns project id or 0. Defaults
 * to the active session; pass the id captured at submit time so late results
 * bind to the session that requested them.
 */
export async function ensureActiveStudioProjectId(
  sessionId?: string
): Promise<number> {
  const state = usePlaygroundStore.getState()
  const targetId =
    sessionId ?? state.activeSessionByModality[state.activeModality]
  const session = state.sessions.find((item) => item.id === targetId)
  if (!session || !isStudioSession(session)) return 0
  if (session.serverId) return session.serverId
  try {
    const created = await createProject({
      modality: session.modality,
      title: session.title,
      model: session.model || state.config.model,
      group: session.group || state.config.group,
      client_key: session.id,
      last_prompt: session.lastPrompt,
      preview_urls: session.previewUrls,
      pinned: Boolean(session.pinned),
    })
    patchSessionById(session.id, {
      serverId: created.id,
      isDraft: false,
    })
    return created.id
  } catch {
    return 0
  }
}

export async function syncStudioProjectStoryboard(
  sessionId: string,
  draft: StoryboardDraft
): Promise<void> {
  const serverId = await ensureActiveStudioProjectId(sessionId)
  if (!serverId) return
  try {
    await updateProject(serverId, {
      storyboard_json: serializeStoryboardDraft(draft),
    })
  } catch {
    // Best-effort.
  }
}

/**
 * Append a completed run preview onto a studio session locally. Defaults to
 * the active session; pass `sessionId` captured at submit time so results
 * arriving after a session switch land in the right project.
 */
export function recordActiveStudioRun(input: {
  prompt: string
  model: string
  previewUrls?: string[]
  run?: StudioRunSummary
  sessionId?: string
}): void {
  const state = usePlaygroundStore.getState()
  let sessionId = input.sessionId
  if (!sessionId) {
    const modality = state.activeModality
    if (modality === 'chat') return
    sessionId = state.activeSessionByModality[modality] ?? undefined
  }
  const session = state.sessions.find((item) => item.id === sessionId)
  if (!session || !isStudioSession(session)) return

  const nextPreviews = [
    ...(session.previewUrls ?? []),
    ...(input.previewUrls ?? []),
  ]
    .filter((url, index, all) => all.indexOf(url) === index)
    .filter((url) => !url.startsWith('data:') && !url.startsWith('blob:'))
    .slice(-12)
  const nextRuns = input.run
    ? [...(session.runs ?? []), input.run].slice(-MAX_SESSION_RUNS)
    : session.runs
  const title =
    session.isDraft ||
    session.title.startsWith('Untitled') ||
    session.title === 'New chat'
      ? // First line only: batches and transcripts store several lines.
        input.prompt.trim().split('\n')[0].trim().slice(0, 48) || session.title
      : session.title

  usePlaygroundStore.setState({
    sessions: state.sessions.map((item) =>
      item.id === session.id
        ? {
            ...session,
            title,
            model: input.model || session.model,
            lastPrompt: input.prompt,
            previewUrls: nextPreviews,
            runs: nextRuns,
            isDraft: false,
            updatedAt: Date.now(),
          }
        : item
    ),
  })
}
