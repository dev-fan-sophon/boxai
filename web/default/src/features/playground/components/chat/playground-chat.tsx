import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message } from '@/components/ai-elements/message'
import { Button } from '@/components/ui/button'
import type { PricingModel } from '@/features/pricing/types'

import {
  getChatMessageRenderState,
  getEditingMessageContent,
  getMessageAlignment,
  getPreviousUserMessage,
  isErrorMessage,
} from '../../lib'
import type {
  ChatAttachment,
  Message as MessageType,
  PlaygroundMessageLayoutMode,
} from '../../types'
import { MessageActions } from '../message/message-actions'
import { MessageErrorActions } from '../message/message-error-actions'
import { PlaygroundMessageContent } from '../message/playground-message-content'
import { PlaygroundMessageEditor } from '../message/playground-message-editor'
import { PlaygroundEmptyState } from './playground-empty-state'

const INITIAL_VISIBLE_MESSAGES = 40
const LOAD_EARLIER_MESSAGES_STEP = 40

interface PlaygroundChatProps {
  messages: MessageType[]
  model?: string
  pricingModel?: PricingModel
  onCopyMessage?: (message: MessageType) => void
  onRegenerateMessage?: (message: MessageType) => void
  onEditMessage?: (message: MessageType) => void
  onBranchMessage?: (messageIndex: number) => void
  onDeleteMessage?: (message: MessageType) => void
  onSelectMessageVersion?: (message: MessageType, index: number) => void
  onSelectPrompt?: (prompt: string) => void
  isGenerating?: boolean
  isLoadingMessages?: boolean
  editingKey?: string | null
  onSaveEdit?: (
    newContent: string,
    attachments?: ChatAttachment[]
  ) => Promise<boolean>
  onCancelEdit?: (open: boolean) => void
  onSaveEditAndSubmit?: (
    newContent: string,
    attachments?: ChatAttachment[]
  ) => Promise<boolean>
  messageLayoutMode?: PlaygroundMessageLayoutMode
}

export function PlaygroundChat({
  messages,
  model,
  pricingModel,
  onCopyMessage,
  onRegenerateMessage,
  onEditMessage,
  onBranchMessage,
  onDeleteMessage,
  onSelectMessageVersion,
  onSelectPrompt,
  isGenerating = false,
  isLoadingMessages = false,
  editingKey,
  onSaveEdit,
  onCancelEdit,
  onSaveEditAndSubmit,
  messageLayoutMode = 'alternating',
}: PlaygroundChatProps) {
  const { t } = useTranslation()
  const [editText, setEditText] = useState('')
  const [originalText, setOriginalText] = useState('')
  const [sourceMessageKeys, setSourceMessageKeys] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [extraVisibleCount, setExtraVisibleCount] = useState(0)
  const conversationHeadKey = messages[0]?.key ?? ''
  const [trackedHeadKey, setTrackedHeadKey] = useState(conversationHeadKey)
  if (conversationHeadKey !== trackedHeadKey) {
    setTrackedHeadKey(conversationHeadKey)
    setExtraVisibleCount(0)
  }

  let visibleMessageOffset = Math.max(
    0,
    messages.length - (INITIAL_VISIBLE_MESSAGES + extraVisibleCount)
  )
  if (editingKey) {
    const editingIndex = messages.findIndex(
      (message) => message.key === editingKey
    )
    if (editingIndex >= 0 && editingIndex < visibleMessageOffset) {
      visibleMessageOffset = editingIndex
    }
  }
  const visibleMessages = messages.slice(visibleMessageOffset)

  function handleToggleMessageSource(message: MessageType): void {
    setSourceMessageKeys((currentKeys) => {
      const nextKeys = new Set(currentKeys)

      if (nextKeys.has(message.key)) {
        nextKeys.delete(message.key)
      } else {
        nextKeys.add(message.key)
      }

      return nextKeys
    })
  }

  useEffect(() => {
    if (!editingKey) return
    const content = getEditingMessageContent(messages, editingKey)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEditText(content)

    setOriginalText(content)
  }, [editingKey, messages])

  let chatContent = visibleMessages.map((message, visibleMessageIndex) => {
    const messageIndex = visibleMessageOffset + visibleMessageIndex
    const { alwaysShowActions, content, isEditing } = getChatMessageRenderState(
      messages,
      message,
      messageIndex,
      editingKey
    )
    const isError = isErrorMessage(message)
    const previousUserMessage = isError
      ? getPreviousUserMessage(messages, messageIndex)
      : null
    const alignment = getMessageAlignment(message, messageLayoutMode)
    const isSourceVisible = sourceMessageKeys.has(message.key)

    return (
      <Message
        className='group flex-row-reverse py-2.5'
        from={message.from}
        key={message.key}
      >
        <div className='w-full min-w-0 flex-1 basis-full'>
          {isEditing ? (
            <PlaygroundMessageEditor
              editText={editText}
              message={message}
              onCancelEdit={onCancelEdit}
              onEditTextChange={setEditText}
              onSaveEdit={onSaveEdit}
              onSaveEditAndSubmit={onSaveEditAndSubmit}
              originalText={originalText}
            />
          ) : (
            <PlaygroundMessageContent
              alignment={alignment}
              actions={
                <MessageActions
                  message={message}
                  onCopy={onCopyMessage}
                  onRegenerate={onRegenerateMessage}
                  onToggleSource={handleToggleMessageSource}
                  onEdit={onEditMessage}
                  onBranch={
                    onBranchMessage && !isError
                      ? () => onBranchMessage(messageIndex)
                      : undefined
                  }
                  onDelete={onDeleteMessage}
                  onSelectVersion={onSelectMessageVersion}
                  isSourceVisible={isSourceVisible}
                  isGenerating={isGenerating}
                  alwaysVisible={alwaysShowActions}
                  className='mt-1.5'
                />
              }
              isSourceVisible={isSourceVisible}
              message={message}
              errorActions={
                isError ? (
                  <MessageErrorActions
                    disabled={isGenerating}
                    onRetry={
                      onRegenerateMessage
                        ? () => onRegenerateMessage(message)
                        : undefined
                    }
                    onEditPrompt={
                      onEditMessage && previousUserMessage
                        ? () => onEditMessage(previousUserMessage)
                        : undefined
                    }
                    onDelete={
                      onDeleteMessage
                        ? () => onDeleteMessage(message)
                        : undefined
                    }
                  />
                ) : undefined
              }
              versionContent={content}
            />
          )}
        </div>
      </Message>
    )
  })

  if (visibleMessages.length === 0 && onSelectPrompt) {
    chatContent = [
      <PlaygroundEmptyState
        key='empty'
        model={model}
        pricingModel={pricingModel}
        onSelectPrompt={onSelectPrompt}
      />,
    ]
  }

  if (isGenerating && visibleMessages.at(-1)?.from === 'user') {
    chatContent.push(
      <Message
        className='group flex-row-reverse py-2.5'
        from='assistant'
        key='assistant-pending'
      >
        <div className='text-muted-foreground flex w-full items-center gap-2 py-2 text-sm'>
          <Loader />
          <span>{t('Responding...')}</span>
        </div>
      </Message>
    )
  }

  if (isLoadingMessages) {
    chatContent = [
      <div
        className='text-muted-foreground flex min-h-[min(520px,calc(100svh-18rem))] items-center justify-center gap-2 text-sm'
        key='loading'
      >
        <Loader />
        <span>{t('Loading conversation...')}</span>
      </div>,
    ]
  }

  return (
    <Conversation>
      {/* Remove outer padding; apply padding to inner centered container to align with input */}
      <ConversationContent className='p-0'>
        <div className='mx-auto w-full max-w-3xl px-3 py-4 sm:px-4 sm:py-6'>
          {!isLoadingMessages && visibleMessageOffset > 0 && (
            <div className='mb-4 flex flex-wrap items-center justify-center gap-2 rounded-lg border border-dashed px-3 py-2 text-xs'>
              <span className='text-muted-foreground'>
                {t('{{count}} earlier messages hidden', {
                  count: visibleMessageOffset,
                })}
              </span>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() =>
                  setExtraVisibleCount(
                    (count) => count + LOAD_EARLIER_MESSAGES_STEP
                  )
                }
              >
                {t('Load earlier messages')}
              </Button>
              {visibleMessageOffset > LOAD_EARLIER_MESSAGES_STEP && (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  onClick={() => setExtraVisibleCount(messages.length)}
                >
                  {t('Show all')}
                </Button>
              )}
            </div>
          )}
          {chatContent}
        </div>
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>
  )
}
