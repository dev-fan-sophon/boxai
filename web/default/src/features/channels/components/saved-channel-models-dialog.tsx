import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchUpstreamModels, testChannel, updateChannel } from '../api'
import { MODEL_FETCHABLE_TYPES } from '../constants'
import {
  channelsQueryKeys,
  extractMappingSourceModels,
  parseModelsString,
} from '../lib'
import type { Channel } from '../types'
import {
  ChannelModelsDialog,
  type ChannelModelsSource,
} from './dialogs/channel-models-dialog'

const CHANNEL_TYPE_OLLAMA = 4

/** The models workbench for a saved channel: discover, select, test, save. */
export function SavedChannelModelsDialog(props: {
  channel: Channel
  open: boolean
  autoDiscover: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentRow = props.channel

  const source = useMemo<ChannelModelsSource | null>(() => {
    if (!currentRow) return null
    const channelId = currentRow.id
    const refreshList = () =>
      void queryClient.invalidateQueries({
        queryKey: channelsQueryKeys.lists(),
      })
    return {
      key: String(channelId),
      name: currentRow.name,
      models: parseModelsString(currentRow.models || ''),
      defaultTestModel: currentRow.test_model?.trim() || undefined,
      mappingSources: extractMappingSourceModels(
        currentRow.model_mapping || ''
      ),
      canDiscover: MODEL_FETCHABLE_TYPES.has(currentRow.type),
      discover: async () => {
        const response = await fetchUpstreamModels(channelId)
        if (!response.success) {
          throw new Error(response.message || t('Failed to fetch models'))
        }
        return Array.isArray(response.data) ? response.data : []
      },
      test: (model, options) =>
        testChannel(channelId, {
          model,
          ...(options.endpoint_type
            ? { endpoint_type: options.endpoint_type }
            : {}),
          ...(options.stream ? { stream: true } : {}),
        }),
      save: async (models, routePosition) => {
        const response = await updateChannel(channelId, {
          models: models.join(','),
          route_position: routePosition,
        })
        if (!response.success) {
          toast.error(response.message || t('Failed to update models'))
          return false
        }
        const routes = response.routes
        toast.success(t('Models updated successfully'), {
          description: routes?.changed.length
            ? t('Updated {{count}} model route(s)', {
                count: routes.changed.length,
              })
            : undefined,
        })
        const failed = Object.entries(routes?.failed ?? {})
        if (failed.length) {
          toast.warning(t('Some model routes were not updated'), {
            description: failed
              .map(([model, reason]) => `${model}: ${reason}`)
              .join('\n'),
          })
        }
        refreshList()
        return true
      },
      saveLabel: t('Save Models'),
      routeChoice: true,
      ollamaChannelId:
        currentRow.type === CHANNEL_TYPE_OLLAMA ? channelId : undefined,
      onTested: refreshList,
    }
  }, [currentRow, queryClient, t])

  return (
    <ChannelModelsDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      source={source}
      autoDiscover={props.autoDiscover}
    />
  )
}
