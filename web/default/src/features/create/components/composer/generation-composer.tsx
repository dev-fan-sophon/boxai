import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  AlertTriangle,
  ArrowRightLeft,
  Layers,
  Music2,
  Rows3,
  SlidersHorizontal,
  Sparkles,
  X,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { ComposerShell } from '@/features/playground/components/composer/composer'
import { TogglePill } from '@/features/playground/components/composer/param-chip'
import { MAX_STUDIO_BATCH_JOBS } from '@/features/playground/lib/studio/batch-plan'
import type { VideoReferenceMode } from '@/features/playground/lib/studio/video-capabilities'
import type { PricingModel } from '@/features/pricing/types'
import { cn } from '@/lib/utils'
import { usePlaygroundStore } from '@/stores/playground-store'

import {
  useBalanceShortfall,
  useCostEstimate,
} from '../../hooks/use-cost-estimate'
import type { GenerationController } from '../../hooks/use-generation-controller'
import { seedanceReferenceVideoIssue } from '../../lib/reference-media-limits'
import { referenceRoleLabeler } from '../../lib/reference-roles'
import { AudioInputDropzone } from '../references/audio-input-dropzone'
import { ImageMaskButton } from '../references/image-mask-button'
import {
  MediaReferenceSlot,
  type MediaReference,
} from '../references/media-reference-slot'
import { DialogueScriptEditor } from './dialogue-script-editor'
import { GenerationParamChips } from './generation-param-chips'
import { PriceHintBadge } from './price-hint'
import { PromptListEditor } from './prompt-list-editor'
import { PromptPresetPills } from './prompt-preset-pills'

type GenerationComposerProps = {
  controller: GenerationController
  pricingModel?: PricingModel
  modelPicker?: React.ReactNode
  advancedContent?: React.ReactNode
  advancedActiveCount?: number
  dragActive?: boolean
}

function ReferenceStripTile(props: {
  kind: 'image' | 'video' | 'audio'
  reference: MediaReference
  role?: string
  disabled?: boolean
  onRemove: () => void
}) {
  const { t } = useTranslation()
  return (
    <span className='group/ref relative size-12 shrink-0'>
      {props.kind === 'video' ? (
        <video
          src={props.reference.dataUrl}
          muted
          playsInline
          preload='metadata'
          aria-label={props.reference.name}
          className='border-border/80 size-12 rounded-xl border bg-black object-cover'
        />
      ) : null}
      {props.kind === 'audio' ? (
        <span
          role='img'
          aria-label={props.reference.name}
          title={props.reference.name}
          className='border-border/80 bg-muted/60 text-muted-foreground flex size-12 items-center justify-center rounded-xl border'
        >
          <Music2 className='size-4' aria-hidden='true' />
        </span>
      ) : null}
      {props.kind === 'image' ? (
        <img
          src={props.reference.dataUrl}
          alt={props.reference.name}
          className='border-border/80 size-12 rounded-xl border object-cover'
        />
      ) : null}
      {props.role && (
        <span className='bg-background/85 text-foreground text-4xs ring-border/50 pointer-events-none absolute bottom-1 left-1 rounded px-1 py-px font-semibold shadow-xs ring-1 backdrop-blur-sm'>
          {props.role}
        </span>
      )}
      <button
        type='button'
        disabled={props.disabled}
        onClick={props.onRemove}
        aria-label={`${t('Remove reference')}: ${props.reference.name}`}
        className='bg-background/90 text-foreground hover:bg-destructive hover:text-destructive-foreground focus-visible:ring-ring transition-ui duration-control absolute -top-1.5 -right-1.5 flex size-4.5 items-center justify-center rounded-full opacity-95 shadow-sm outline-none focus-visible:opacity-100 focus-visible:ring-2 sm:opacity-0 sm:group-hover/ref:opacity-100'
      >
        <X className='size-2.5' aria-hidden='true' />
      </button>
    </span>
  )
}

function ReferenceAttachmentStrip(props: { controller: GenerationController }) {
  const { t } = useTranslation()
  const controller = props.controller
  const draft = controller.draft
  const roleLabel = referenceRoleLabeler(draft, t)
  const hasImages = controller.references.length > 0 && !draft.usesAudioInput
  const hasVideos = controller.referenceVideos.length > 0
  const hasAudios = controller.referenceAudios.length > 0
  if (!hasImages && !hasVideos && !hasAudios) return null

  const canSwapFrames =
    controller.modality === 'video' &&
    draft.settings.videoReferenceMode === 'frames' &&
    draft.capabilityQuery.data?.frames?.supportsLastFrame &&
    !draft.settings.videoDisableLastFrame &&
    controller.references.length === 2

  return (
    <div className='border-border/50 flex flex-wrap items-center gap-2 border-b px-3.5 pt-3 pb-2.5'>
      {hasImages &&
        controller.references.map((reference, index) => (
          <ReferenceStripTile
            key={reference.id}
            kind='image'
            reference={reference}
            role={roleLabel?.(index)}
            disabled={controller.uploading}
            onRemove={() =>
              controller.setReferences(
                controller.references.filter(
                  (_, itemIndex) => itemIndex !== index
                )
              )
            }
          />
        ))}
      {canSwapFrames && (
        <Button
          type='button'
          size='xs'
          variant='outline'
          className='text-2xs h-7 gap-1 rounded-full px-2'
          title={t('Swap first and last frame')}
          onClick={() =>
            controller.setReferences([
              controller.references[1],
              controller.references[0],
            ])
          }
        >
          <ArrowRightLeft className='size-3' aria-hidden='true' />
          <span className='hidden sm:inline'>{t('Swap frames')}</span>
        </Button>
      )}
      {hasVideos &&
        controller.referenceVideos.map((reference, index) => (
          <ReferenceStripTile
            key={reference.id}
            kind='video'
            reference={reference}
            role={`V${index + 1}`}
            disabled={controller.uploading}
            onRemove={() =>
              controller.setReferenceVideos(
                controller.referenceVideos.filter(
                  (_, itemIndex) => itemIndex !== index
                )
              )
            }
          />
        ))}
      {hasAudios &&
        controller.referenceAudios.map((reference, index) => (
          <ReferenceStripTile
            key={reference.id}
            kind='audio'
            reference={reference}
            role={`A${index + 1}`}
            disabled={controller.uploading}
            onRemove={() =>
              controller.setReferenceAudios(
                controller.referenceAudios.filter(
                  (_, itemIndex) => itemIndex !== index
                )
              )
            }
          />
        ))}
    </div>
  )
}

/**
 * Unified floating glass Omni-Composer Dock shared across desktop and mobile.
 * Supports prompt expansion (`{a|b}`), multi-prompt cards, multi-speaker dialogue,
 * direct audio file upload tools, visual parameter chips, inline reference
 * strips with frame swapping, and an on-demand Advanced Parameters popover.
 */
export function GenerationComposer(props: GenerationComposerProps) {
  const { t } = useTranslation()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const controller = props.controller
  const draft = controller.draft
  const modality = controller.modality
  const setStudioSettings = usePlaygroundStore(
    (state) => state.setStudioSettings
  )
  const estimate = useCostEstimate({
    modelName: props.pricingModel?.model_name,
    group: draft.group,
    params: draft.estimateParams,
  })
  const shortfall = useBalanceShortfall(estimate.data?.quota)
  const planSummary = draft.planSummary
  const plan = draft.plan
  const canMultiPrompt = modality === 'image' || modality === 'video'
  const blocked = shortfall !== null
  const canSubmit = draft.canSubmit && !blocked

  const advancedButton = props.advancedContent ? (
    <Popover open={advancedOpen} onOpenChange={setAdvancedOpen}>
      <PopoverTrigger
        aria-label={t('Parameters')}
        title={t('Parameters')}
        className={cn(
          'border-border/80 bg-background/70 text-foreground/85 relative inline-flex h-8 shrink-0 touch-manipulation items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium',
          'hover:border-border hover:text-foreground focus-visible:ring-ring transition-colors outline-none focus-visible:ring-2',
          advancedOpen && 'border-primary/50 bg-primary/10 text-foreground'
        )}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <SlidersHorizontal className='size-3.5' aria-hidden='true' />
        <span className='hidden sm:inline'>{t('Settings')}</span>
        {(props.advancedActiveCount ?? 0) > 0 && (
          <span
            aria-hidden='true'
            className='bg-primary size-1.5 rounded-full'
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align='end'
        side='top'
        sideOffset={10}
        className='max-h-[min(70dvh,32rem)] w-[min(23rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain p-3.5'
        onPointerDown={(event) => event.stopPropagation()}
      >
        {props.advancedContent}
      </PopoverContent>
    </Popover>
  ) : null

  const tools = (
    // Scrolls sideways when the model's controls outgrow the dock; the edge
    // fade shows that more controls follow.
    <div className='flex min-w-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto [mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] py-0.5 pe-4 [&::-webkit-scrollbar]:hidden'>
      {props.modelPicker}
      {canMultiPrompt && (
        <TogglePill
          icon={<Rows3 />}
          label={t('Multiple prompts')}
          title={t('Write several prompts and generate them in one run')}
          active={draft.batchMode}
          onToggle={() => controller.setMultiPrompt(!draft.batchMode)}
        />
      )}
      {draft.showMediaSlot && (
        <MediaReferenceSlot
          hideThumbnails
          className='shrink-0 flex-nowrap'
          label={draft.mediaLabel}
          value={controller.references}
          onChange={controller.setReferences}
          onUploadingChange={controller.setUploading}
          attachable
          kind='image'
          maxFiles={draft.maxFiles}
          maxBytes={draft.videoCapabilities?.maxReferenceImageBytes}
          roleForIndex={referenceRoleLabeler(draft, t)}
        />
      )}
      {draft.maxReferenceVideos > 0 && (
        <MediaReferenceSlot
          hideThumbnails
          className='shrink-0 flex-nowrap'
          label={t('Reference videos')}
          value={controller.referenceVideos}
          onChange={controller.setReferenceVideos}
          onUploadingChange={controller.setUploading}
          kind='video'
          maxBytes={draft.videoCapabilities?.maxReferenceVideoBytes}
          validateFile={
            draft.videoCapabilities?.family.startsWith('seedance')
              ? seedanceReferenceVideoIssue
              : undefined
          }
          accept='video/*'
          maxFiles={draft.maxReferenceVideos}
        />
      )}
      {draft.maxReferenceAudios > 0 && (
        <MediaReferenceSlot
          hideThumbnails
          className='shrink-0 flex-nowrap'
          label={t('Reference audio')}
          value={controller.referenceAudios}
          onChange={controller.setReferenceAudios}
          onUploadingChange={controller.setUploading}
          kind='audio'
          maxBytes={draft.videoCapabilities?.maxReferenceAudioBytes}
          accept='audio/*'
          maxFiles={draft.maxReferenceAudios}
        />
      )}
      {draft.usesAudioInput && draft.usesPromptText && (
        <AudioInputDropzone
          compact
          value={controller.references}
          onChange={controller.setReferences}
        />
      )}
      <ImageMaskButton controller={controller} />
      {draft.canSwitchReferenceMode ? (
        <div
          className='bg-foreground/5 text-3xs flex shrink-0 rounded-full p-0.5 font-medium'
          role='radiogroup'
          aria-label={t('Reference mode')}
        >
          {(['frames', 'references'] as VideoReferenceMode[]).map((mode) => (
            <button
              key={mode}
              type='button'
              role='radio'
              aria-checked={draft.settings.videoReferenceMode === mode}
              className={cn(
                'rounded-full px-2 py-0.5 transition-colors',
                draft.settings.videoReferenceMode === mode
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() =>
                setStudioSettings((prev) => ({
                  ...prev,
                  videoReferenceMode: mode,
                }))
              }
            >
              {mode === 'frames' ? t('Frames') : t('References')}
            </button>
          ))}
        </div>
      ) : null}
      {draft.canToggleLastFrame ? (
        <label className='text-muted-foreground text-3xs flex shrink-0 items-center gap-1 px-1'>
          <input
            type='checkbox'
            className='size-3'
            checked={!draft.settings.videoDisableLastFrame}
            onChange={(event) =>
              setStudioSettings((prev) => ({
                ...prev,
                videoDisableLastFrame: !event.target.checked,
              }))
            }
          />
          {t('Last frame')}
        </label>
      ) : null}
      <GenerationParamChips
        modality={modality}
        hasImage={draft.capabilityMode !== 'text'}
        hasReferenceVideo={draft.referenceCounts.videos > 0}
      />
      {advancedButton}
    </div>
  )

  const attachments = <ReferenceAttachmentStrip controller={controller} />
  const issue = draft.videoIssue ?? draft.audioIssue ?? draft.imageIssue
  const fileOnlyAudio = draft.usesAudioInput && !draft.usesPromptText
  const useCardComposer =
    fileOnlyAudio || (draft.batchMode && canMultiPrompt) || draft.isDialogueMode

  const priceAndSubmit = (
    <div className='flex items-center gap-2'>
      <PriceHintBadge
        model={props.pricingModel}
        group={draft.group}
        groupRatio={draft.groupRatio}
        jobCount={draft.jobCount}
        estimateParams={draft.estimateParams}
      />
      <Button
        className='ms-auto gap-1.5 rounded-full font-semibold'
        size='sm'
        disabled={!canSubmit}
        onClick={controller.submit}
      >
        <Sparkles className='size-3.5' aria-hidden='true' />
        {draft.submitLabel}
      </Button>
    </div>
  )

  return (
    <div className='playground-composer-dock pointer-events-auto mx-auto w-full max-w-4xl shrink-0 px-1 pt-1 pb-[max(0.5rem,env(safe-area-inset-bottom,0px))] sm:px-2'>
      {(controller.activeJobs > 0 ||
        planSummary ||
        plan.truncated > 0 ||
        issue ||
        blocked) && (
        <div
          className='text-muted-foreground mb-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-1 text-center text-xs'
          aria-live='polite'
        >
          {blocked && (
            <span className='border-destructive/30 bg-destructive/10 text-destructive text-2xs inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium backdrop-blur-md'>
              <AlertTriangle className='size-3 shrink-0' aria-hidden='true' />
              {t('Your balance does not cover this run.')}
              <Link to='/billing' className='font-semibold underline'>
                {t('Top up')}
              </Link>
            </span>
          )}
          {issue && !blocked && (
            <span className='border-warning/30 bg-warning/10 text-warning text-2xs inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium backdrop-blur-md'>
              {issue}
            </span>
          )}
          {planSummary ? (
            <span className='border-border/60 bg-background/75 text-foreground/85 text-2xs inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-medium backdrop-blur-md'>
              <Layers className='size-3' aria-hidden='true' />
              {planSummary}
            </span>
          ) : null}
          {plan.truncated > 0 ? (
            <span className='text-warning text-2xs'>
              {t('{{count}} more skipped (max {{max}} per run)', {
                count: plan.truncated,
                max: MAX_STUDIO_BATCH_JOBS,
              })}
            </span>
          ) : null}
          {controller.activeJobs > 0 ? (
            <span className='border-border/60 bg-background/75 text-muted-foreground text-2xs inline-flex items-center rounded-full border px-2.5 py-0.5 backdrop-blur-md'>
              {t('{{count}} in progress — you can keep queuing', {
                count: controller.activeJobs,
              })}
            </span>
          ) : null}
        </div>
      )}

      {useCardComposer ? (
        <div className='playground-composer-surface border-border/75 bg-card/90 supports-backdrop-filter:bg-card/80 shadow-lifted ring-foreground/5 space-y-2.5 rounded-2xl border p-3 ring-1 backdrop-blur-2xl ring-inset'>
          {draft.isDialogueMode && (
            <DialogueScriptEditor
              compact
              turns={controller.dialogueTurns}
              onChange={controller.setDialogueTurns}
              charLimit={draft.charLimit}
              onSubmit={controller.submit}
            />
          )}
          {fileOnlyAudio && (
            <AudioInputDropzone
              value={controller.references}
              onChange={controller.setReferences}
            />
          )}
          {!draft.isDialogueMode && !fileOnlyAudio && (
            <PromptListEditor
              compact
              rows={controller.promptRows}
              onChange={controller.setPromptRows}
              outputsPerPrompt={draft.outputsPerPrompt}
              unit={modality === 'video' ? 'video' : 'image'}
              onSubmit={controller.submit}
            />
          )}
          {tools}
          {priceAndSubmit}
        </div>
      ) : (
        <div className='grid min-w-0 gap-2'>
          <ComposerShell
            text={controller.text}
            onTextChange={controller.setText}
            onSubmit={controller.submit}
            placeholder={draft.placeholder}
            canSubmit={canSubmit}
            submitLabel={draft.submitLabel}
            newlineOnEnter={draft.batchMode}
            attachments={attachments}
            tools={tools}
            dragActive={props.dragActive}
            trailing={
              <PriceHintBadge
                model={props.pricingModel}
                group={draft.group}
                groupRatio={draft.groupRatio}
                jobCount={draft.jobCount}
                estimateParams={draft.estimateParams}
              />
            }
            className='px-0'
          />
          <PromptPresetPills
            singleLine
            modality={modality}
            value={controller.text}
            onChange={controller.setText}
            className='px-0.5'
          />
        </div>
      )}
    </div>
  )
}
