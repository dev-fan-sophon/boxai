import { nanoid } from 'nanoid'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import {
  MAX_STORYBOARD_SCENES,
  type CreateTool,
} from '@/features/create/constants'

/** Single prompt, one prompt per line, or a scene-by-scene storyboard. */
export type CreateMode = 'single' | 'batch' | 'storyboard'

export type CreateMainTab = 'results' | 'projects' | 'api'

/**
 * A first frame attached to a scene. `dataUrl` lives for the current tab
 * only; after a reload the uploaded asset id is refetched before submit.
 */
export type StoryboardFrame = {
  id: string
  name: string
  assetId?: number
  dataUrl?: string
}

export type StoryboardScene = {
  id: string
  prompt: string
  frame?: StoryboardFrame
  selected: boolean
  /** Batch of the latest generation; links the scene to its feed results. */
  batchId?: string
}

export type StoryboardDraft = {
  script: string
  style: string
  shotCount: number
  scenes: StoryboardScene[]
  /**
   * Generate scenes one after another, each starting from the previous
   * scene's last frame (unless the scene has its own first frame).
   */
  chainScenes?: boolean
}

const EMPTY_STORYBOARD: StoryboardDraft = {
  script: '',
  style: '',
  shotCount: 4,
  scenes: [],
}

export type StudioTheme = 'dark' | 'light'

export type StudioFeedOrder = 'newest' | 'oldest'

export type StudioLibraryLayout = 'masonry' | 'grid'

type CreateStoreState = {
  lastTool: CreateTool
  /** Storyboard is a video-only mode; image/video batch mode stays in studio settings. */
  storyboardMode: boolean
  mainTab: CreateMainTab
  /** Chat model that splits a script into scenes. */
  storyboardModel: string
  /** Studio defaults to a dark gallery ambiance, toggleable independently. */
  studioTheme: StudioTheme
  feedOrder: StudioFeedOrder
  libraryLayout: StudioLibraryLayout
  /** Storyboards by studio session id. */
  storyboards: Record<string, StoryboardDraft>

  setLastTool: (tool: CreateTool) => void
  setStoryboardMode: (enabled: boolean) => void
  setMainTab: (tab: CreateMainTab) => void
  setStoryboardModel: (model: string) => void
  setStudioTheme: (theme: StudioTheme) => void
  toggleStudioTheme: () => void
  setFeedOrder: (order: StudioFeedOrder) => void
  setLibraryLayout: (layout: StudioLibraryLayout) => void
  patchStoryboard: (
    sessionId: string,
    patch: Partial<Omit<StoryboardDraft, 'scenes'>>
  ) => void
  setScenes: (
    sessionId: string,
    updater: (scenes: StoryboardScene[]) => StoryboardScene[]
  ) => void
  hydrateStoryboard: (sessionId: string, draft: StoryboardDraft) => void
  resetCreateData: () => void
}

export function newStoryboardScene(prompt = ''): StoryboardScene {
  return { id: nanoid(10), prompt, selected: true }
}

export function selectStoryboard(
  state: Pick<CreateStoreState, 'storyboards'>,
  sessionId: string | null | undefined
): StoryboardDraft {
  if (!sessionId) return EMPTY_STORYBOARD
  return state.storyboards[sessionId] ?? EMPTY_STORYBOARD
}

function stripTransientFrames(draft: StoryboardDraft): StoryboardDraft {
  return {
    ...draft,
    scenes: draft.scenes.map((scene) => {
      if (!scene.frame) return scene
      if (!scene.frame.assetId) return { ...scene, frame: undefined }
      return { ...scene, frame: { ...scene.frame, dataUrl: undefined } }
    }),
  }
}

/** Serialize storyboard draft for cloud storage, omitting local-only frame data URLs. */
export function serializeStoryboardDraft(draft: StoryboardDraft): string {
  return JSON.stringify(stripTransientFrames(draft))
}

/** Parse and normalize a cloud-persisted storyboard JSON string. */
export function parseStoryboardDraft(
  raw: string | null | undefined
): StoryboardDraft | null {
  if (!raw?.trim()) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const record = parsed as Record<string, unknown>
    const script = typeof record.script === 'string' ? record.script : ''
    const style = typeof record.style === 'string' ? record.style : ''
    const rawShotCount = Number(record.shotCount)
    const shotCount =
      Number.isFinite(rawShotCount) && rawShotCount > 0
        ? Math.min(MAX_STORYBOARD_SCENES, Math.round(rawShotCount))
        : 4
    const chainScenes = record.chainScenes === true
    const rawScenes = Array.isArray(record.scenes) ? record.scenes : []
    const scenes: StoryboardScene[] = []
    for (const item of rawScenes) {
      if (!item || typeof item !== 'object') continue
      const row = item as Record<string, unknown>
      const id = typeof row.id === 'string' && row.id ? row.id : nanoid(10)
      const prompt = typeof row.prompt === 'string' ? row.prompt : ''
      const selected = row.selected !== false
      const batchId =
        typeof row.batchId === 'string' && row.batchId ? row.batchId : undefined
      let frame: StoryboardFrame | undefined
      if (row.frame && typeof row.frame === 'object') {
        const rawFrame = row.frame as Record<string, unknown>
        const assetId =
          typeof rawFrame.assetId === 'number' && rawFrame.assetId > 0
            ? rawFrame.assetId
            : undefined
        if (assetId) {
          frame = {
            id:
              typeof rawFrame.id === 'string' && rawFrame.id
                ? rawFrame.id
                : nanoid(8),
            name: typeof rawFrame.name === 'string' ? rawFrame.name : '',
            assetId,
          }
        }
      }
      scenes.push({
        id,
        prompt,
        selected,
        ...(batchId ? { batchId } : {}),
        ...(frame ? { frame } : {}),
      })
      if (scenes.length >= MAX_STORYBOARD_SCENES) break
    }
    if (!script.trim() && !style.trim() && scenes.length === 0) return null
    return {
      script,
      style,
      shotCount,
      ...(chainScenes ? { chainScenes: true } : {}),
      scenes,
    }
  } catch {
    return null
  }
}

/** Keep storyboards small in storage: frame bytes are re-read from assets. */
function persistableStoryboards(
  storyboards: Record<string, StoryboardDraft>
): Record<string, StoryboardDraft> {
  const next: Record<string, StoryboardDraft> = {}
  for (const [sessionId, draft] of Object.entries(storyboards)) {
    next[sessionId] = stripTransientFrames(draft)
  }
  return next
}

export const useCreateStore = create<CreateStoreState>()(
  persist(
    (set) => ({
      lastTool: 'image',
      storyboardMode: false,
      mainTab: 'results',
      storyboardModel: '',
      studioTheme: 'dark',
      feedOrder: 'newest',
      libraryLayout: 'masonry',
      storyboards: {},

      setLastTool: (lastTool) => set({ lastTool }),
      setStoryboardMode: (storyboardMode) => set({ storyboardMode }),
      setMainTab: (mainTab) => set({ mainTab }),
      setStoryboardModel: (storyboardModel) => set({ storyboardModel }),
      setStudioTheme: (studioTheme) => set({ studioTheme }),
      toggleStudioTheme: () =>
        set((state) => ({
          studioTheme: state.studioTheme === 'dark' ? 'light' : 'dark',
        })),
      setFeedOrder: (feedOrder) => set({ feedOrder }),
      setLibraryLayout: (libraryLayout) => set({ libraryLayout }),
      patchStoryboard: (sessionId, patch) =>
        set((state) => ({
          storyboards: {
            ...state.storyboards,
            [sessionId]: { ...selectStoryboard(state, sessionId), ...patch },
          },
        })),
      setScenes: (sessionId, updater) =>
        set((state) => {
          const current = selectStoryboard(state, sessionId)
          return {
            storyboards: {
              ...state.storyboards,
              [sessionId]: {
                ...current,
                scenes: updater(current.scenes).slice(0, MAX_STORYBOARD_SCENES),
              },
            },
          }
        }),
      hydrateStoryboard: (sessionId, draft) =>
        set((state) => {
          const existing = state.storyboards[sessionId]
          const hasLocal = Boolean(
            existing &&
            (existing.script.trim() ||
              existing.style.trim() ||
              existing.scenes.length > 0)
          )
          if (hasLocal) return state
          return {
            storyboards: {
              ...state.storyboards,
              [sessionId]: stripTransientFrames(draft),
            },
          }
        }),
      resetCreateData: () => set({ storyboards: {} }),
    }),
    {
      name: 'create_store_v1',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        lastTool: state.lastTool,
        storyboardMode: state.storyboardMode,
        mainTab: state.mainTab,
        storyboardModel: state.storyboardModel,
        studioTheme: state.studioTheme,
        feedOrder: state.feedOrder,
        libraryLayout: state.libraryLayout,
        storyboards: persistableStoryboards(state.storyboards),
      }),
    }
  )
)
