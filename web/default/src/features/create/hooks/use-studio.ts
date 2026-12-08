import { useQueryClient } from '@tanstack/react-query'
import { t } from 'i18next'
import { nanoid } from 'nanoid'
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  createPlaygroundRun,
  generateImages,
  generateSpeech,
  getVideoCapabilities,
  remixVideo,
  submitVideo,
  transcribeOpenAIAudio,
} from '@/features/playground/api'
import {
  ensureActiveStudioProjectId,
  recordActiveStudioRun,
} from '@/features/playground/hooks/use-session-cloud-sync'
import {
  getVideoCapabilityMode,
  type VideoCapabilities,
} from '@/features/playground/hooks/use-video-capabilities'
import {
  generatedMediaExtension,
  persistGeneratedMediaAsset,
} from '@/features/playground/lib/download-generated-media'
import type { StudioRunSummary } from '@/features/playground/lib/session/session-types'
import { parseRequestErrorDetails } from '@/features/playground/lib/streaming/request-error-utils'
import {
  getAudioCapabilities,
  inferFallbackAudioCapabilities,
} from '@/features/playground/lib/studio/audio-capabilities'
import { studioGenerationLimiters } from '@/features/playground/lib/studio/generation-limiter'
import {
  createLocalRunId,
  type PendingStudioRun,
  type StudioGenerationInput,
} from '@/features/playground/lib/studio/studio-feed'
import { getVideoUploadProfile } from '@/features/playground/lib/studio/video-capabilities'
import { buildPlaygroundVideoSubmitInput } from '@/features/playground/lib/studio/video-submit'
import type { StudioSettings } from '@/features/playground/types'
import { usePlaygroundStore } from '@/stores/playground-store'

import { CreateWorkspaceContext } from '../context/workspace-context'
import {
  alignAudio,
  changeVoice,
  composeMusic,
  generateSoundEffect,
  isolateAudio,
  synthesizeDialogue,
  synthesizeSpeech,
  transcribeAudio,
} from '../lib/audio-api'
import { resolveAudioInput } from '../lib/audio-inputs'
import { recordGenerationDuration } from '../lib/generation-eta'
import {
  getImageCapabilities,
  imageCapabilitiesQueryKey,
} from '../lib/image-capabilities-api'
import { encodeTranscript, transcriptFromElevenLabs } from '../lib/transcript'
import { audioCapabilitiesQueryKey } from './use-audio-capabilities'

/**
 * The provider returned output (already billed) that could not be saved to the
 * asset library. Its data: or blob: URL dies with the tab, so the job stays on
 * the card with a save retry instead of being recorded without a result.
 */
class UnsavedOutputError extends Error {
  constructor(readonly unsaved: NonNullable<PendingStudioRun['unsaved']>) {
    super('Generated output could not be saved.')
  }
}

const SAVE_RETRY_DELAYS_MS = [0, 1_000, 3_000]

async function persistWithRetry(
  url: string,
  filename: string,
  kind: 'image' | 'audio'
) {
  let lastError: unknown
  for (const delay of SAVE_RETRY_DELAYS_MS) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay))
    try {
      return await persistGeneratedMediaAsset(url, filename, kind)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function buildRunParamsJson(
  generation: StudioGenerationInput,
  snapshot: StudioSettings
): string | undefined {
  let payload: Record<string, unknown>
  if (generation.modality === 'image') {
    payload = {
      size: snapshot.imageSize,
      aspectRatio: snapshot.imageAspectRatio,
      resolution: snapshot.imageResolution,
      quality: snapshot.imageQuality,
      background: snapshot.imageBackground,
      outputFormat: snapshot.imageOutputFormat,
      ...(snapshot.imageSeed !== null ? { seed: snapshot.imageSeed } : {}),
      ...((snapshot.imageNegativePrompt ?? '').trim()
        ? { negativePrompt: (snapshot.imageNegativePrompt ?? '').trim() }
        : {}),
    }
  } else if (generation.modality === 'video') {
    payload = {
      aspectRatio: snapshot.videoAspectRatio,
      resolution: snapshot.videoResolution,
      duration: snapshot.videoDuration,
      generateAudio: snapshot.videoGenerateAudio,
      ...(snapshot.videoSeed !== null ? { seed: snapshot.videoSeed } : {}),
      ...(snapshot.videoWatermark ? { watermark: true } : {}),
      ...((snapshot.videoNegativePrompt ?? '').trim()
        ? { negativePrompt: (snapshot.videoNegativePrompt ?? '').trim() }
        : {}),
      ...(snapshot.videoCameraControl
        ? { cameraControl: snapshot.videoCameraControl }
        : {}),
    }
  } else {
    const tool = generation.audio?.tool ?? 'speech'
    const isMiniMax = generation.model.toLowerCase().includes('speech-')
    let voice: string = snapshot.voice
    let speed = snapshot.speed
    let format = snapshot.audioFormat
    if (isMiniMax) {
      voice = snapshot.minimaxVoiceId
    } else if (generation.audio?.native) {
      voice = snapshot.elevenVoiceId
      speed = snapshot.elevenSpeed
      format = snapshot.elevenOutputFormat
    }
    payload = {
      audioTool: tool,
      voice,
      speed,
      format,
      ...(isMiniMax
        ? {
            emotion: snapshot.minimaxEmotion,
            pitch: snapshot.minimaxPitch,
            volume: snapshot.minimaxVolume,
            languageBoost: snapshot.minimaxLanguageBoost,
          }
        : {}),
      ...(generation.audio?.native && tool === 'speech'
        ? {
            stability: snapshot.elevenStability,
            similarity: snapshot.elevenSimilarity,
            style: snapshot.elevenStyle,
            dialogueMode: snapshot.dialogueMode,
          }
        : {}),
      ...(tool === 'sfx' ? { sfxDuration: snapshot.sfxDuration } : {}),
      ...(tool === 'music'
        ? {
            musicLengthSeconds: snapshot.musicLengthSeconds,
            musicInstrumental: snapshot.musicInstrumental,
          }
        : {}),
      ...(tool === 'transcribe' && snapshot.sttLanguage
        ? { sttLanguage: snapshot.sttLanguage }
        : {}),
    }
  }
  try {
    return JSON.stringify(payload)
  } catch {
    return undefined
  }
}

/**
 * Batch generation engine for the studio modalities. A submit becomes a batch
 * of single-output jobs that share a batch id; each job waits for a slot in
 * the per-modality limiter, runs, and finalizes into the owning session's run
 * history, so results stream into one feed card as they finish. Failed jobs
 * stay on the card with a retry; queued jobs can be cancelled.
 */
export type UseStudioResult = ReturnType<typeof useStudio>

export type StudioBatchRequest = Omit<
  StudioGenerationInput,
  'prompt' | 'batchId'
> & {
  /** One prompt per job, already expanded by `planGenerationJobs`. */
  prompts: string[]
}

export function useStudio() {
  const queryClient = useQueryClient()
  const workspace = useContext(CreateWorkspaceContext)
  const findCatalogModelRef = useRef(workspace?.findCatalogModel)
  useEffect(() => {
    findCatalogModelRef.current = workspace?.findCatalogModel
  }, [workspace?.findCatalogModel])
  const settings = usePlaygroundStore((state) => state.studioSettings)
  const setSettings = usePlaygroundStore((state) => state.setStudioSettings)
  const [pendingRuns, setPendingRuns] = useState<PendingStudioRun[]>([])
  const pendingRef = useRef<PendingStudioRun[]>([])
  const cancelledRef = useRef(new Set<string>())
  const blobUrlsRef = useRef<string[]>([])
  const unmountedRef = useRef(false)

  // Leaving the playground drops every job still waiting for a slot — the
  // user can no longer see or cancel them, so they must not start (and bill)
  // later. Jobs already running finish and land in the session history.
  useEffect(() => {
    unmountedRef.current = false
    const cancelled = cancelledRef.current
    return () => {
      unmountedRef.current = true
      for (const entry of pendingRef.current) {
        if (entry.status === 'queued') cancelled.add(entry.clientId)
      }
      for (const url of blobUrlsRef.current) URL.revokeObjectURL(url)
      blobUrlsRef.current = []
    }
  }, [])

  // Results that finish in a background tab show up in its title until the
  // user comes back.
  const unseenRef = useRef(0)
  const titleRef = useRef('')
  const noteCompletion = useCallback(() => {
    if (!document.hidden) return
    if (unseenRef.current === 0) titleRef.current = document.title
    unseenRef.current += 1
    document.title = `(${unseenRef.current}) ✓ ${titleRef.current}`
  }, [])
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden || unseenRef.current === 0) return
      document.title = titleRef.current
      unseenRef.current = 0
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const updatePending = useCallback(
    (updater: (previous: PendingStudioRun[]) => PendingStudioRun[]) => {
      pendingRef.current = updater(pendingRef.current)
      setPendingRuns(pendingRef.current)
    },
    []
  )

  const patchPending = useCallback(
    (clientId: string, patch: Partial<PendingStudioRun>) => {
      updatePending((previous) =>
        previous.map((entry) =>
          entry.clientId === clientId ? { ...entry, ...patch } : entry
        )
      )
    },
    [updatePending]
  )

  const removePending = useCallback(
    (clientIds: string[]) => {
      const ids = new Set(clientIds)
      updatePending((previous) =>
        previous.filter((entry) => !ids.has(entry.clientId))
      )
    },
    [updatePending]
  )

  const finalizeRun = useCallback(
    async (input: {
      generation: StudioGenerationInput
      assetId?: number
      taskId?: string
      fallbackUrl?: string
      projectId: number
      paramsJson?: string
    }) => {
      const { generation } = input
      const cloudRun = await createPlaygroundRun({
        modality: generation.modality,
        model: generation.model,
        prompt: generation.prompt,
        asset_id: input.assetId,
        task_id: input.taskId,
        batch_id: generation.batchId,
        project_id: input.projectId || undefined,
        params_json: input.paramsJson,
        result_url: /^https?:\/\//i.test(input.fallbackUrl ?? '')
          ? input.fallbackUrl
          : undefined,
      })
      const run: StudioRunSummary = cloudRun
        ? {
            id: cloudRun.id,
            model: cloudRun.model,
            prompt: cloudRun.prompt,
            resultUrl: cloudRun.result_url || input.fallbackUrl,
            assetId: cloudRun.asset_id,
            taskId: cloudRun.task_id,
            batchId: generation.batchId,
            paramsJson: cloudRun.params_json || input.paramsJson,
            createdAt: cloudRun.created_at
              ? cloudRun.created_at * 1000
              : Date.now(),
          }
        : {
            id: createLocalRunId(),
            model: generation.model,
            prompt: generation.prompt,
            resultUrl: input.fallbackUrl,
            assetId: input.assetId,
            taskId: input.taskId,
            batchId: generation.batchId,
            paramsJson: input.paramsJson,
            createdAt: Date.now(),
          }
      const previewUrl = run.resultUrl
      recordActiveStudioRun({
        sessionId: generation.sessionId,
        prompt: generation.prompt,
        model: generation.model,
        previewUrls:
          previewUrl &&
          !previewUrl.startsWith('data:') &&
          !previewUrl.startsWith('blob:')
            ? [previewUrl]
            : undefined,
        run,
      })
    },
    []
  )

  const executeImageRun = useCallback(
    async (generation: StudioGenerationInput, snapshot: StudioSettings) => {
      // Unmodeled or unreachable capabilities fall back to the legacy body.
      const capabilities = await queryClient
        .fetchQuery({
          queryKey: imageCapabilitiesQueryKey(
            generation.group,
            generation.model
          ),
          queryFn: () =>
            getImageCapabilities(generation.group, generation.model),
          staleTime: 5 * 60_000,
        })
        .catch(() => null)
      const catalogModel = findCatalogModelRef.current?.(generation.model)
      const generated = await generateImages({
        model: generation.model,
        group: generation.group,
        prompt: generation.prompt,
        // Every job is one image; the batch supplies the count.
        settings: { ...snapshot, imageCount: 1 },
        referenceImage: generation.references[0] ?? null,
        referenceImages: generation.references.slice(1),
        editMode: generation.references.length > 0,
        capabilities,
        metadata: catalogModel,
        mask: generation.mask,
      })
      if (generated.length === 0) {
        throw new Error(t('The model returned no images.'))
      }
      const projectId = await ensureActiveStudioProjectId(generation.sessionId)
      const paramsJson = buildRunParamsJson(generation, snapshot)
      const unsaved: { url: string; filename: string }[] = []
      for (const [index, image] of generated.entries()) {
        // Providers return base64 or short-lived URLs; archiving the bytes as
        // a private asset keeps the result in history after a reload.
        let assetId = image.assetId
        if (!assetId) {
          const extension =
            /^data:image\/(png|jpeg|webp)/.exec(image.url)?.[1] ?? 'png'
          const filename = `studio-image-${Date.now()}-${index}.${extension === 'jpeg' ? 'jpg' : extension}`
          try {
            assetId = (await persistWithRetry(image.url, filename, 'image')).id
          } catch {
            // A provider URL still works as the run's result for a while; a
            // data: URL would be lost, so it waits for a save retry.
            if (!/^https?:\/\//i.test(image.url)) {
              unsaved.push({ url: image.url, filename })
              continue
            }
          }
        }
        await finalizeRun({
          generation,
          assetId,
          fallbackUrl: image.url,
          projectId,
          paramsJson,
        })
      }
      await queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
      if (unsaved.length > 0) {
        throw new UnsavedOutputError({
          kind: 'image',
          previewUrl: unsaved[0].url,
          save: async () => {
            while (unsaved.length > 0) {
              const item = unsaved[0]
              const asset = await persistWithRetry(
                item.url,
                item.filename,
                'image'
              )
              await finalizeRun({
                generation,
                assetId: asset.id,
                fallbackUrl: item.url,
                projectId,
                paramsJson,
              })
              unsaved.shift()
            }
            await queryClient.invalidateQueries({
              queryKey: ['playground', 'runs'],
            })
          },
        })
      }
    },
    [finalizeRun, queryClient]
  )

  const executeVideoRun = useCallback(
    async (generation: StudioGenerationInput, snapshot: StudioSettings) => {
      const profiles: VideoCapabilities = await getVideoCapabilities(
        generation.group,
        generation.model
      )
      const referenceMode =
        generation.referenceMode ??
        getVideoUploadProfile(profiles, snapshot.videoReferenceMode)?.mode ??
        snapshot.videoReferenceMode
      const typedMedia =
        referenceMode === 'references'
          ? (generation.referenceVideos?.length ?? 0) +
            (generation.referenceAudios?.length ?? 0)
          : 0
      const mode = getVideoCapabilityMode(
        generation.references.length + typedMedia > 0,
        referenceMode
      )
      const capabilities = profiles[mode]
      if (!capabilities) {
        throw new Error(
          t('This video mode is unavailable for the selected model.')
        )
      }
      const submission = await submitVideo(
        buildPlaygroundVideoSubmitInput({
          model: generation.model,
          group: generation.group,
          prompt: generation.prompt,
          settings: snapshot,
          referenceMode,
          references: generation.references,
          referenceVideos: generation.referenceVideos,
          referenceAudios: generation.referenceAudios,
          capabilities,
        })
      )
      if (!submission.taskId) {
        throw new Error(t('The provider did not return a task id.'))
      }
      const projectId = await ensureActiveStudioProjectId(generation.sessionId)
      const paramsJson = buildRunParamsJson(generation, snapshot)
      await finalizeRun({
        generation,
        taskId: submission.taskId,
        projectId,
        paramsJson,
      })
      await queryClient.invalidateQueries({
        queryKey: ['playground', 'task-history'],
      })
      await queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
    },
    [finalizeRun, queryClient]
  )

  /**
   * One audio job, routed by the sub-tool resolved at submit. Transcripts
   * are stored as the run text; every audio output is archived as a private
   * playground asset so the run keeps a durable URL after a reload.
   */
  const executeAudioRun = useCallback(
    async (generation: StudioGenerationInput, snapshot: StudioSettings) => {
      const audio = generation.audio ?? { tool: 'speech', native: false }
      const call = { model: generation.model, group: generation.group }
      const inputUrl = generation.references[0]
      const audioCaps = await queryClient
        .fetchQuery({
          queryKey: audioCapabilitiesQueryKey(
            generation.group,
            generation.model
          ),
          queryFn: () =>
            getAudioCapabilities(generation.group, generation.model),
          staleTime: 5 * 60_000,
        })
        .catch(() => inferFallbackAudioCapabilities(generation.model))
      const paramsJson = buildRunParamsJson(generation, snapshot)

      if (audio.tool === 'transcribe' || audio.tool === 'align') {
        if (!inputUrl) throw new Error(t('Attach an audio or video file.'))
        const file = await resolveAudioInput(inputUrl)
        let response
        if (audio.tool === 'align') {
          response = await alignAudio({
            ...call,
            file,
            text: generation.prompt,
          })
        } else if (audio.native) {
          response = await transcribeAudio({
            ...call,
            file,
            settings: snapshot,
          })
        } else {
          response = await transcribeOpenAIAudio({
            ...call,
            file,
            language: snapshot.sttLanguage || undefined,
          })
        }
        const transcript = transcriptFromElevenLabs(response, file.name)
        if (transcript.segments.length === 0) {
          throw new Error(t('No speech was detected in this file.'))
        }
        const projectId = await ensureActiveStudioProjectId(
          generation.sessionId
        )
        await finalizeRun({
          generation: { ...generation, prompt: encodeTranscript(transcript) },
          projectId,
          paramsJson,
        })
        await queryClient.invalidateQueries({
          queryKey: ['playground', 'runs'],
        })
        return
      }

      let blob: Blob
      if (
        audio.tool === 'speech' &&
        generation.dialogueTurns &&
        generation.dialogueTurns.length > 0
      ) {
        blob = await synthesizeDialogue({
          ...call,
          inputs: generation.dialogueTurns.map((turn) => ({
            voice_id: turn.voiceId,
            text: turn.text,
          })),
          settings: snapshot,
        })
      } else if (audioCaps?.family === 'minimax') {
        blob = await generateSpeech({
          ...call,
          text: generation.prompt,
          settings: snapshot,
          voiceId: snapshot.minimaxVoiceId,
          metadata: {
            voice_setting: {
              voice_id: snapshot.minimaxVoiceId,
              speed: snapshot.speed,
              vol: snapshot.minimaxVolume,
              pitch: snapshot.minimaxPitch,
              ...(snapshot.minimaxEmotion &&
              snapshot.minimaxEmotion !== 'neutral'
                ? { emotion: snapshot.minimaxEmotion }
                : {}),
            },
            ...(snapshot.minimaxLanguageBoost &&
            snapshot.minimaxLanguageBoost !== 'auto'
              ? { language_boost: snapshot.minimaxLanguageBoost }
              : {}),
          },
        })
      } else if (!audio.native) {
        blob = await generateSpeech({
          ...call,
          text: generation.prompt,
          settings: snapshot,
          ...(audioCaps?.supportsInstructions &&
          (snapshot.speechInstructions ?? '').trim()
            ? { instructions: (snapshot.speechInstructions ?? '').trim() }
            : {}),
        })
      } else if (audio.tool === 'sfx') {
        blob = await generateSoundEffect({
          ...call,
          text: generation.prompt,
          settings: snapshot,
        })
      } else if (audio.tool === 'music') {
        blob = await composeMusic({
          ...call,
          prompt: generation.prompt,
          settings: snapshot,
        })
      } else if (audio.tool === 'voice-changer' || audio.tool === 'isolate') {
        if (!inputUrl) throw new Error(t('Attach an audio or video file.'))
        const file = await resolveAudioInput(inputUrl)
        blob =
          audio.tool === 'isolate'
            ? await isolateAudio({ ...call, file })
            : await changeVoice({ ...call, file, settings: snapshot })
      } else {
        blob = await synthesizeSpeech({
          ...call,
          text: generation.prompt,
          settings: snapshot,
        })
      }
      if (blob.size === 0) throw new Error(t('The provider returned no audio.'))

      // Kept until the studio unmounts: it plays in the feed and is what a
      // save retry uploads. A job that finishes after unmount still saves.
      const resultUrl = URL.createObjectURL(blob)
      const filename = `studio-${audio.tool}-${Date.now()}.${generatedMediaExtension(blob.type, 'audio')}`
      const save = async () => {
        const asset = await persistWithRetry(resultUrl, filename, 'audio')
        const projectId = await ensureActiveStudioProjectId(
          generation.sessionId
        )
        await finalizeRun({
          generation,
          assetId: asset.id,
          fallbackUrl: unmountedRef.current ? undefined : resultUrl,
          projectId,
          paramsJson,
        })
        await queryClient.invalidateQueries({
          queryKey: ['playground', 'runs'],
        })
      }
      try {
        await save()
      } catch (error) {
        if (unmountedRef.current) {
          URL.revokeObjectURL(resultUrl)
          throw error
        }
        blobUrlsRef.current.push(resultUrl)
        throw new UnsavedOutputError({
          kind: 'audio',
          previewUrl: resultUrl,
          save,
        })
      }
      if (unmountedRef.current) {
        URL.revokeObjectURL(resultUrl)
      } else {
        blobUrlsRef.current.push(resultUrl)
      }
    },
    [finalizeRun, queryClient]
  )

  const enqueueJob = useCallback(
    (entry: PendingStudioRun) => {
      const limiter = studioGenerationLimiters[entry.input.modality]
      void limiter
        .schedule(async () => {
          // Cancelled while waiting for a slot: give the slot straight back.
          if (cancelledRef.current.has(entry.clientId)) return
          const startedAt = Date.now()
          patchPending(entry.clientId, { status: 'running', startedAt })
          if (entry.input.modality === 'image') {
            await executeImageRun(entry.input, entry.settings)
          } else if (entry.input.modality === 'video') {
            await executeVideoRun(entry.input, entry.settings)
          } else {
            await executeAudioRun(entry.input, entry.settings)
          }
          // Video jobs only submit here; their render time is not known yet.
          if (entry.input.modality !== 'video') {
            recordGenerationDuration(entry.input.model, Date.now() - startedAt)
          }
          removePending([entry.clientId])
          noteCompletion()
        })
        .catch((error: unknown) => {
          if (error instanceof UnsavedOutputError) {
            patchPending(entry.clientId, {
              status: 'error',
              error: undefined,
              errorCode: undefined,
              unsaved: error.unsaved,
            })
            return
          }
          const details = parseRequestErrorDetails(error)
          patchPending(entry.clientId, {
            status: 'error',
            error: details.errorMessage,
            errorCode: details.errorCode,
          })
        })
        .finally(() => {
          cancelledRef.current.delete(entry.clientId)
        })
    },
    [
      executeAudioRun,
      executeImageRun,
      executeVideoRun,
      noteCompletion,
      patchPending,
      removePending,
    ]
  )

  /** Queues one job per prompt as a single batch; returns the batch id. */
  const startBatch = useCallback(
    (request: StudioBatchRequest): string => {
      const batchId = nanoid(12)
      const snapshot = { ...usePlaygroundStore.getState().studioSettings }
      const queuedAt = Date.now()
      const entries: PendingStudioRun[] = request.prompts.map((prompt) => ({
        clientId: nanoid(10),
        input: {
          modality: request.modality,
          sessionId: request.sessionId,
          model: request.model,
          group: request.group,
          references: request.references,
          referenceVideos: request.referenceVideos,
          referenceAudios: request.referenceAudios,
          audio: request.audio,
          dialogueTurns: request.dialogueTurns,
          mask: request.mask,
          batchId,
          prompt,
        },
        settings: snapshot,
        queuedAt,
        status: 'queued',
      }))
      updatePending((previous) => [...previous, ...entries])
      for (const entry of entries) enqueueJob(entry)
      return batchId
    },
    [enqueueJob, updatePending]
  )

  const submitVideoRemix = useCallback(
    async (input: {
      videoId: string
      prompt: string
      model: string
      group: string
      sessionId: string
    }) => {
      const submission = await remixVideo({
        videoId: input.videoId,
        prompt: input.prompt,
        group: input.group,
      })
      if (!submission.taskId) {
        throw new Error(t('The provider did not return a task id.'))
      }
      const projectId = await ensureActiveStudioProjectId(input.sessionId)
      const generation: StudioGenerationInput = {
        modality: 'video',
        sessionId: input.sessionId,
        batchId: nanoid(12),
        prompt: input.prompt,
        model: input.model,
        group: input.group,
        references: [],
      }
      await finalizeRun({
        generation,
        taskId: submission.taskId,
        projectId,
        paramsJson: JSON.stringify({ remixedFrom: input.videoId }),
      })
      await queryClient.invalidateQueries({
        queryKey: ['playground', 'task-history'],
      })
      await queryClient.invalidateQueries({ queryKey: ['playground', 'runs'] })
    },
    [finalizeRun, queryClient]
  )

  const retryRuns = useCallback(
    (clientIds: string[]) => {
      const ids = new Set(clientIds)
      const failed = pendingRef.current.filter(
        (entry) => ids.has(entry.clientId) && entry.status === 'error'
      )
      // Output that was generated but not saved is saved again, never
      // regenerated: the provider already billed for it.
      for (const entry of failed) {
        const unsaved = entry.unsaved
        if (!unsaved) continue
        patchPending(entry.clientId, {
          status: 'running',
          startedAt: Date.now(),
        })
        unsaved
          .save()
          .then(() => removePending([entry.clientId]))
          .catch(() => patchPending(entry.clientId, { status: 'error' }))
      }
      const retried = failed
        .filter((entry) => !entry.unsaved)
        // queuedAt is kept: it anchors the batch card's place in the feed.
        .map(
          (entry): PendingStudioRun => ({
            ...entry,
            status: 'queued',
            error: undefined,
            errorCode: undefined,
            startedAt: undefined,
          })
        )
      if (retried.length === 0) return
      const byId = new Map(retried.map((entry) => [entry.clientId, entry]))
      updatePending((previous) =>
        previous.map((entry) => byId.get(entry.clientId) ?? entry)
      )
      for (const entry of retried) enqueueJob(entry)
    },
    [enqueueJob, patchPending, removePending, updatePending]
  )

  // Unsaved output lives only in this tab; warn before it is closed.
  const hasUnsaved = pendingRuns.some((entry) => entry.unsaved)
  useEffect(() => {
    if (!hasUnsaved) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [hasUnsaved])

  /** Drops queued jobs before they start; running jobs finish normally. */
  const cancelQueued = useCallback(
    (clientIds: string[]) => {
      const ids = new Set(clientIds)
      const queued = pendingRef.current.filter(
        (entry) => ids.has(entry.clientId) && entry.status === 'queued'
      )
      for (const entry of queued) cancelledRef.current.add(entry.clientId)
      removePending(queued.map((entry) => entry.clientId))
    },
    [removePending]
  )

  const dismissRuns = useCallback(
    (clientIds: string[]) => {
      const ids = new Set(clientIds)
      removePending(
        pendingRef.current
          .filter(
            (entry) => ids.has(entry.clientId) && entry.status === 'error'
          )
          .map((entry) => entry.clientId)
      )
    },
    [removePending]
  )

  // Place of each queued job in its modality's FIFO queue, starting at 1.
  const queuedRuns = useMemo(() => {
    const seen = { image: 0, video: 0, audio: 0 }
    return pendingRuns.map((entry) =>
      entry.status === 'queued'
        ? { ...entry, queuePosition: ++seen[entry.input.modality] }
        : entry
    )
  }, [pendingRuns])

  return {
    settings,
    setSettings,
    pendingRuns: queuedRuns,
    startBatch,
    submitVideoRemix,
    retryRuns,
    cancelQueued,
    dismissRuns,
  }
}
