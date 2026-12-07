import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Edit,
  FileCode2,
  GitBranch,
  MoreHorizontal,
  RefreshCw,
  Trash2,
  type IconComponent,
} from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'

import { MESSAGE_ACTION_LABELS } from '../../constants'
import { useMessageActionGuard } from '../../hooks/use-message-action-guard'
import {
  getActiveVersionIndex,
  getMessageActionState,
  getMessageActionsVisibilityClass,
} from '../../lib'
import type { Message } from '../../types'
import { MessageActionButton } from './message-action-button'

interface MessageActionsProps {
  message: Message
  onCopy?: (message: Message) => void
  onRegenerate?: (message: Message) => void
  onToggleSource?: (message: Message) => void
  onEdit?: (message: Message) => void
  onBranch?: (message: Message) => void
  onDelete?: (message: Message) => void
  onSelectVersion?: (message: Message, index: number) => void
  isSourceVisible?: boolean
  isGenerating?: boolean
  alwaysVisible?: boolean
  className?: string
}

function MessageVersionSwitcher({
  message,
  disabled,
  onSelectVersion,
}: {
  message: Message
  disabled: boolean
  onSelectVersion: (message: Message, index: number) => void
}) {
  const { t } = useTranslation()
  const activeIndex = getActiveVersionIndex(message)
  const total = message.versions.length

  return (
    <div className='text-muted-foreground flex items-center text-xs tabular-nums'>
      <button
        type='button'
        aria-label={t('Previous version')}
        disabled={disabled || activeIndex === 0}
        onClick={() => onSelectVersion(message, activeIndex - 1)}
        className='hover:text-foreground flex size-6 items-center justify-center rounded disabled:opacity-40'
      >
        <ChevronLeft className='size-3.5' aria-hidden='true' />
      </button>
      <span>
        {activeIndex + 1}/{total}
      </span>
      <button
        type='button'
        aria-label={t('Next version')}
        disabled={disabled || activeIndex === total - 1}
        onClick={() => onSelectVersion(message, activeIndex + 1)}
        className='hover:text-foreground flex size-6 items-center justify-center rounded disabled:opacity-40'
      >
        <ChevronRight className='size-3.5' aria-hidden='true' />
      </button>
    </div>
  )
}

type MessageActionItem = {
  className?: string
  disabled?: boolean
  icon: IconComponent
  label: string
  onClick: () => void
  variant?: 'default' | 'destructive'
}

export function MessageActions({
  message,
  onCopy,
  onRegenerate,
  onToggleSource,
  onEdit,
  onBranch,
  onDelete,
  onSelectVersion,
  isSourceVisible = false,
  isGenerating = false,
  alwaysVisible = false,
  className = '',
}: MessageActionsProps) {
  const { t } = useTranslation()
  const { copiedText, copyToClipboard } = useCopyToClipboard()
  const { guardAction } = useMessageActionGuard(isGenerating)

  const { content, hasContent, hasPayload, isAssistant, isLoading, isUser } =
    getMessageActionState(message)
  const isCopied = copiedText === content

  const handleCopy = () => {
    if (!content) {
      toast.warning(t(MESSAGE_ACTION_LABELS.NO_CONTENT))
      return
    }
    copyToClipboard(content)
    onCopy?.(message)
  }

  const handleRegenerate = guardAction(() => onRegenerate?.(message))
  const handleToggleSource = () => onToggleSource?.(message)
  const handleEdit = guardAction(() => onEdit?.(message))
  const handleBranch = guardAction(() => onBranch?.(message))
  const handleDelete = guardAction(() => onDelete?.(message))

  const visibilityClass = getMessageActionsVisibilityClass(alwaysVisible)
  const actions: MessageActionItem[] = []

  if (hasContent) {
    actions.push({
      className: isCopied ? 'text-green-600' : '',
      icon: isCopied ? Check : Copy,
      label: isCopied
        ? MESSAGE_ACTION_LABELS.COPIED
        : MESSAGE_ACTION_LABELS.COPY,
      onClick: handleCopy,
    })
  }

  if (isAssistant && hasContent && !isLoading && onToggleSource) {
    actions.push({
      icon: FileCode2,
      label: isSourceVisible
        ? MESSAGE_ACTION_LABELS.SHOW_PREVIEW
        : MESSAGE_ACTION_LABELS.SHOW_SOURCE,
      onClick: handleToggleSource,
    })
  }

  if ((isAssistant || isUser) && hasPayload && !isLoading && onRegenerate) {
    actions.push({
      disabled: isGenerating,
      icon: RefreshCw,
      label: MESSAGE_ACTION_LABELS.REGENERATE,
      onClick: handleRegenerate,
    })
  }

  if (hasPayload && onEdit) {
    actions.push({
      disabled: isGenerating,
      icon: Edit,
      label: MESSAGE_ACTION_LABELS.EDIT,
      onClick: handleEdit,
    })
  }

  if ((isAssistant || isUser) && !isLoading && onBranch) {
    actions.push({
      disabled: isGenerating,
      icon: GitBranch,
      label: 'Branch from here',
      onClick: handleBranch,
    })
  }

  if (onDelete) {
    actions.push({
      disabled: isGenerating,
      icon: Trash2,
      label: MESSAGE_ACTION_LABELS.DELETE,
      onClick: handleDelete,
      variant: 'destructive',
    })
  }

  const versionSwitcher =
    (isAssistant || isUser) &&
    !isLoading &&
    message.versions.length > 1 &&
    onSelectVersion ? (
      <MessageVersionSwitcher
        message={message}
        disabled={isGenerating}
        onSelectVersion={onSelectVersion}
      />
    ) : null

  if (actions.length === 0 && !versionSwitcher) return null

  return (
    <>
      <TooltipProvider delay={300}>
        <div
          className={`hidden items-center gap-0.5 transition-opacity md:flex ${visibilityClass} ${className}`}
        >
          {versionSwitcher}
          {actions.map((action) => (
            <MessageActionButton
              className={action.className}
              disabled={action.disabled}
              icon={action.icon}
              key={action.label}
              label={t(action.label)}
              onClick={action.onClick}
              variant={action.variant}
            />
          ))}
        </div>
      </TooltipProvider>

      <div className={`flex items-center gap-1 md:hidden ${className}`}>
        {versionSwitcher}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={t('Open menu')}
                className='data-popup-open:bg-muted text-muted-foreground hover:text-foreground size-11'
                size='icon'
                variant='ghost'
              />
            }
          >
            <MoreHorizontal className='size-4' />
            <span className='sr-only'>{t('Open menu')}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-44'>
            {actions.map((action) => {
              const Icon = action.icon

              return (
                <DropdownMenuItem
                  className='min-h-11'
                  disabled={action.disabled}
                  key={action.label}
                  onClick={action.onClick}
                  variant={action.variant}
                >
                  {t(action.label)}
                  <DropdownMenuShortcut>
                    <Icon className='size-4' />
                  </DropdownMenuShortcut>
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}
