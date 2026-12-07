import { useNavigate, useSearch } from '@tanstack/react-router'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { SlidersHorizontal } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { useLgUp, useXlUp } from '@/hooks'
import {
  selectActiveSession,
  usePlaygroundStore,
} from '@/stores/playground-store'

import { createConversation, putConversationMessages } from './api'
import { ModelCatalog } from './components/catalog/model-catalog'
import { ModelSwitchNotice } from './components/chat/model-switch-notice'
import { PlaygroundChat } from './components/chat/playground-chat'
import { ChatComposer } from './components/composer/chat-composer'
import {
  SettingsPanel,
  SettingsSections,
} from './components/settings/settings-panel'
import { ChatCommandMenu } from './components/shell/chat-command-menu'
import { PlaygroundShell } from './components/shell/playground-shell'
import { SignInRequiredDialog } from './components/shell/sign-in-required-dialog'
import { WorkspaceHeader } from './components/shell/workspace-header'
import { ArtifactPreviewPanel } from './components/workspace/artifact-preview-panel'
import { DuoWorkspace } from './components/workspace/duo-workspace'
import { patchSessionById, usePlaygroundConversation } from './hooks'
import { useAgentChat } from './hooks/use-agent-chat'
import { toServerMessages } from './hooks/use-session-cloud-sync'
import { useWorkspaceBootstrap } from './hooks/use-workspace-bootstrap'
import { useArtifactPreviewStore } from './lib/artifact-preview-store'
import {
  downloadMarkdownFile,
  formatConversationMarkdown,
  sanitizeMarkdownFilename,
} from './lib/session/export-markdown'
import {
  createChatSession,
  isChatSession,
  upsertSession,
} from './lib/session/session-utils'
import { getModelModality } from './lib/studio/model-modality'
import type {
  ChatAttachment,
  Message,
  PlaygroundReasoningLevel,
  StudioModality,
} from './types'

import './styles/playground.css'

const CHAT_MODALITIES: StudioModality[] = ['chat']

export function Playground() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const search = useSearch({ from: '/_public/playground/' })
  const appliedDeepLink = useRef<string | undefined>(undefined)
  const [catalogDrawerOpen, setCatalogDrawerOpen] = useState(false)
  const [commandMenuOpen, setCommandMenuOpen] = useState(false)
  // Settings panel: persisted open state on wide desktop, ephemeral overlay
  // between 1024–1279px, bottom sheet below 1024px.
  const isDesktop = useLgUp()
  const isWideDesktop = useXlUp()
  const [narrowSettingsOpen, setNarrowSettingsOpen] = useState(false)
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false)
  const previewArtifact = useArtifactPreviewStore((state) => state.artifact)

  const workspaceMode = usePlaygroundStore((state) => state.workspaceMode)
  const setWorkspaceMode = usePlaygroundStore((state) => state.setWorkspaceMode)
  const activeModality = usePlaygroundStore((state) => state.activeModality)
  const setActiveModality = usePlaygroundStore(
    (state) => state.setActiveModality
  )
  const selectStoreModel = usePlaygroundStore((state) => state.selectModel)
  const selectDuo = usePlaygroundStore((state) => state.selectDuo)
  const startNewSession = usePlaygroundStore((state) => state.startNewSession)
  const openSession = usePlaygroundStore((state) => state.openSession)
  const sessions = usePlaygroundStore((state) => state.sessions)
  const settingsPanelOpen = usePlaygroundStore(
    (state) => state.ui.settingsPanelOpen
  )
  const setSettingsPanelOpen = usePlaygroundStore(
    (state) => state.setSettingsPanelOpen
  )
  // This page is chat only; media sessions live under /studio.
  useLayoutEffect(() => {
    if (activeModality !== 'chat') setActiveModality('chat')
  }, [activeModality, setActiveModality])
  useEffect(() => {
    if (!previewArtifact || !isDesktop) return
    setSettingsPanelOpen(false)
    setNarrowSettingsOpen(false)
  }, [isDesktop, previewArtifact, setSettingsPanelOpen])
  const chatTools = usePlaygroundStore((state) => state.chatTools)
  const pinnedModels = usePlaygroundStore((state) => state.pinnedModels)
  const togglePinnedModel = usePlaygroundStore(
    (state) => state.togglePinnedModel
  )
  const config = usePlaygroundStore((state) => state.config)
  const updateConfig = usePlaygroundStore((state) => state.updateConfig)
  const parameterEnabled = usePlaygroundStore((state) => state.parameterEnabled)
  const activeSession = usePlaygroundStore(selectActiveSession)
  const models = usePlaygroundStore((state) => state.models)
  const workspace = useWorkspaceBootstrap({ surface: 'playground' })
  const {
    isAuthenticated,
    accountScopeReady,
    scopedUserId,
    pricing,
    catalogModels: playgroundModels,
    requireAuthentication,
    isLoadingModels,
  } = workspace

  const activeChat =
    isChatSession(activeSession) && activeSession.kind !== 'duo'
      ? activeSession
      : undefined
  const activeChatId = activeChat?.id
  const selectedCatalogModel = playgroundModels.find(
    (model) => model.model_name === config.model
  )
  const configuredReasoning = config.reasoningByModel[config.model]
  let reasoning: PlaygroundReasoningLevel | undefined
  if (selectedCatalogModel?.reasoning_efforts?.length) {
    const isSupported =
      configuredReasoning === 'provider-default' ||
      selectedCatalogModel.reasoning_efforts.some(
        (effort) => effort === configuredReasoning
      )
    reasoning = isSupported ? configuredReasoning : 'provider-default'
  }
  const bindAgentConversation = useCallback(
    (conversationId: number) => {
      if (!activeChatId) return
      patchSessionById(activeChatId, {
        serverId: conversationId,
        isDraft: false,
        updatedAt: Date.now(),
      })
    },
    [activeChatId]
  )
  const {
    messages: agentMessages,
    sendAgentTurn,
    regenerateAgentMessage,
    saveAgentMessage,
    removeAgentMessage,
    selectAgentMessageVersion,
    stopAgentTurn,
    isAgentStreaming,
  } = useAgentChat({
    enabled: isAuthenticated && accountScopeReady,
    chatId: activeChatId || 'agent-draft',
    config,
    parameterEnabled,
    systemPrompt: chatTools.systemPrompt,
    visualOutput: chatTools.visualOutput,
    carryHistory: chatTools.carryHistory,
    longMemory: chatTools.longMemory,
    maxSteps: Math.min(21, chatTools.maxToolLoops + 1),
    toolMode: chatTools.mode,
    reasoning,
    conversationId: activeChat?.serverId,
    onConversationId: bindAgentConversation,
  })
  const sendAgentTurnAndUpdateSession = useCallback(
    async (text: string, attachments?: ChatAttachment[]) => {
      const accepted = await sendAgentTurn(text, attachments)
      if (!accepted || !activeChatId) return accepted
      const current = usePlaygroundStore
        .getState()
        .sessions.find((session) => session.id === activeChatId)
      if (
        current &&
        isChatSession(current) &&
        (current.title === 'New chat' ||
          current.title === 'Imported Playground chat')
      ) {
        const title = text.trim() || attachments?.[0]?.name.trim() || ''
        if (title) {
          patchSessionById(activeChatId, {
            title: title.slice(0, 48),
            isDraft: false,
            updatedAt: Date.now(),
          })
        }
      }
      return accepted
    },
    [activeChatId, sendAgentTurn]
  )
  // A preview opened in another conversation must not linger over the new one.
  useEffect(() => {
    useArtifactPreviewStore.getState().close()
  }, [activeSession?.id])

  const {
    editingMessageKey,
    handleSendMessage,
    handleRegenerateMessage,
    handleEditMessage,
    handleEditOpenChange,
    applyEdit,
    handleDeleteMessage,
  } = usePlaygroundConversation({
    messages: agentMessages,
    send: sendAgentTurnAndUpdateSession,
    regenerate: regenerateAgentMessage,
    save: saveAgentMessage,
    remove: removeAgentMessage,
    canSubmit: requireAuthentication,
  })

  const handleStopGeneration = useCallback(() => {
    void stopAgentTurn()
  }, [stopAgentTurn])

  const handleSelectMessageVersion = useCallback(
    (message: Message, index: number) => {
      selectAgentMessageVersion(message, index)
    },
    [selectAgentMessageVersion]
  )

  const handleNewSession = useCallback(() => {
    handleEditOpenChange(false)
    startNewSession('chat')
  }, [handleEditOpenChange, startNewSession])

  const reasoningLevels = useMemo<
    PlaygroundReasoningLevel[] | undefined
  >(() => {
    const efforts = selectedCatalogModel?.reasoning_efforts
    if (!efforts?.length) return undefined
    return ['provider-default', ...efforts]
  }, [selectedCatalogModel?.reasoning_efforts])

  const hasActiveSettings =
    chatTools.systemPrompt.trim().length > 0 ||
    Object.values(parameterEnabled).some(Boolean)

  const canExport = agentMessages.some(
    (message) => message.from === 'user' || message.from === 'assistant'
  )

  const handleExportMarkdown = useCallback(() => {
    if (!canExport) return
    const md = formatConversationMarkdown({
      title: activeSession?.title,
      model: config.model,
      messages: agentMessages,
    })
    downloadMarkdownFile(
      sanitizeMarkdownFilename(activeSession?.title || config.model || 'chat'),
      md
    )
    toast.success(t('Conversation exported'))
  }, [activeSession?.title, agentMessages, canExport, config.model, t])

  const handleCopyConversation = useCallback(async () => {
    if (!canExport) return
    const md = formatConversationMarkdown({
      title: activeSession?.title,
      model: config.model,
      messages: agentMessages,
    })
    try {
      await navigator.clipboard.writeText(md)
      toast.success(t('Conversation copied'))
    } catch {
      toast.error(t('Copy failed'))
    }
  }, [activeSession?.title, agentMessages, canExport, config.model, t])

  const handleBranchAtMessage = useCallback(
    async (messageIndex: number) => {
      if (isAgentStreaming) return
      const sliced = agentMessages.slice(0, messageIndex + 1).map((msg) => ({
        ...msg,
        versions: msg.versions.map((ver) => ({ ...ver })),
      }))
      if (sliced.length === 0) return

      const rawBaseTitle =
        activeSession?.title && activeSession.title !== 'New chat'
          ? activeSession.title
          : t('New chat')
      const branchTitle = `${rawBaseTitle} (${t('branch')})`

      let serverId: number | undefined
      if (isAuthenticated) {
        try {
          const conv = await createConversation({
            title: branchTitle,
            model: config.model,
            group: config.group,
          })
          await putConversationMessages(conv.id, toServerMessages(sliced))
          serverId = conv.id
        } catch {
          toast.warning(t('Cloud sync unavailable; opened local branch'))
        }
      }

      const branched = createChatSession({
        title: branchTitle,
        model: config.model,
        group: config.group,
        messages: sliced,
        serverId,
        isDraft: false,
      })
      usePlaygroundStore.setState((state) => ({
        sessions: upsertSession(state.sessions, branched),
      }))
      openSession(branched.id)
      toast.success(t('Branched into a new chat'))
    },
    [
      activeSession?.title,
      agentMessages,
      config.group,
      config.model,
      isAgentStreaming,
      isAuthenticated,
      openSession,
      t,
    ]
  )

  // Media models moved to the creation studio; old links keep working.
  useEffect(() => {
    if (!search.model || appliedDeepLink.current === search.model) return
    if (!models.some((model) => model.value === search.model)) return
    appliedDeepLink.current = search.model
    const pricingModel = playgroundModels.find(
      (model) => model.model_name === search.model
    )
    const modality = getModelModality(
      pricingModel ?? { model_name: search.model }
    )
    if (modality !== 'chat') {
      void navigate({
        to: '/studio/$tool',
        params: { tool: modality },
        search: { model: search.model },
        replace: true,
      })
      return
    }
    selectStoreModel(search.model, undefined, { switchModality: 'chat' })
  }, [models, navigate, playgroundModels, search.model, selectStoreModel])

  const chatModels = useMemo(
    () =>
      models.filter((option) => {
        const pricingModel = playgroundModels.find(
          (model) => model.model_name === option.value
        )
        return (
          getModelModality(pricingModel ?? { model_name: option.value }) ===
          'chat'
        )
      }),
    [models, playgroundModels]
  )

  const catalog = (
    <ModelCatalog
      available={models}
      models={playgroundModels}
      selected={workspaceMode === 'duo' ? '' : config.model}
      loading={pricing.isLoading || isLoadingModels}
      error={Boolean(pricing.error)}
      onRetry={() => pricing.refetch()}
      modalities={CHAT_MODALITIES}
      onSelect={(model) => {
        selectStoreModel(model.model_name, undefined, {
          switchModality: 'chat',
          hasActiveChatMessages: agentMessages.length > 0,
        })
        setCatalogDrawerOpen(false)
      }}
      pinnedModels={pinnedModels}
      onTogglePin={togglePinnedModel}
      duoEnabled={workspaceMode === 'duo'}
      onOpenDuo={() => {
        selectDuo()
        setCatalogDrawerOpen(false)
      }}
    />
  )

  const duoActive = workspaceMode === 'duo'
  const desktopSettingsOpen = isWideDesktop
    ? settingsPanelOpen
    : narrowSettingsOpen
  const toggleSettings = () => {
    useArtifactPreviewStore.getState().close()
    if (!isDesktop) {
      setSettingsSheetOpen(true)
      return
    }
    if (isWideDesktop) {
      setSettingsPanelOpen(!settingsPanelOpen)
      return
    }
    setNarrowSettingsOpen((open) => !open)
  }
  const closeDesktopSettings = () => {
    if (isWideDesktop) {
      setSettingsPanelOpen(false)
      return
    }
    setNarrowSettingsOpen(false)
  }

  // One frame while the layout effect above switches back from a media tool.
  if (activeModality !== 'chat') return null

  return (
    <PlaygroundShell
      catalog={catalog}
      catalogOpen={catalogDrawerOpen}
      onCatalogOpenChange={setCatalogDrawerOpen}
      settings={
        <SettingsPanel
          duoActive={duoActive}
          open={desktopSettingsOpen}
          onClose={closeDesktopSettings}
        />
      }
    >
      <WorkspaceHeader
        model={config.model}
        pricingModel={selectedCatalogModel}
        group={config.group}
        mode={workspaceMode}
        sessionTitle={activeSession?.title}
        onOpenCatalog={() => {
          // Desktop keeps the catalog in the left rail; mobile uses a sheet.
          if (!isDesktop) setCatalogDrawerOpen(true)
        }}
        onNewSession={handleNewSession}
        onOpenCommandMenu={() => setCommandMenuOpen(true)}
        canExport={canExport}
        onExportMarkdown={handleExportMarkdown}
        onCopyConversation={() => void handleCopyConversation()}
        onOpenDuo={() => selectDuo()}
        actions={
          <Button
            size='icon'
            variant='ghost'
            className='text-muted-foreground hover:text-foreground relative size-9 touch-manipulation sm:size-8'
            aria-label={t('Settings')}
            aria-pressed={isDesktop ? desktopSettingsOpen : undefined}
            onClick={toggleSettings}
          >
            <SlidersHorizontal className='size-4' />
            {hasActiveSettings && (
              <span
                className='bg-primary absolute top-1.5 right-1.5 size-1.5 rounded-full'
                aria-hidden='true'
              />
            )}
          </Button>
        }
      />

      {duoActive && (
        <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-4 md:p-8'>
          <DuoWorkspace
            chatModels={chatModels}
            onClose={() => setWorkspaceMode('model')}
          />
        </div>
      )}

      {!duoActive && (
        <div className='flex min-h-0 flex-1'>
          <div className='flex min-h-0 min-w-0 flex-1 flex-col'>
            <div className='relative flex min-h-0 flex-1 flex-col overflow-hidden'>
              <PlaygroundChat
                messages={agentMessages}
                model={config.model}
                pricingModel={selectedCatalogModel}
                isLoadingMessages={false}
                onRegenerateMessage={handleRegenerateMessage}
                onEditMessage={handleEditMessage}
                onBranchMessage={(messageIndex) => {
                  void handleBranchAtMessage(messageIndex)
                }}
                onDeleteMessage={handleDeleteMessage}
                onSelectMessageVersion={handleSelectMessageVersion}
                onSelectPrompt={handleSendMessage}
                isGenerating={isAgentStreaming}
                editingKey={editingMessageKey}
                onCancelEdit={handleEditOpenChange}
                onSaveEdit={(newContent, attachments) =>
                  applyEdit(newContent, attachments, false)
                }
                onSaveEditAndSubmit={(newContent, attachments) =>
                  applyEdit(newContent, attachments, true)
                }
              />
              <ModelSwitchNotice />
            </div>
            <div className='playground-composer-dock mx-auto w-full max-w-3xl shrink-0 space-y-2 px-2 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] sm:px-3 sm:pb-4'>
              <ChatComposer
                key={`${scopedUserId ?? 'guest'}:${activeChatId ?? 'draft'}`}
                allowAttachments
                disabled={isAgentStreaming}
                isGenerating={isAgentStreaming}
                isModelLoading={isLoadingModels}
                onOpenModelCatalog={() => setCatalogDrawerOpen(true)}
                onStop={handleStopGeneration}
                onSubmit={handleSendMessage}
                reasoningLevels={reasoningLevels}
                reasoningValue={reasoning}
                onReasoningChange={(level) =>
                  updateConfig({
                    reasoningByModel: {
                      ...config.reasoningByModel,
                      [config.model]: level,
                    },
                  })
                }
              />
            </div>
          </div>
          <ArtifactPreviewPanel />
        </div>
      )}

      <ChatCommandMenu
        open={commandMenuOpen}
        onOpenChange={setCommandMenuOpen}
        disabled={isAgentStreaming}
        models={chatModels}
        pinnedModels={pinnedModels}
        selectedModel={config.model}
        onSelectModel={(modelValue) =>
          selectStoreModel(modelValue, undefined, {
            switchModality: 'chat',
            hasActiveChatMessages: agentMessages.length > 0,
          })
        }
        sessions={sessions}
        activeSessionId={activeSession?.id}
        onSelectSession={(sessionId) => openSession(sessionId)}
        onNewChat={handleNewSession}
        onOpenDuo={() => selectDuo()}
      />

      <Sheet open={settingsSheetOpen} onOpenChange={setSettingsSheetOpen}>
        <SheetContent
          side='bottom'
          className='max-h-[min(88dvh,40rem)] overflow-y-auto rounded-t-2xl pb-[env(safe-area-inset-bottom,0px)]'
        >
          <div className='bg-border mx-auto mt-1 mb-1 h-1 w-10 rounded-full' />
          <SheetHeader>
            <SheetTitle>{t('Settings')}</SheetTitle>
          </SheetHeader>
          <div className='px-4 pb-5'>
            <SettingsSections duoActive={duoActive} />
          </div>
        </SheetContent>
      </Sheet>

      <SignInRequiredDialog
        open={workspace.signInDialogOpen}
        onOpenChange={workspace.setSignInDialogOpen}
        redirect='/playground'
      />
    </PlaygroundShell>
  )
}
