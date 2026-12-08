import { Link } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Clapperboard,
  Code2,
  FileText,
  FolderClock,
  Grid2x2,
  Grid3x3,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareCheck,
  Upload,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import { SegmentedControl } from '@/components/ui/segmented-control'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { uploadPlaygroundAsset } from '@/features/playground/api'
import {
  MediaLightbox,
  type LightboxItem,
} from '@/features/playground/components/media/media-lightbox'
import { SessionHistoryPanel } from '@/features/playground/components/shell/session-history-panel'
import {
  isStudioSession,
  listSessionsForModality,
} from '@/features/playground/lib'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import { defaultSessionTitle } from '@/features/playground/lib/session/session-utils'
import type { StudioFeedDensity } from '@/features/playground/lib/storage/store-migration'
import {
  getAudioKind,
  getModelModality,
  type AudioKind,
} from '@/features/playground/lib/studio/model-modality'
import { persistedStudioResultUrl } from '@/features/playground/lib/studio/studio-selection'
import type { StudioSettings } from '@/features/playground/types'
import { cn } from '@/lib/utils'
import { useCreateStore } from '@/stores/create-store'
import { usePlaygroundStore } from '@/stores/playground-store'

import type { CreateTool } from '../../constants'
import { useStudioContext } from '../../context/studio-context'
import { useStudioShell } from '../../context/studio-shell-context'
import { useCreateWorkspace } from '../../context/workspace-context'
import {
  useBalanceShortfall,
  useCostEstimate,
} from '../../hooks/use-cost-estimate'
import { useGenerationController } from '../../hooks/use-generation-controller'
import { useSendToCanvas } from '../../hooks/use-send-to-canvas'
import { useStoryboard } from '../../hooks/use-storyboard'
import { useStudioShortcuts } from '../../hooks/use-studio-shortcuts'
import {
  isAcceptedAudioInput,
  MAX_AUDIO_INPUT_BYTES,
  registerAudioInput,
} from '../../lib/audio-inputs'
import { probeMediaMetadata } from '../../lib/media'
import { ApiSnippetPanel } from '../api/api-snippet-panel'
import { GenerationComposer } from '../composer/generation-composer'
import { PriceHintBadge } from '../composer/price-hint'
import { ModelHero } from '../feed/model-hero'
import { StickyAudioBar } from '../feed/sticky-audio-bar'
import { StudioFeed } from '../feed/studio-feed'
import {
  StudioInspectorPanel,
  type InspectableRun,
} from '../library/studio-inspector-panel'
import { ModelPicker } from '../panel/model-picker'
import type { MediaReference } from '../references/media-reference-slot'
import { ChannelSelect } from '../settings/channel-select'
import { GenerationSettingsSection } from '../settings/generation-settings-section'
import { StoryboardBoard } from '../storyboard/storyboard-board'
import { StoryboardScriptPanel } from '../storyboard/storyboard-script-panel'
import { AudioToolSwitch } from './audio-tool-switch'

/** Starter prompts per audio tool; file-based tools start from an upload. */
const AUDIO_EXAMPLE_KEYS: Record<AudioKind, string[]> = {
  speech: [
    'Welcome to BoxAI. This voice was generated in seconds.',
    'Hello! Welcome to BoxAI. How can I help you today?',
  ],
  sfx: [
    'Heavy rain on a tin roof at night, distant thunder',
    'Motorbikes passing on a busy Saigon street',
  ],
  music: [
    'Upbeat lo-fi beat with soft piano, 90 BPM, for studying',
    'Cinematic orchestral intro with rising strings and drums',
  ],
  transcribe: [],
  'voice-changer': [],
  isolate: [],
  align: [],
}

const DENSITY_OPTIONS: Array<{
  value: StudioFeedDensity
  labelKey: string
  Icon: typeof Grid3x3
}> = [
  { value: 'compact', labelKey: 'Compact grid', Icon: Grid3x3 },
  { value: 'comfortable', labelKey: 'Comfortable grid', Icon: Grid2x2 },
  { value: 'large', labelKey: 'Large tiles', Icon: Square },
]

type CreateMode = 'prompts' | 'storyboard'

function countActiveAdvancedSettings(
  modality: CreateTool,
  settings: StudioSettings
): number {
  if (modality === 'image') {
    let count = 0
    if (settings.imageSeed != null) count += 1
    if (settings.imageNegativePrompt?.trim()) count += 1
    if (settings.imageBackground && settings.imageBackground !== 'auto') {
      count += 1
    }
    if (settings.imageOutputFormat && settings.imageOutputFormat !== 'png') {
      count += 1
    }
    return count
  }
  if (modality === 'video') {
    let count = 0
    if (settings.videoSeed != null) count += 1
    if (settings.videoNegativePrompt?.trim()) count += 1
    if (settings.videoCameraControl) count += 1
    if (settings.videoWatermark) count += 1
    if (settings.videoDisableLastFrame) count += 1
    return count
  }
  let count = 0
  if (settings.speed !== 1) count += 1
  if (settings.audioFormat && settings.audioFormat !== 'mp3') count += 1
  return count
}

function firstInspectableFromBatches(
  modality: CreateTool,
  batches: ReturnType<typeof useGenerationController>['batches'],
  order: 'newest' | 'oldest'
): { current: InspectableRun; siblings: InspectableRun[] } | null {
  const ordered = order === 'oldest' ? batches : [...batches].reverse()
  const siblings: InspectableRun[] = ordered.flatMap((batch) => {
    const runs = order === 'oldest' ? batch.runs : [...batch.runs].reverse()
    return runs.map((run) => ({
      id: run.id,
      modality,
      model: run.model || batch.model || '',
      prompt: run.prompt ?? '',
      resultUrl: persistedStudioResultUrl(run) ?? undefined,
      assetId: run.assetId,
      taskId: run.taskId,
      paramsJson: run.paramsJson,
      favorite: run.favorite,
      tags: run.tags,
      folder: run.folder,
      createdAt: run.createdAt,
    }))
  })
  if (siblings.length === 0) return null
  return { current: siblings[0], siblings }
}

/**
 * Full-bleed Creative OS stage for one Studio modality: compact context bar,
 * centered gallery/storyboard stage, floating glass Omni-Composer Dock,
 * non-blocking right Inspector drawer, and slide-in Projects / API / Script sheets.
 */
export function CreateWorkspace(props: { tool: CreateTool }) {
  const { t } = useTranslation()
  const tool = props.tool
  const studio = useStudioContext()
  const shell = useStudioShell()
  const workspace = useCreateWorkspace()

  const controller = useGenerationController({
    modality: tool,
    studio,
    canSubmit: workspace.requireAuthentication,
  })
  const storyboard = useStoryboard({ controller, studio })
  const canvas = useSendToCanvas()

  const model = usePlaygroundStore((state) => state.config.model)
  const selectModel = usePlaygroundStore((state) => state.selectModel)
  const setStudioSettings = usePlaygroundStore(
    (state) => state.setStudioSettings
  )
  const sessions = usePlaygroundStore((state) => state.sessions)
  const openSession = usePlaygroundStore((state) => state.openSession)
  const startNewSession = usePlaygroundStore((state) => state.startNewSession)
  const models = usePlaygroundStore((state) => state.models)
  const density = usePlaygroundStore((state) => state.ui.feedDensity)
  const setFeedDensity = usePlaygroundStore((state) => state.setFeedDensity)

  const storyboardEnabled = useCreateStore((state) => state.storyboardMode)
  const setStoryboardMode = useCreateStore((state) => state.setStoryboardMode)
  const feedOrder = useCreateStore((state) => state.feedOrder)
  const setFeedOrder = useCreateStore((state) => state.setFeedOrder)

  const [modelPickerOpen, setModelPickerOpen] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [scriptSheetOpen, setScriptSheetOpen] = useState(false)
  const [inspectState, setInspectState] = useState<{
    current: InspectableRun
    siblings: InspectableRun[]
  } | null>(null)
  const [inspectorLightbox, setInspectorLightbox] = useState<{
    items: LightboxItem[]
    index: number
  } | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const dragDepthRef = useRef(0)

  const pricingModel = workspace.findCatalogModel(model)
  const storyboardMode = tool === 'video' && storyboardEnabled

  const prevSessionIdRef = useRef(controller.studioSession?.id)
  useEffect(() => {
    const nextId = controller.studioSession?.id
    if (
      prevSessionIdRef.current &&
      nextId &&
      prevSessionIdRef.current !== nextId
    ) {
      setInspectState(null)
      setSelectMode(false)
    }
    prevSessionIdRef.current = nextId
  }, [controller.studioSession?.id])

  const chatModels = useMemo(
    () =>
      models
        .map((option) => option.value)
        .filter((name) => {
          const catalog = workspace.findCatalogModel(name)
          return getModelModality(catalog ?? { model_name: name }) === 'chat'
        }),
    [models, workspace]
  )

  const audioModelByKind = useMemo(() => {
    const byKind = new Map<AudioKind, string>()
    if (tool !== 'audio') return byKind
    const callable = new Set(models.map((option) => option.value))
    const sorted = [...workspace.catalogModels].sort((a, b) =>
      a.model_name.localeCompare(b.model_name)
    )
    for (const catalog of sorted) {
      if (!callable.has(catalog.model_name)) continue
      const kind = getAudioKind(catalog)
      if (kind && !byKind.has(kind)) byKind.set(kind, catalog.model_name)
    }
    return byKind
  }, [tool, models, workspace.catalogModels])

  // Image and video open on a model of their own kind: switching tools keeps
  // the previous tool's model, which this tool cannot run.
  const toolModelMismatch =
    tool !== 'audio' &&
    workspace.catalogModels.length > 0 &&
    getModelModality(
      workspace.findCatalogModel(model) ?? { model_name: model }
    ) !== tool
  useEffect(() => {
    if (!toolModelMismatch) return
    const callable = new Set(models.map((option) => option.value))
    const fallback = workspace.catalogModels
      .filter(
        (catalog) =>
          callable.has(catalog.model_name) && getModelModality(catalog) === tool
      )
      .sort((a, b) => a.model_name.localeCompare(b.model_name))[0]
    if (fallback) {
      selectModel(fallback.model_name, undefined, { switchModality: tool })
    }
  }, [toolModelMismatch, tool, models, workspace.catalogModels, selectModel])

  const audioAvailableKinds = useMemo(
    () => new Set(audioModelByKind.keys()),
    [audioModelByKind]
  )
  const audioState = controller.draft.audio

  // A model picked elsewhere (Model Hub link, another tab) decides the tool.
  useEffect(() => {
    if (tool !== 'audio' || !audioState.modelKind) return
    if (audioState.modelKind === audioState.tool) return
    const modelKind = audioState.modelKind
    setStudioSettings((prev) => ({ ...prev, audioTool: modelKind }))
  }, [tool, audioState.modelKind, audioState.tool, setStudioSettings])

  const changeAudioTool = (next: AudioKind) => {
    setStudioSettings((prev) => ({ ...prev, audioTool: next }))
    const nextModel = audioModelByKind.get(next)
    if (audioState.modelKind !== next && nextModel) {
      selectModel(nextModel, undefined, { switchModality: 'audio' })
    }
  }

  const changeMode = (next: CreateMode) =>
    setStoryboardMode(next === 'storyboard')

  const runnableScenes = storyboard.selected.filter((scene) =>
    scene.prompt.trim()
  )
  const storyboardEstimateParams = {
    ...controller.draft.estimateParams,
    n: Math.max(1, runnableScenes.length),
  }
  const storyboardEstimate = useCostEstimate({
    modelName: storyboardMode ? pricingModel?.model_name : undefined,
    group: controller.draft.group,
    params: storyboardEstimateParams,
  })
  const storyboardShortfall = useBalanceShortfall(
    storyboardEstimate.data?.quota
  )

  useStudioShortcuts({
    onToggleModelPicker: () => setModelPickerOpen((open) => !open),
    onToggleInspector: () => {
      if (inspectState) {
        setInspectState(null)
        return
      }
      const initial = firstInspectableFromBatches(
        tool,
        controller.batches,
        feedOrder
      )
      if (initial) setInspectState(initial)
    },
    onToggleProjects: () => shell?.setProjectsOpen(!shell.projectsOpen),
    onSetDensity: tool !== 'audio' ? setFeedDensity : undefined,
    // Closes only the innermost open layer.
    onEscape: () => {
      if (inspectState) setInspectState(null)
      else if (modelPickerOpen) setModelPickerOpen(false)
      else if (scriptSheetOpen) setScriptSheetOpen(false)
      else if (shell?.projectsOpen) shell.setProjectsOpen(false)
      else shell?.setApiOpen(false)
    },
  })

  const acceptStageDrop =
    tool === 'image' || tool === 'video' || controller.draft.usesAudioInput

  const uploadDroppedFiles = async (
    files: File[],
    kind: 'image' | 'video' | 'audio',
    limit: number,
    existing: MediaReference[],
    setTarget: (next: MediaReference[]) => void
  ) => {
    const remaining = Math.max(0, limit - existing.length)
    if (remaining <= 0) {
      toast.error(t('Reference slot is already full.'))
      return 0
    }
    const picked = files.slice(0, remaining)
    const uploaded: MediaReference[] = []
    for (const file of picked) {
      const probed =
        kind === 'audio' || kind === 'video'
          ? await probeMediaMetadata(file, kind)
          : undefined
      const asset = await uploadPlaygroundAsset(
        file,
        kind,
        'attachment',
        probed
      )
      uploaded.push({
        id: `asset-${asset.id}`,
        name: file.name,
        dataUrl: asset.url,
        assetId: asset.id,
        size: asset.size,
        duration: asset.duration || probed?.duration || undefined,
      })
    }
    if (uploaded.length > 0) {
      setTarget([...existing, ...uploaded])
    }
    return uploaded.length
  }

  const handleStageDrop = async (files: File[]) => {
    if (files.length === 0 || !acceptStageDrop) return

    if (tool === 'audio' && controller.draft.usesAudioInput) {
      const file = files[0]
      if (!isAcceptedAudioInput(file)) {
        toast.error(t('Choose an audio or video file.'))
        return
      }
      if (file.size > MAX_AUDIO_INPUT_BYTES) {
        toast.error(t('Dropped file exceeds the size limit.'))
        return
      }
      const nextRef: MediaReference = {
        id: crypto.randomUUID(),
        name: file.name,
        dataUrl: registerAudioInput(file),
        file,
        size: file.size,
      }
      controller.setReferences([nextRef])
      void probeMediaMetadata(file, 'audio').then((meta) => {
        if (meta.duration === undefined || meta.duration <= 0) return
        controller.setReferences([{ ...nextRef, duration: meta.duration }])
      })
      return
    }

    const imageFiles = files.filter((file) => file.type.startsWith('image/'))
    const videoFiles = files.filter((file) => file.type.startsWith('video/'))
    const audioFiles = files.filter((file) => file.type.startsWith('audio/'))

    controller.setUploading(true)
    try {
      let added = 0
      if (imageFiles.length > 0 && controller.draft.maxFiles > 0) {
        added += await uploadDroppedFiles(
          imageFiles,
          'image',
          controller.draft.maxFiles,
          controller.references,
          controller.setReferences
        )
      }
      if (
        tool === 'video' &&
        controller.draft.referencesModeSelected &&
        videoFiles.length > 0 &&
        controller.draft.maxReferenceVideos > 0
      ) {
        added += await uploadDroppedFiles(
          videoFiles,
          'video',
          controller.draft.maxReferenceVideos,
          controller.referenceVideos,
          controller.setReferenceVideos
        )
      }
      if (
        tool === 'video' &&
        controller.draft.referencesModeSelected &&
        audioFiles.length > 0 &&
        controller.draft.maxReferenceAudios > 0
      ) {
        added += await uploadDroppedFiles(
          audioFiles,
          'audio',
          controller.draft.maxReferenceAudios,
          controller.referenceAudios,
          controller.setReferenceAudios
        )
      }
      if (
        added === 0 &&
        imageFiles.length + videoFiles.length + audioFiles.length > 0
      ) {
        toast.info(t('The current model does not accept that reference type.'))
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('Upload failed'))
    } finally {
      controller.setUploading(false)
    }
  }

  const modalitySessions = useMemo(
    () => listSessionsForModality(sessions, tool).slice(0, 8),
    [sessions, tool]
  )
  const rawTitle = controller.studioSession?.title
  const fallbackTitle = t(defaultSessionTitle(tool))
  const currentProjectTitle =
    !rawTitle || rawTitle === defaultSessionTitle(tool)
      ? fallbackTitle
      : rawTitle

  const resultCount = controller.batches.reduce(
    (sum, batch) => sum + batch.runs.length,
    0
  )
  const activeCount = controller.batches.reduce(
    (sum, batch) =>
      sum + batch.pending.filter((job) => job.status !== 'error').length,
    0
  )

  const modelPicker = (
    <ModelPicker
      modality={tool}
      audioKind={tool === 'audio' ? audioState.tool : undefined}
      catalogModels={workspace.catalogModels}
      loading={workspace.pricing.isLoading || workspace.isLoadingModels}
      value={model}
      variant='pill'
      side='top'
      open={modelPickerOpen}
      onOpenChange={setModelPickerOpen}
      onChange={(name) =>
        selectModel(name, undefined, { switchModality: tool })
      }
    />
  )

  const advancedContent = (
    <div className='space-y-4'>
      <GenerationSettingsSection
        modality={tool}
        videoMode={controller.draft.capabilityMode}
        hasReferenceVideo={controller.draft.referenceCounts.videos > 0}
      />
      <ChannelSelect />
    </div>
  )

  const advancedActiveCount = countActiveAdvancedSettings(
    tool,
    controller.draft.settings
  )

  const supportsReferences = tool === 'image' || tool === 'video'

  let stageBody: React.ReactNode
  if (storyboardMode) {
    stageBody = (
      <div className='mx-auto w-full max-w-6xl px-3 pt-4 sm:px-5'>
        <StoryboardBoard storyboard={storyboard} studio={studio} />
      </div>
    )
  } else if (controller.batches.length === 0) {
    stageBody = (
      <ModelHero
        model={pricingModel}
        modelName={model}
        modality={tool}
        onPickExample={controller.setText}
        onPickTemplate={(template) => {
          controller.setText(template.prompt)
          if (tool === 'image' && template.aspectRatio) {
            const nextRatio = template.aspectRatio
            setStudioSettings((prev) => ({
              ...prev,
              imageAspectRatio: nextRatio,
            }))
          } else if (tool === 'video' && template.aspectRatio) {
            const nextRatio = template.aspectRatio
            setStudioSettings((prev) => ({
              ...prev,
              videoAspectRatio: nextRatio,
            }))
          } else if (tool === 'audio' && template.audioTool) {
            changeAudioTool(template.audioTool)
          }
        }}
        exampleKeys={
          tool === 'audio'
            ? AUDIO_EXAMPLE_KEYS[controller.draft.settings.audioTool]
            : undefined
        }
      />
    )
  } else {
    stageBody = (
      <div className='mx-auto w-full max-w-7xl px-3 pt-4 sm:px-5 md:px-6'>
        <StudioFeed
          modality={tool}
          batches={controller.batches}
          hideToolbar
          order={feedOrder}
          selectMode={selectMode}
          onSelectModeChange={setSelectMode}
          onInspectRun={(current, siblings) =>
            setInspectState({ current, siblings })
          }
          onReusePrompt={controller.reusePrompt}
          onRerun={(prompts) => controller.startJobs(prompts)}
          onUseAsReference={
            supportsReferences
              ? (image) => void controller.addReferencesFromResults([image])
              : undefined
          }
          onUseAsReferences={
            supportsReferences
              ? (images) => void controller.addReferencesFromResults(images)
              : undefined
          }
          onVary={
            tool === 'image'
              ? (image) => void controller.varyResult(image)
              : undefined
          }
          onContinueFromFrame={
            tool === 'video' ? controller.continueFromFrame : undefined
          }
          onRemixVideo={
            tool === 'video'
              ? async (input) => {
                  if (!workspace.requireAuthentication()) return
                  const sessionId = controller.ensureSessionId()
                  if (!sessionId) return
                  await studio.submitVideoRemix({
                    videoId: input.videoId,
                    prompt: input.prompt,
                    model: input.model,
                    group: controller.draft.group,
                    sessionId,
                  })
                }
              : undefined
          }
          sendingToCanvas={canvas.sending}
          onSendToCanvas={(runs) => {
            if (workspace.requireAuthentication()) canvas.sendToCanvas(runs)
          }}
          onRetry={studio.retryRuns}
          onCancelQueued={studio.cancelQueued}
          onDismiss={studio.dismissRuns}
        />
      </div>
    )
  }

  const inspectSiblings = inspectState?.siblings ?? []
  const inspectIndex = inspectState
    ? inspectSiblings.findIndex((item) => item.id === inspectState.current.id)
    : -1

  return (
    <div className='flex min-h-0 flex-1 flex-col'>
      <header className='border-border/55 bg-background/85 supports-backdrop-filter:bg-background/72 flex h-11 shrink-0 items-center justify-between gap-2 border-b px-3 backdrop-blur-xl sm:px-4'>
        <div className='flex min-w-0 items-center gap-2'>
          <Popover open={projectMenuOpen} onOpenChange={setProjectMenuOpen}>
            <PopoverTrigger
              render={
                <button
                  type='button'
                  className='hover:bg-accent focus-visible:ring-ring transition-ui duration-control flex h-7 max-w-48 items-center gap-1.5 rounded-lg px-2 text-xs font-medium outline-none focus-visible:ring-2 sm:max-w-64'
                  aria-label={t('Switch project')}
                />
              }
            >
              <span className='text-foreground truncate'>
                {currentProjectTitle}
              </span>
              <ChevronDown
                className='text-muted-foreground size-3.5 shrink-0'
                aria-hidden='true'
              />
            </PopoverTrigger>
            <PopoverContent
              align='start'
              sideOffset={6}
              className='w-68 gap-1 p-1.5'
            >
              <div className='flex items-center justify-between px-2 py-1'>
                <span className='text-muted-foreground text-3xs font-semibold tracking-wider uppercase'>
                  {t('Recent projects')}
                </span>
                <button
                  type='button'
                  onClick={() => {
                    startNewSession(tool)
                    setProjectMenuOpen(false)
                  }}
                  className='text-primary text-2xs font-medium hover:underline'
                >
                  + {t('New project')}
                </button>
              </div>
              <div className='max-h-60 space-y-0.5 overflow-y-auto'>
                {modalitySessions.map((session) => {
                  const active = session.id === controller.studioSession?.id
                  const label =
                    !session.title ||
                    session.title === defaultSessionTitle(tool)
                      ? fallbackTitle
                      : session.title
                  return (
                    <button
                      key={session.id}
                      type='button'
                      onClick={() => {
                        openSession(session.id)
                        setProjectMenuOpen(false)
                      }}
                      className={cn(
                        'transition-ui duration-control flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs',
                        active
                          ? 'bg-accent text-foreground font-medium'
                          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                      )}
                    >
                      <span className='min-w-0 flex-1 truncate'>{label}</span>
                      {active && (
                        <Check className='text-primary size-3.5 shrink-0' />
                      )}
                    </button>
                  )
                })}
              </div>
              <button
                type='button'
                onClick={() => {
                  setProjectMenuOpen(false)
                  shell?.setProjectsOpen(true)
                }}
                className='border-border/60 text-muted-foreground hover:bg-accent hover:text-foreground mt-1 flex w-full items-center gap-2 border-t px-2 pt-2 pb-1 text-xs'
              >
                <FolderClock className='size-3.5 shrink-0' aria-hidden='true' />
                {t('All projects…')}
              </button>
            </PopoverContent>
          </Popover>

          {tool === 'video' && (
            <SegmentedControl<CreateMode>
              size='sm'
              aria-label={t('Creation mode')}
              value={storyboardMode ? 'storyboard' : 'prompts'}
              options={[
                {
                  value: 'prompts',
                  label: t('Prompts'),
                  icon: <Sparkles aria-hidden='true' />,
                },
                {
                  value: 'storyboard',
                  label: t('Storyboard'),
                  icon: <Clapperboard aria-hidden='true' />,
                },
              ]}
              onValueChange={changeMode}
            />
          )}

          {tool === 'audio' && (
            <div className='playground-modality-switch max-w-[min(56vw,34rem)] overflow-x-auto'>
              <AudioToolSwitch
                layout='pills'
                value={audioState.tool}
                availableKinds={audioAvailableKinds}
                onValueChange={changeAudioTool}
              />
            </div>
          )}
        </div>

        <div className='flex shrink-0 items-center gap-1.5'>
          {!storyboardMode && controller.batches.length > 0 && (
            <>
              <span className='text-muted-foreground text-2xs hidden pr-1 tabular-nums lg:inline-flex'>
                {t('{{count}} results', { count: resultCount })}
                {activeCount > 0
                  ? ` · ${t('{{count}} in progress', { count: activeCount })}`
                  : ''}
              </span>

              <Button
                type='button'
                size='xs'
                variant='ghost'
                className='text-muted-foreground hover:text-foreground gap-1'
                title={
                  feedOrder === 'newest'
                    ? t('Showing newest first')
                    : t('Showing oldest first')
                }
                onClick={() =>
                  setFeedOrder(feedOrder === 'newest' ? 'oldest' : 'newest')
                }
              >
                <ArrowUpDown className='size-3.5' aria-hidden='true' />
                <span className='hidden sm:inline'>
                  {feedOrder === 'newest' ? t('Newest') : t('Oldest')}
                </span>
              </Button>

              {tool === 'image' && (
                <Button
                  type='button'
                  size='xs'
                  variant={selectMode ? 'secondary' : 'ghost'}
                  className={cn(!selectMode && 'text-muted-foreground')}
                  aria-pressed={selectMode}
                  title={t(
                    'Select results to download, reuse or send to canvas'
                  )}
                  onClick={() => setSelectMode((prev) => !prev)}
                >
                  <SquareCheck className='size-3.5' aria-hidden='true' />
                  <span className='hidden sm:inline'>
                    {selectMode ? t('Done') : t('Select')}
                  </span>
                </Button>
              )}

              {tool !== 'audio' && (
                <div
                  className='bg-muted/60 hidden items-center rounded-lg p-0.5 sm:flex'
                  role='radiogroup'
                  aria-label={t('Tile size')}
                >
                  {DENSITY_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type='button'
                      role='radio'
                      aria-checked={density === option.value}
                      aria-label={t(option.labelKey)}
                      title={t(option.labelKey)}
                      className={cn(
                        'focus-visible:ring-ring transition-ui duration-control flex size-6 items-center justify-center rounded-md outline-none focus-visible:ring-2',
                        density === option.value
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                      onClick={() => setFeedDensity(option.value)}
                    >
                      <option.Icon className='size-3.5' aria-hidden='true' />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          <Button
            type='button'
            size='xs'
            variant='ghost'
            className='text-muted-foreground hover:text-foreground gap-1'
            title={t('New project')}
            onClick={() => startNewSession(tool)}
          >
            <Plus className='size-3.5' aria-hidden='true' />
            <span className='hidden md:inline'>{t('New project')}</span>
          </Button>

          <Button
            type='button'
            size='xs'
            variant={shell?.apiOpen ? 'secondary' : 'ghost'}
            className={cn(
              'gap-1',
              !shell?.apiOpen && 'text-muted-foreground hover:text-foreground'
            )}
            aria-expanded={shell?.apiOpen}
            onClick={() => shell?.setApiOpen(!shell.apiOpen)}
          >
            <Code2 className='size-3.5' aria-hidden='true' />
            <span className='hidden sm:inline'>API</span>
          </Button>
        </div>
      </header>

      <div className='relative flex min-h-0 flex-1 overflow-hidden'>
        <div
          className='relative flex min-h-0 min-w-0 flex-1 flex-col'
          onDragEnter={(event) => {
            if (!acceptStageDrop) return
            if (!event.dataTransfer?.types?.includes('Files')) return
            event.preventDefault()
            dragDepthRef.current += 1
            setDragActive(true)
          }}
          onDragOver={(event) => {
            if (!acceptStageDrop) return
            if (!event.dataTransfer?.types?.includes('Files')) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'copy'
          }}
          onDragLeave={(event) => {
            if (!acceptStageDrop) return
            event.preventDefault()
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
            if (dragDepthRef.current === 0) setDragActive(false)
          }}
          onDrop={(event) => {
            if (!acceptStageDrop) return
            event.preventDefault()
            dragDepthRef.current = 0
            setDragActive(false)
            const dropped = [...(event.dataTransfer?.files ?? [])]
            void handleStageDrop(dropped)
          }}
        >
          <div className='studio-stage min-h-0 flex-1 overflow-y-auto overscroll-contain pb-56 sm:pb-52'>
            {stageBody}
          </div>

          {dragActive && (
            <div className='border-primary/70 bg-background/80 z-overlay pointer-events-none absolute inset-3 flex items-center justify-center rounded-3xl border-2 border-dashed backdrop-blur-md'>
              <div className='bg-card/95 border-border/70 shadow-panel flex flex-col items-center gap-2 rounded-2xl border px-6 py-4 text-center'>
                <Upload className='text-primary size-6' aria-hidden='true' />
                <p className='text-foreground text-sm font-medium'>
                  {t('Drop files to attach as references')}
                </p>
                <p className='text-muted-foreground text-2xs'>
                  {controller.draft.mediaLabel}
                </p>
              </div>
            </div>
          )}

          <div className='from-background via-background/85 z-sticky pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t to-transparent px-2 pt-8 pb-2.5 sm:px-5 sm:pb-4'>
            <StickyAudioBar />

            {storyboardMode ? (
              <div className='playground-composer-surface border-border/75 bg-card/90 supports-backdrop-filter:bg-card/80 shadow-lifted ring-foreground/5 pointer-events-auto mx-auto flex w-full max-w-4xl flex-col gap-2 rounded-2xl border p-2.5 ring-1 backdrop-blur-2xl ring-inset'>
                {storyboardShortfall !== null && (
                  <div
                    role='alert'
                    className='text-destructive text-2xs flex items-center gap-1.5 px-1 font-medium'
                  >
                    <AlertTriangle
                      className='size-3.5 shrink-0'
                      aria-hidden='true'
                    />
                    <span>{t('Your balance does not cover this run.')}</span>
                    <Link to='/billing' className='font-semibold underline'>
                      {t('Top up')}
                    </Link>
                  </div>
                )}
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='flex flex-wrap items-center gap-1.5'>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-8 gap-1.5 rounded-full text-xs'
                      onClick={() => setScriptSheetOpen(true)}
                    >
                      <FileText className='size-3.5' aria-hidden='true' />
                      {t('Edit Script & AI Split')}
                    </Button>
                    {modelPicker}
                    <Popover>
                      <PopoverTrigger
                        render={
                          <Button
                            type='button'
                            size='sm'
                            variant='outline'
                            className='h-8 gap-1.5 rounded-full text-xs'
                          />
                        }
                      >
                        <SlidersHorizontal
                          className='size-3.5'
                          aria-hidden='true'
                        />
                        {t('Settings')}
                      </PopoverTrigger>
                      <PopoverContent
                        side='top'
                        align='start'
                        sideOffset={8}
                        className='w-80 space-y-4 p-4'
                      >
                        <PopoverHeader>
                          <PopoverTitle className='text-xs font-semibold'>
                            {t('Generation parameters')}
                          </PopoverTitle>
                        </PopoverHeader>
                        {advancedContent}
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className='flex items-center gap-2'>
                    <PriceHintBadge
                      model={pricingModel}
                      group={controller.draft.group}
                      groupRatio={controller.draft.groupRatio}
                      jobCount={storyboardEstimateParams.n}
                      estimateParams={storyboardEstimateParams}
                    />
                    <Button
                      type='button'
                      size='sm'
                      className='h-8 gap-1.5 rounded-full px-4 text-xs font-semibold'
                      disabled={
                        runnableScenes.length === 0 ||
                        storyboardShortfall !== null
                      }
                      onClick={() => void storyboard.generate(runnableScenes)}
                    >
                      <Sparkles className='size-3.5' aria-hidden='true' />
                      {t('Generate {{count}} scenes', {
                        count: runnableScenes.length,
                      })}
                    </Button>
                  </div>
                </div>
              </div>
            ) : (
              <GenerationComposer
                controller={controller}
                pricingModel={pricingModel}
                modelPicker={modelPicker}
                advancedContent={advancedContent}
                advancedActiveCount={advancedActiveCount}
                dragActive={dragActive}
              />
            )}
          </div>
        </div>

        <StudioInspectorPanel
          run={inspectState?.current ?? null}
          canEditCloud={Boolean(inspectState && inspectState.current.id > 0)}
          hasPrev={inspectIndex > 0}
          hasNext={
            inspectIndex >= 0 && inspectIndex < inspectSiblings.length - 1
          }
          onPrev={() => {
            if (inspectIndex <= 0) return
            const prev = inspectSiblings[inspectIndex - 1]
            if (prev) {
              setInspectState({ current: prev, siblings: inspectSiblings })
            }
          }}
          onNext={() => {
            if (
              inspectIndex < 0 ||
              inspectIndex >= inspectSiblings.length - 1
            ) {
              return
            }
            const next = inspectSiblings[inspectIndex + 1]
            if (next) {
              setInspectState({ current: next, siblings: inspectSiblings })
            }
          }}
          onClose={() => setInspectState(null)}
          onOpenLightbox={
            inspectState?.current.modality === 'image' &&
            inspectState.current.resultUrl
              ? () => {
                  const imageSiblings = inspectSiblings.filter(
                    (item) =>
                      item.modality === 'image' && Boolean(item.resultUrl)
                  )
                  const idx = Math.max(
                    0,
                    imageSiblings.findIndex(
                      (item) => item.id === inspectState.current.id
                    )
                  )
                  setInspectorLightbox({
                    items: imageSiblings.map((item) => ({
                      url: item.resultUrl as string,
                      alt: item.prompt || t('Generated image'),
                      caption: item.prompt,
                      assetId: item.assetId,
                      meta: {
                        model: item.model,
                        prompt: item.prompt,
                        createdAt: item.createdAt,
                        mediaType: 'image',
                      },
                    })),
                    index: idx,
                  })
                }
              : undefined
          }
          onReuse={controller.reusePrompt}
          onUseAsReference={
            supportsReferences &&
            inspectState?.current.modality === 'image' &&
            inspectState.current.resultUrl
              ? () => {
                  const target = inspectState.current
                  if (!target.resultUrl) return
                  void controller.addReferencesFromResults([
                    { url: target.resultUrl, assetId: target.assetId },
                  ])
                }
              : undefined
          }
          onVary={
            tool === 'image' &&
            inspectState?.current.modality === 'image' &&
            inspectState.current.resultUrl
              ? () => {
                  const target = inspectState.current
                  if (!target.resultUrl) return
                  void controller.varyResult({
                    url: target.resultUrl,
                    assetId: target.assetId,
                    prompt: target.prompt,
                  })
                }
              : undefined
          }
          onContinueFromFrame={
            tool === 'video' ? controller.continueFromFrame : undefined
          }
          onSendToCanvas={
            inspectState?.current.resultUrl
              ? () => {
                  if (!workspace.requireAuthentication()) return
                  const target = inspectState.current
                  let matched: StudioRunSummary | undefined
                  for (const batch of controller.batches) {
                    const hit = batch.runs.find((item) => item.id === target.id)
                    if (hit) {
                      matched = hit
                      break
                    }
                  }
                  const summary: StudioRunSummary = matched ?? {
                    id: target.id,
                    prompt: target.prompt,
                    model: target.model,
                    resultUrl: target.resultUrl,
                    assetId: target.assetId,
                    taskId: target.taskId,
                    createdAt: target.createdAt ?? Date.now(),
                  }
                  canvas.sendToCanvas([summary])
                }
              : undefined
          }
          onUpdated={(updated) => {
            let nextTags: string[] = []
            try {
              const parsed = updated.tags
                ? (JSON.parse(updated.tags) as unknown)
                : []
              if (Array.isArray(parsed)) {
                nextTags = parsed.filter(
                  (v): v is string => typeof v === 'string'
                )
              }
            } catch {
              nextTags = []
            }
            usePlaygroundStore.setState((state) => ({
              sessions: state.sessions.map((session) =>
                isStudioSession(session)
                  ? {
                      ...session,
                      runs: (session.runs ?? []).map((run) =>
                        run.id === updated.id
                          ? {
                              ...run,
                              favorite: updated.favorite,
                              folder: updated.folder,
                              tags: nextTags,
                            }
                          : run
                      ),
                    }
                  : session
              ),
            }))
            setInspectState((prev) =>
              prev
                ? {
                    current: {
                      ...prev.current,
                      favorite: updated.favorite,
                      folder: updated.folder,
                      tags: nextTags,
                    },
                    siblings: prev.siblings.map((item) =>
                      item.id === updated.id
                        ? {
                            ...item,
                            favorite: updated.favorite,
                            folder: updated.folder,
                            tags: nextTags,
                          }
                        : item
                    ),
                  }
                : null
            )
          }}
        />
      </div>

      <MediaLightbox
        open={inspectorLightbox != null}
        onOpenChange={(open) => {
          if (!open) setInspectorLightbox(null)
        }}
        items={inspectorLightbox?.items ?? []}
        index={inspectorLightbox?.index ?? 0}
        onIndexChange={(index) =>
          setInspectorLightbox((state) => (state ? { ...state, index } : state))
        }
      />

      <Sheet
        open={Boolean(shell?.projectsOpen)}
        onOpenChange={(open) => shell?.setProjectsOpen(open)}
      >
        <SheetContent side='left' className='w-full max-w-sm gap-0 p-0'>
          <SheetHeader className='sr-only'>
            <SheetTitle>{t('Projects')}</SheetTitle>
          </SheetHeader>
          <SessionHistoryPanel
            embedded
            onSelectSession={() => shell?.setProjectsOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <Sheet
        open={Boolean(shell?.apiOpen)}
        onOpenChange={(open) => shell?.setApiOpen(open)}
      >
        <SheetContent side='right' className='w-full max-w-xl gap-0 p-0'>
          <SheetHeader className='sr-only'>
            <SheetTitle>{t('API snippet')}</SheetTitle>
          </SheetHeader>
          <ApiSnippetPanel
            modality={tool}
            model={model}
            prompt={controller.text}
            settings={controller.draft.settings}
            draft={controller.draft}
          />
        </SheetContent>
      </Sheet>

      {storyboardMode && (
        <Sheet open={scriptSheetOpen} onOpenChange={setScriptSheetOpen}>
          <SheetContent side='left' className='w-full max-w-md gap-0 p-0'>
            <SheetHeader className='border-border/60 border-b px-4 py-3'>
              <SheetTitle>{t('Storyboard script')}</SheetTitle>
            </SheetHeader>
            <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain p-4'>
              <StoryboardScriptPanel
                storyboard={storyboard}
                chatModels={chatModels}
              />
            </div>
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
