import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ROUTE_POSITION_OPTIONS } from '@/features/channels/constants'

import { addChannelToModelRoutes, routeGroupQueryKeys } from '../api'
import type { ModelRoute } from '../types'

type Position = 'backup' | 'parallel' | 'primary'

/** Whether the model's route already lists the channel in some tier. */
function routeLists(row: ModelRoute, channelId: number): boolean {
  return (
    row.route?.tiers.some((tier) =>
      tier.members.some((member) => member.channel_id === channelId)
    ) ?? false
  )
}

/**
 * Adds one channel to the routes of many models at once, such as a new
 * provider becoming the backup tier of every model it serves.
 */
export function AddChannelToRoutesDialog(props: {
  rows: ModelRoute[]
  onClose: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const channels = useMemo(() => {
    const byId = new Map<number, string>()
    for (const row of props.rows) {
      for (const channel of row.channels) byId.set(channel.id, channel.name)
    }
    return [...byId.entries()].sort(([a], [b]) => a - b)
  }, [props.rows])
  const [channelId, setChannelId] = useState(channels[0]?.[0] ?? 0)
  const [position, setPosition] = useState<Position>('backup')
  const served = props.rows.filter((row) =>
    row.channels.some((channel) => channel.id === channelId)
  )
  const addable = served.filter((row) => !routeLists(row, channelId))
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(addable.map((row) => row.model))
  )
  const chosen = addable.filter((row) => selected.has(row.model))

  const add = useMutation({
    mutationFn: () =>
      addChannelToModelRoutes({
        channel_id: channelId,
        models: chosen.map((row) => row.model),
        position,
      }),
    onSuccess: (result) => {
      toast.success(
        t('Updated {{count}} model routes', { count: result.changed.length })
      )
      const failed = Object.keys(result.failed)
      if (failed.length > 0) {
        toast.error(
          t('Could not update: {{models}}', { models: failed.join(', ') })
        )
      }
      void queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
      props.onClose()
    },
    onError: (error) => toast.error(error.message),
  })

  const selectChannel = (id: number) => {
    setChannelId(id)
    setSelected(
      new Set(
        props.rows
          .filter(
            (row) =>
              row.channels.some((channel) => channel.id === id) &&
              !routeLists(row, id)
          )
          .map((row) => row.model)
      )
    )
  }
  const toggle = (model: string, checked: boolean) => {
    const next = new Set(selected)
    if (checked) next.add(model)
    else next.delete(model)
    setSelected(next)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && props.onClose()}
      title={t('Add channel to model routes')}
      description={t(
        'Adds the channel to the route of every selected model it serves. Models without a route get one from their channel priorities.'
      )}
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={props.onClose}>
            {t('Cancel')}
          </Button>
          <Button
            disabled={chosen.length === 0 || add.isPending}
            onClick={() => add.mutate()}
          >
            {t('Add to {{count}} routes', { count: chosen.length })}
          </Button>
        </>
      }
    >
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='bulk-route-channel'>{t('Channel')}</Label>
          <NativeSelect
            id='bulk-route-channel'
            className='w-full'
            value={String(channelId)}
            onChange={(e) => selectChannel(Number(e.target.value))}
          >
            {channels.map(([id, name]) => (
              <NativeSelectOption key={id} value={String(id)}>
                #{id} {name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='bulk-route-position'>{t('Position')}</Label>
          <NativeSelect
            id='bulk-route-position'
            className='w-full'
            value={position}
            onChange={(e) => setPosition(e.target.value as Position)}
          >
            {ROUTE_POSITION_OPTIONS.filter((o) => o.value !== 'none').map(
              (option) => (
                <NativeSelectOption key={option.value} value={option.value}>
                  {t(option.label)}
                </NativeSelectOption>
              )
            )}
          </NativeSelect>
        </div>
      </div>
      <div className='space-y-2'>
        <div className='flex items-center justify-between gap-2 text-sm'>
          <span className='font-medium'>
            {t('Models this channel serves ({{count}})', {
              count: served.length,
            })}
          </span>
          {addable.length > 0 && (
            <Button
              variant='ghost'
              size='sm'
              onClick={() =>
                setSelected(
                  chosen.length === addable.length
                    ? new Set()
                    : new Set(addable.map((row) => row.model))
                )
              }
            >
              {chosen.length === addable.length
                ? t('Clear selection')
                : t('Select all')}
            </Button>
          )}
        </div>
        <ul className='grid max-h-80 grid-cols-1 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2'>
          {served.map((row) => {
            const listed = routeLists(row, channelId)
            const id = `bulk-route-${row.model}`
            return (
              <li key={row.model} className='flex items-center gap-2 text-sm'>
                <Checkbox
                  id={id}
                  disabled={listed}
                  checked={listed || selected.has(row.model)}
                  onCheckedChange={(checked) =>
                    toggle(row.model, checked === true)
                  }
                />
                <label
                  htmlFor={id}
                  className='min-w-0 flex-1 truncate font-mono text-xs'
                  title={row.model}
                >
                  {row.model}
                </label>
                {listed && (
                  <span className='text-muted-foreground text-xs'>
                    {t('In route')}
                  </span>
                )}
              </li>
            )
          })}
          {served.length === 0 && (
            <li className='text-muted-foreground text-sm'>
              {t('This channel serves no live model')}
            </li>
          )}
        </ul>
      </div>
    </Dialog>
  )
}
