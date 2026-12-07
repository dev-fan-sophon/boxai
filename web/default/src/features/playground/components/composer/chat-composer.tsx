import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  PromptInputButton,
  type PromptInputMessage,
} from '@/components/ai-elements/prompt-input'
import {
  Bot,
  Brain,
  Check,
  FileText,
  Globe,
  Image,
  Paperclip,
  Video,
  type IconComponent,
} from '@/components/icons'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import { usePlaygroundStore } from '@/stores/playground-store'

import { getInputControlState, getSubmittableInputText } from '../../lib'
import { DOCUMENT_ACCEPT } from '../../lib/attachments/document-extract'
import type { ChatAttachment, PlaygroundReasoningLevel } from '../../types'
import { ModelBrandIcon } from '../catalog/model-brand-icon'
import { ChatAttachmentStrip } from './attachments/chat-attachments'
import { useChatAttachments } from './attachments/use-chat-attachments'
import { ComposerShell } from './composer'
import { useComposerText } from './use-composer'

type ToolMode = 'auto' | 'image' | 'video' | 'search' | 'document'

const REASONING_LABELS: Record<PlaygroundReasoningLevel, string> = {
  'provider-default': 'Default',
  none: 'None',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra high',
  max: 'Max',
}

const TOOL_MODES: Array<{
  value: ToolMode
  labelKey: string
  Icon: IconComponent
}> = [
  { value: 'auto', labelKey: 'Auto', Icon: Bot },
  { value: 'image', labelKey: 'Image', Icon: Image },
  { value: 'video', labelKey: 'Video', Icon: Video },
  { value: 'search', labelKey: 'Search', Icon: Globe },
  { value: 'document', labelKey: 'Document', Icon: FileText },
]

type ChatComposerProps = {
  onSubmit: (
    text: string,
    attachments?: ChatAttachment[]
  ) => boolean | Promise<boolean>
  onStop?: () => void
  disabled?: boolean
  isGenerating?: boolean
  isModelLoading?: boolean
  onOpenModelCatalog?: () => void
  allowAttachments?: boolean
  reasoningLevels?: PlaygroundReasoningLevel[]
  reasoningValue?: PlaygroundReasoningLevel
  onReasoningChange?: (level: PlaygroundReasoningLevel) => void
}

/**
 * Chat composer: shared composer skeleton plus image/PDF/document attachments
 * (file dialog, paste, drag-drop) and the high-frequency tools menu
 * (image/video/search modes). Model switching lives in the catalog; clearing
 * the session lives in the workspace header.
 */
export function ChatComposer(props: ChatComposerProps) {
  const { t } = useTranslation()
  const { text, setText } = useComposerText()
  const attachments = useChatAttachments()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragActive, setDragActive] = useState(false)
  const activeModel = usePlaygroundStore((state) => state.config.model)
  const models = usePlaygroundStore((state) => state.models)
  const groups = usePlaygroundStore((state) => state.groups)
  const toolMode = usePlaygroundStore((state) => state.chatTools.mode)
  const setChatTools = usePlaygroundStore((state) => state.setChatTools)
  const allowAttachments = props.allowAttachments !== false

  const { canSubmit, shouldShowStop } = getInputControlState({
    disabled: props.disabled,
    groups,
    hasAttachments: allowAttachments && attachments.attachments.length > 0,
    hasStopHandler: Boolean(props.onStop),
    isAddingAttachments: attachments.isAdding || attachments.isParsing,
    isGenerating: props.isGenerating,
    isModelLoading: props.isModelLoading,
    models,
    text,
  })

  const handleSubmit = async (message: PromptInputMessage) => {
    if (attachments.isAdding || attachments.isParsing) return
    const submittableText = getSubmittableInputText(message, props.disabled)
    const submittedAttachments = allowAttachments
      ? attachments.attachments
      : undefined
    if (!submittableText && !submittedAttachments?.length) return
    const transferredAssetIds = attachments.commit()
    let accepted = false
    try {
      accepted = await props.onSubmit(
        submittableText ?? '',
        submittedAttachments
      )
      if (accepted) {
        setText('')
        attachments.clear()
      }
    } finally {
      if (!accepted) attachments.reclaim(transferredAssetIds)
    }
  }

  const currentTool =
    TOOL_MODES.find((mode) => mode.value === toolMode) ?? TOOL_MODES[0]

  return (
    <ComposerShell
      text={text}
      onTextChange={setText}
      onSubmit={handleSubmit}
      placeholder={t('Ask anything')}
      disabled={props.disabled}
      canSubmit={canSubmit}
      showStop={shouldShowStop}
      onStop={props.onStop}
      onPaste={allowAttachments ? attachments.handlePaste : undefined}
      onDrop={
        allowAttachments
          ? (event) => {
              setDragActive(false)
              attachments.handleDrop(event)
            }
          : undefined
      }
      onDragOver={
        allowAttachments
          ? (event) => {
              attachments.handleDragOver(event)
              setDragActive(true)
            }
          : undefined
      }
      onDragLeave={
        allowAttachments
          ? (event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setDragActive(false)
              }
            }
          : undefined
      }
      dragActive={allowAttachments && dragActive}
      attachments={
        allowAttachments ? (
          <ChatAttachmentStrip
            attachments={attachments.attachments}
            onRemove={attachments.removeAt}
          />
        ) : undefined
      }
      tools={
        <>
          {activeModel && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type='button'
                    aria-label={t('Switch model')}
                    onClick={props.onOpenModelCatalog}
                    disabled={!props.onOpenModelCatalog}
                    className={cn(
                      'bg-muted/70 text-foreground/85 flex h-8 max-w-[9.5rem] min-w-0 shrink items-center gap-1.5 rounded-full pr-2.5 pl-2 text-2xs font-medium outline-none sm:max-w-[13rem]',
                      'hover:bg-accent hover:text-foreground focus-visible:ring-ring transition-colors focus-visible:ring-2',
                      !props.onOpenModelCatalog && 'pointer-events-none'
                    )}
                  />
                }
              >
                <ModelBrandIcon modelName={activeModel} size={14} />
                <span className='truncate font-mono'>{activeModel}</span>
              </TooltipTrigger>
              <TooltipContent>
                <p>{t('Switch model')}</p>
              </TooltipContent>
            </Tooltip>
          )}
          {allowAttachments && (
            <>
              <input
                ref={fileInputRef}
                type='file'
                accept={`image/*,${DOCUMENT_ACCEPT}`}
                multiple
                disabled={props.disabled || attachments.isAdding}
                className='hidden'
                onChange={(event) => {
                  void attachments.addFiles(event.target.files)
                  event.target.value = ''
                }}
              />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <PromptInputButton
                      aria-label={t('Attach images or documents')}
                      className='text-muted-foreground hover:text-foreground hover:bg-accent size-8 shrink-0 rounded-full font-medium'
                      disabled={
                        props.disabled ||
                        attachments.isAdding ||
                        attachments.isFull
                      }
                      onClick={() => fileInputRef.current?.click()}
                      variant='ghost'
                    >
                      <Paperclip size={16} />
                    </PromptInputButton>
                  }
                />
                <TooltipContent>
                  <p>{t('Attach images or documents')}</p>
                </TooltipContent>
              </Tooltip>
            </>
          )}

          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger
                render={
                  <DropdownMenuTrigger
                    render={
                      <PromptInputButton
                        aria-label={t('Tool mode')}
                        aria-pressed={toolMode !== 'auto'}
                        className={cn(
                          'h-8 shrink-0 rounded-full font-medium transition-colors',
                          toolMode === 'auto'
                            ? 'text-muted-foreground hover:text-foreground hover:bg-accent w-8'
                            : 'bg-primary/10 text-primary hover:bg-primary/15 px-2.5'
                        )}
                        variant='ghost'
                      >
                        <currentTool.Icon size={16} />
                        {toolMode !== 'auto' && (
                          <span className='text-xs'>
                            {t(currentTool.labelKey)}
                          </span>
                        )}
                      </PromptInputButton>
                    }
                  />
                }
              />
              <TooltipContent>
                <p>
                  {t('Tool mode')} · {t(currentTool.labelKey)}
                </p>
              </TooltipContent>
            </Tooltip>
            <DropdownMenuContent align='start' sideOffset={8}>
              {TOOL_MODES.map((mode) => (
                <DropdownMenuItem
                  key={mode.value}
                  onClick={() =>
                    setChatTools({
                      mode: mode.value,
                      webSearch: mode.value === 'search',
                    })
                  }
                >
                  <mode.Icon className='size-4' />
                  {t(mode.labelKey)}
                  {toolMode === mode.value ? (
                    <Check
                      className='text-primary ml-auto size-4'
                      aria-hidden='true'
                    />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {props.reasoningLevels &&
            props.reasoningLevels.length > 0 &&
            props.onReasoningChange && (
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <DropdownMenuTrigger
                        render={
                          <PromptInputButton
                            aria-label={t('Thinking depth')}
                            aria-pressed={
                              Boolean(props.reasoningValue) &&
                              props.reasoningValue !== 'provider-default'
                            }
                            className={cn(
                              'h-8 shrink-0 rounded-full font-medium transition-colors',
                              props.reasoningValue &&
                                props.reasoningValue !== 'provider-default'
                                ? 'bg-primary/10 text-primary hover:bg-primary/15 px-2.5'
                                : 'text-muted-foreground hover:text-foreground hover:bg-accent w-8'
                            )}
                            variant='ghost'
                          >
                            <Brain size={16} />
                            {props.reasoningValue &&
                              props.reasoningValue !== 'provider-default' && (
                                <span className='text-xs'>
                                  {t(REASONING_LABELS[props.reasoningValue])}
                                </span>
                              )}
                          </PromptInputButton>
                        }
                      />
                    }
                  />
                  <TooltipContent>
                    <p>
                      {t('Thinking depth')} ·{' '}
                      {t(
                        REASONING_LABELS[
                          props.reasoningValue ?? 'provider-default'
                        ]
                      )}
                    </p>
                  </TooltipContent>
                </Tooltip>
                <DropdownMenuContent align='start' sideOffset={8}>
                  {props.reasoningLevels.map((level) => (
                    <DropdownMenuItem
                      key={level}
                      onClick={() => props.onReasoningChange?.(level)}
                    >
                      {t(REASONING_LABELS[level])}
                      {(props.reasoningValue ?? 'provider-default') ===
                      level ? (
                        <Check
                          className='text-primary ml-auto size-4'
                          aria-hidden='true'
                        />
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
        </>
      }
    />
  )
}
