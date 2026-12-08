/* eslint-disable react-refresh/only-export-components -- test fixture entry */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import i18next from 'i18next'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'

import { TooltipProvider } from '@/components/ui/tooltip'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import { useAuthStore } from '@/stores/auth-store'
import { usePlaygroundStore } from '@/stores/playground-store'

import { GenerationComposer } from './components/composer/generation-composer'
import { StudioFeed } from './components/feed/studio-feed'
import { PendingTile } from './components/feed/studio-tiles'
import {
  MediaReferenceSlot,
  type MediaReference,
} from './components/references/media-reference-slot'
import { useGenerationController } from './hooks/use-generation-controller'
import { useGenerationDraft } from './hooks/use-generation-draft'
import { useStudio } from './hooks/use-studio'

// Real components and HTTP calls; only the test's network routes supply data.
await i18next
  .use(initReactI18next)
  .init({ lng: 'en', resources: {}, fallbackLng: 'en' })
const client = new QueryClient({
  defaultOptions: { queries: { retry: false } },
})
const rootElement = document.querySelector('#root')
if (!rootElement) throw new Error('Missing lifecycle fixture root')
const root = createRoot(rootElement)

/** The real composer, wired to a real controller with fixture references. */
function ComposerFixture(props: {
  modality: 'image' | 'video'
  references: MediaReference[]
  referenceVideos?: MediaReference[]
}) {
  const studio = useStudio()
  const controller = useGenerationController({
    modality: props.modality,
    studio,
    canSubmit: () => true,
  })
  const draft = useGenerationDraft({
    modality: props.modality,
    text: controller.text,
    references: props.references,
    referenceVideos: props.referenceVideos,
    uploading: false,
  })
  return (
    <GenerationComposer
      controller={{
        ...controller,
        draft,
        references: props.references,
        referenceVideos: props.referenceVideos ?? [],
        setReferences: (value) => {
          if (Array.isArray(value)) window.referenceChanges.push(value)
        },
        setReferenceVideos: (value) => {
          if (Array.isArray(value)) window.referenceVideoChanges.push(value)
        },
      }}
    />
  )
}

function FundingSubmissionFixture(props: { modality: 'image' | 'video' }) {
  const studio = useStudio()
  return (
    <>
      <button
        type='button'
        onClick={() =>
          studio.startBatch({
            modality: props.modality,
            sessionId: 'funding-test',
            model:
              props.modality === 'image'
                ? 'gpt-image-1'
                : 'dreamina-seedance-2-5',
            group: 'g',
            prompts: [`A landscape ${props.modality}`],
            references: [],
          })
        }
      >
        Generate test {props.modality}
      </button>
      {studio.pendingRuns.map((job) => (
        <PendingTile
          key={job.clientId}
          job={job}
          ratio={16 / 9}
          showPrompt={false}
          onRetry={() => studio.retryRuns([job.clientId])}
          onDismiss={() => studio.dismissRuns([job.clientId])}
          onCancel={() => studio.cancelQueued([job.clientId])}
        />
      ))}
    </>
  )
}

export type LifecycleFixture = {
  fundingSubmission?: boolean | 'image'
  modality?: 'image' | 'audio' | 'video'
  runs?: StudioRunSummary[]
  references?: Omit<MediaReference, 'file'>[]
  referenceVideos?: Omit<MediaReference, 'file'>[]
  maxFiles?: number
  kind?: 'image' | 'video' | 'audio'
  attachable?: boolean
  unmount?: boolean
  videoComposer?: boolean
  /** Renders the image composer for this model instead. */
  imageComposerModel?: string
  group?: string
}

declare global {
  interface Window {
    renderLifecycleFixture: (state: LifecycleFixture) => void
    referenceChanges: MediaReference[][]
    referenceVideoChanges: MediaReference[][]
  }
}

window.referenceChanges = []
window.referenceVideoChanges = []
// Video capabilities are a signed-in endpoint; the fixture plays a user.
useAuthStore.getState().auth.setUser({ id: 1, username: 'fixture', role: 1 })
window.renderLifecycleFixture = (state) => {
  if (state.videoComposer || state.imageComposerModel) {
    usePlaygroundStore.setState((current) => ({
      config: {
        ...current.config,
        model: state.imageComposerModel ?? 'video-model',
        group: state.group ?? 'g',
      },
    }))
  }
  let attachmentContent: React.ReactNode = null
  if (!state.modality && !state.unmount && state.imageComposerModel) {
    attachmentContent = (
      <ComposerFixture modality='image' references={state.references ?? []} />
    )
  } else if (!state.modality && !state.unmount) {
    attachmentContent = state.videoComposer ? (
      <ComposerFixture
        modality='video'
        references={state.references ?? []}
        referenceVideos={state.referenceVideos ?? []}
      />
    ) : (
      <MediaReferenceSlot
        label='References'
        value={state.references ?? []}
        maxFiles={state.maxFiles}
        kind={state.kind}
        attachable={state.attachable}
        onChange={(value) => window.referenceChanges.push(value)}
      />
    )
  }
  flushSync(() =>
    root.render(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          {state.fundingSubmission && (
            <FundingSubmissionFixture
              modality={state.fundingSubmission === 'image' ? 'image' : 'video'}
            />
          )}
          {state.modality ? (
            <StudioFeed
              modality={state.modality}
              batches={[
                {
                  key: 'batch',
                  prompt: '',
                  prompts: [],
                  runs: state.runs ?? [],
                  pending: [],
                },
              ]}
              onReusePrompt={() => {}}
              onInspectRun={() => {}}
              onRerun={() => {}}
              onSendToCanvas={() => {}}
              sendingToCanvas={false}
              onRetry={() => {}}
              onCancelQueued={() => {}}
              onDismiss={() => {}}
            />
          ) : null}
          {attachmentContent}
        </TooltipProvider>
      </QueryClientProvider>
    )
  )
}
