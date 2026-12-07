import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Check,
  Columns3,
  MessageSquare,
  MessageSquarePlusIcon,
  Pin,
  Sparkles,
} from '@/components/icons'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command'

import type { PlaygroundSession } from '../../lib/session/session-types'
import {
  formatSessionTime,
  listSessionsForModality,
} from '../../lib/session/session-utils'
import type { ModelOption } from '../../types'

type ChatCommandMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  disabled?: boolean
  models: ModelOption[]
  pinnedModels: string[]
  selectedModel: string
  onSelectModel: (model: string) => void
  sessions: PlaygroundSession[]
  activeSessionId?: string | null
  onSelectSession: (sessionId: string) => void
  onNewChat: () => void
  onOpenDuo: () => void
}

const MAX_COMMAND_CHATS = 12

export function ChatCommandMenu(props: ChatCommandMenuProps) {
  const { t } = useTranslation()
  const { open, onOpenChange, disabled } = props

  useEffect(() => {
    if (disabled) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [disabled, open, onOpenChange])

  const orderedModels = useMemo(() => {
    const pinnedSet = new Set(props.pinnedModels)
    const pinned: ModelOption[] = []
    const rest: ModelOption[] = []
    for (const model of props.models) {
      if (pinnedSet.has(model.value)) {
        pinned.push(model)
      } else {
        rest.push(model)
      }
    }
    return { pinned, rest, pinnedSet }
  }, [props.models, props.pinnedModels])

  const recentChats = useMemo(
    () =>
      listSessionsForModality(props.sessions, 'chat').slice(
        0,
        MAX_COMMAND_CHATS
      ),
    [props.sessions]
  )

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Chat command menu')}
      description={t(
        'Switch models, jump to recent chats, or start an action.'
      )}
    >
      <CommandInput placeholder={t('Search models, chats, or actions…')} />
      <CommandList>
        <CommandEmpty>{t('No matching models or chats found.')}</CommandEmpty>

        <CommandGroup heading={t('Quick actions')}>
          <CommandItem
            value='action-new-chat'
            onSelect={() => {
              onOpenChange(false)
              props.onNewChat()
            }}
          >
            <MessageSquarePlusIcon aria-hidden='true' />
            <span>{t('New chat')}</span>
          </CommandItem>
          <CommandItem
            value='action-duo-compare'
            onSelect={() => {
              onOpenChange(false)
              props.onOpenDuo()
            }}
          >
            <Columns3 aria-hidden='true' />
            <span>{t('Compare in Duo mode')}</span>
          </CommandItem>
        </CommandGroup>

        {recentChats.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('Recent chats')}>
              {recentChats.map((session) => (
                <CommandItem
                  key={session.id}
                  value={`chat-${session.id}-${session.title}-${session.model}`}
                  onSelect={() => {
                    onOpenChange(false)
                    props.onSelectSession(session.id)
                  }}
                >
                  {session.pinned ? (
                    <Pin className='text-primary' aria-hidden='true' />
                  ) : (
                    <MessageSquare aria-hidden='true' />
                  )}
                  <span className='min-w-0 flex-1 truncate'>
                    {session.title}
                  </span>
                  {session.id === props.activeSessionId && (
                    <Check className='text-primary' aria-hidden='true' />
                  )}
                  <CommandShortcut className='max-w-32 truncate'>
                    {formatSessionTime(session.updatedAt)}
                  </CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        {props.models.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('Models')}>
              {[...orderedModels.pinned, ...orderedModels.rest].map((model) => {
                const isPinned = orderedModels.pinnedSet.has(model.value)
                const isSelected = model.value === props.selectedModel
                return (
                  <CommandItem
                    key={model.value}
                    value={`model-${model.value}-${model.label}`}
                    onSelect={() => {
                      onOpenChange(false)
                      props.onSelectModel(model.value)
                    }}
                  >
                    {isPinned ? (
                      <Pin className='text-primary' aria-hidden='true' />
                    ) : (
                      <Sparkles aria-hidden='true' />
                    )}
                    <span className='min-w-0 flex-1 truncate font-mono text-xs'>
                      {model.label || model.value}
                    </span>
                    {isSelected && (
                      <Check className='text-primary' aria-hidden='true' />
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </>
        )}
      </CommandList>
    </CommandDialog>
  )
}
