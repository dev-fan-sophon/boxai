import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Dialog } from '@/components/dialog'
import {
  Activity,
  Eraser,
  Gauge,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Trash2,
} from '@/components/icons'
import { StatusBadge, type StatusVariant } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { getMonitorChannel } from '@/features/monitor/api'
import { formatMs, formatPercent } from '@/features/monitor/lib/monitor'
import { toIntlLocale } from '@/i18n/languages'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'

import {
  clearChannelKeyRest,
  deleteDisabledMultiKeys,
  deleteMultiKey,
  disableAllMultiKeys,
  disableMultiKey,
  enableAllMultiKeys,
  enableMultiKey,
  getChannelKeyHealth,
  getMultiKeyStatus,
  probeChannelKey,
  refreshChannelKeyQuota,
  updateChannel,
} from '../../api'
import {
  channelsQueryKeys,
  formatRelativeTime,
  getMultiKeyConfirmMessage,
  isDestructiveAction,
} from '../../lib'
import { formatRestCountdown, KEY_REST_REASON_KEYS } from '../../lib/key-health'
import type { KeyHealth, KeyStatus, MultiKeyConfirmAction } from '../../types'
import { useChannels } from '../channels-provider'
import { KeyQuotaDetails } from './key-quota-details'

type MultiKeyManageDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** One state per key, combining its saved switch with its runtime health. */
type KeyState = 'available' | 'probing' | 'resting' | 'manual' | 'auto'
type KeyFilter = 'all' | 'available' | 'resting' | 'disabled'

const KEY_STATE_CONFIG: Record<
  KeyState,
  { label: string; variant: StatusVariant }
> = {
  available: { label: 'Available', variant: 'success' },
  probing: { label: 'Probing', variant: 'info' },
  resting: { label: 'Resting', variant: 'warning' },
  manual: { label: 'Manual Disabled', variant: 'neutral' },
  auto: { label: 'Auto Disabled', variant: 'danger' },
}

function keyState(key: KeyStatus, health?: KeyHealth): KeyState {
  if (key.status === 2) return 'manual'
  if (key.status === 3) return 'auto'
  if (health?.status === 'resting') return 'resting'
  if (health?.status === 'probing') return 'probing'
  return 'available'
}

function matchesFilter(state: KeyState, filter: KeyFilter) {
  if (filter === 'all') return true
  if (filter === 'available') {
    return state === 'available' || state === 'probing'
  }
  if (filter === 'resting') return state === 'resting'
  return state === 'manual' || state === 'auto'
}

export function MultiKeyManageDialog({
  open,
  onOpenChange,
}: MultiKeyManageDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { currentRow } = useChannels()
  const channelId = currentRow?.id ?? 0
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )

  const [filter, setFilter] = useState<KeyFilter>('all')
  const [confirmAction, setConfirmAction] =
    useState<MultiKeyConfirmAction | null>(null)
  const [isPerformingAction, setIsPerformingAction] = useState(false)
  const [busyKey, setBusyKey] = useState<number | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [newKeys, setNewKeys] = useState('')
  const [adding, setAdding] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [strategyDraft, setStrategyDraft] = useState<
    'random' | 'polling' | null
  >(null)
  const [savingStrategy, setSavingStrategy] = useState(false)
  const [refreshingQuota, setRefreshingQuota] = useState(false)

  const statusQuery = useQuery({
    queryKey: [...channelsQueryKeys.all, 'multi-key-status', channelId],
    queryFn: async () => {
      const response = await getMultiKeyStatus(channelId, 1, 1000)
      if (!response.success || !response.data) {
        throw new Error(response.message || t('Failed to load key status'))
      }
      return response.data
    },
    enabled: open && channelId > 0,
  })
  const healthQuery = useQuery({
    queryKey: [...channelsQueryKeys.all, 'key-health', channelId],
    queryFn: () => getChannelKeyHealth(channelId),
    enabled: open && channelId > 0,
    refetchInterval: 15_000,
  })
  // 24-hour traffic per key; the dialog still works without it.
  const trafficQuery = useQuery({
    queryKey: ['monitor', 'channel', channelId, '24h'],
    queryFn: () => getMonitorChannel(channelId, '24h'),
    enabled: open && channelId > 0,
    retry: false,
    refetchInterval: 60_000,
  })

  useEffect(() => {
    if (!open) return
    setFilter('all')
    setAddOpen(false)
    setNewKeys('')
    setStrategyDraft(null)
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [open, channelId])

  if (!currentRow) return null

  const keys = statusQuery.data?.keys ?? []
  const healthByIndex = new Map(
    (healthQuery.data?.keys ?? []).map((health) => [health.index, health])
  )
  const trafficByIndex = new Map(
    (trafficQuery.data?.channel.keys ?? []).map((node) => [node.index, node])
  )
  const rows = keys.map((key) => {
    const health = healthByIndex.get(key.index)
    return {
      key,
      health,
      traffic: trafficByIndex.get(key.index),
      state: keyState(key, health),
    }
  })
  const counts = {
    all: rows.length,
    available: rows.filter((row) => matchesFilter(row.state, 'available'))
      .length,
    resting: rows.filter((row) => row.state === 'resting').length,
    manual: rows.filter((row) => row.state === 'manual').length,
    auto: rows.filter((row) => row.state === 'auto').length,
  }
  const visibleRows = rows.filter((row) => matchesFilter(row.state, filter))
  // A single-key channel is read as one key; adding keys switches it to
  // multi-key mode, after which keys can be turned on and off one by one.
  const isMultiKey = statusQuery.data?.is_multi_key ?? true
  const strategy =
    strategyDraft ??
    (statusQuery.data?.multi_key_mode === 'random' ? 'random' : 'polling')
  const channelStats = trafficQuery.data?.channel.stats
  const quotaSupported = statusQuery.data?.quota_supported ?? false

  const refreshAll = async () => {
    await Promise.all([
      statusQuery.refetch(),
      healthQuery.refetch(),
      trafficQuery.refetch(),
    ])
    queryClient.invalidateQueries({ queryKey: channelsQueryKeys.lists() })
  }

  const runKeyAction = async (
    keyIndex: number,
    run: () => Promise<{ success: boolean; message?: string } | void>
  ) => {
    setBusyKey(keyIndex)
    try {
      const response = await run()
      if (response && !response.success) {
        toast.error(response.message || t('Operation failed'))
      }
      await refreshAll()
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setBusyKey(null)
    }
  }

  const toggleKey = (key: KeyStatus, enabled: boolean) =>
    runKeyAction(key.index, () =>
      enabled
        ? enableMultiKey(channelId, key.index)
        : disableMultiKey(channelId, key.index)
    )

  const probeKey = (keyIndex: number) =>
    runKeyAction(keyIndex, async () => {
      const result = await probeChannelKey(channelId, keyIndex)
      if (result.probe_ok) {
        toast.success(t('Probe succeeded'))
      } else {
        toast.error(t('Probe failed: {{error}}', { error: result.probe_error }))
      }
    })

  const clearRest = (keyIndex: number) =>
    runKeyAction(keyIndex, async () => {
      await clearChannelKeyRest(channelId, keyIndex)
      toast.success(t('Rest cleared'))
    })

  const refreshQuota = async () => {
    setRefreshingQuota(true)
    try {
      const response = await refreshChannelKeyQuota(channelId)
      if (!response.success) {
        throw new Error(response.message || t('Operation failed'))
      }
      await refreshAll()
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setRefreshingQuota(false)
    }
  }

  const changeStrategy = async (next: 'random' | 'polling') => {
    setStrategyDraft(next)
    setSavingStrategy(true)
    try {
      const response = await updateChannel(channelId, {
        multi_key_mode: next,
      } as Parameters<typeof updateChannel>[1])
      if (!response.success) {
        throw new Error(response.message || t('Operation failed'))
      }
      toast.success(t('Key strategy saved'))
      await refreshAll()
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setStrategyDraft(null)
      setSavingStrategy(false)
    }
  }

  const appendKeys = async () => {
    const lines = newKeys
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    if (lines.length === 0) return
    setAdding(true)
    try {
      const response = await updateChannel(channelId, {
        key: lines.join('\n'),
        key_mode: 'append',
      } as Parameters<typeof updateChannel>[1])
      if (!response.success) {
        toast.error(response.message || t('Operation failed'))
        return
      }
      toast.success(t('Keys added'))
      setNewKeys('')
      setAddOpen(false)
      await refreshAll()
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setAdding(false)
    }
  }

  const performAction = async () => {
    if (!confirmAction) return
    setIsPerformingAction(true)
    try {
      const { type, keyIndex } = confirmAction
      let response
      if (type === 'delete' && keyIndex !== undefined) {
        response = await deleteMultiKey(channelId, keyIndex)
      } else if (type === 'enable-all') {
        response = await enableAllMultiKeys(channelId)
      } else if (type === 'disable-all') {
        response = await disableAllMultiKeys(channelId)
      } else if (type === 'delete-disabled') {
        response = await deleteDisabledMultiKeys(channelId)
      }
      if (response?.success) {
        toast.success(response.message || t('Operation successful'))
        await refreshAll()
      } else {
        toast.error(response?.message || t('Operation failed'))
      }
    } catch (error: unknown) {
      toast.error(
        error instanceof Error ? error.message : t('Operation failed')
      )
    } finally {
      setIsPerformingAction(false)
      setConfirmAction(null)
    }
  }

  let availableTone = 'text-warning-subtle-foreground'
  if (counts.available === counts.all) {
    availableTone = 'text-success-subtle-foreground'
  } else if (counts.available === 0) {
    availableTone = 'text-destructive'
  }
  const summaryTiles: {
    label: string
    value: string
    hint?: string
    tone: string
  }[] = [
    {
      label: t('Available now'),
      value: `${counts.available}/${counts.all}`,
      tone: availableTone,
    },
    {
      label: t('Resting'),
      value: String(counts.resting),
      hint: t('Paused after errors, back automatically'),
      tone: counts.resting > 0 ? 'text-warning-subtle-foreground' : '',
    },
    {
      label: t('Disabled'),
      value: String(counts.manual + counts.auto),
      hint: t('{{manual}} manual · {{auto}} automatic', {
        manual: counts.manual,
        auto: counts.auto,
      }),
      tone: counts.auto > 0 ? 'text-destructive' : '',
    },
    {
      label: t('24h success rate'),
      value: formatPercent(channelStats?.attempt_availability ?? null, 1),
      hint: channelStats
        ? t('{{count}} attempts · p95 {{p95}}', {
            count: channelStats.attempts,
            p95: formatMs(channelStats.latency_p95_ms),
          })
        : undefined,
      tone: '',
    },
  ]

  let listContent
  if (statusQuery.isLoading) {
    listContent = (
      <div className='flex items-center justify-center py-12'>
        <Loader2 className='text-muted-foreground h-8 w-8 animate-spin' />
      </div>
    )
  } else if (statusQuery.isError) {
    listContent = (
      <div className='text-destructive py-12 text-center text-sm'>
        {statusQuery.error.message}
      </div>
    )
  } else if (visibleRows.length === 0) {
    listContent = (
      <div className='text-muted-foreground py-12 text-center text-sm'>
        {t('No keys found')}
      </div>
    )
  } else {
    listContent = (
      <ul className='divide-y'>
        {visibleRows.map(({ key, health, traffic, state }) => {
          const config = KEY_STATE_CONFIG[state]
          const countdown =
            state === 'resting' && health?.rest_until
              ? formatRestCountdown(health.rest_until, nowMs)
              : ''
          const restReason =
            state === 'resting' && health?.reason
              ? t(KEY_REST_REASON_KEYS[health.reason] ?? health.reason)
              : ''
          const modelRests = (health?.model_rests ?? []).filter(
            (rest) => formatRestCountdown(rest.rest_until, nowMs) !== ''
          )
          const detail =
            state === 'manual' || state === 'auto'
              ? key.reason
              : health?.last_error
          const busy = busyKey === key.index
          const sharePercent = Math.round((traffic?.traffic_share ?? 0) * 100)
          return (
            <li
              key={key.index}
              className={cn(
                'grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_auto]',
                (state === 'manual' || state === 'auto') && 'bg-muted/40'
              )}
            >
              <Switch
                checked={key.status === 1}
                disabled={busy || !isMultiKey}
                title={
                  isMultiKey
                    ? undefined
                    : t('Add another key to switch keys one by one')
                }
                onCheckedChange={(checked) => toggleKey(key, checked)}
                aria-label={
                  key.status === 1 ? t('Disable key') : t('Enable key')
                }
              />

              <div className='min-w-0 space-y-1'>
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='text-muted-foreground font-mono text-xs'>
                    #{key.index + 1}
                  </span>
                  <span className='truncate font-mono text-sm'>
                    {key.key_preview || '-'}
                  </span>
                  <StatusBadge
                    label={t(config.label)}
                    variant={config.variant}
                    size='sm'
                    showDot
                    copyable={false}
                  />
                  {countdown && (
                    <span className='text-warning-subtle-foreground font-mono text-xs tabular-nums'>
                      {countdown}
                    </span>
                  )}
                </div>
                {(restReason || detail) && (
                  <p
                    className='text-muted-foreground truncate text-xs'
                    title={detail || restReason}
                  >
                    {[restReason, detail].filter(Boolean).join(' · ')}
                  </p>
                )}
                {modelRests.map((rest) => (
                  <p
                    key={rest.model}
                    className='text-muted-foreground truncate text-xs'
                  >
                    {t('{{model}} resting {{time}}', {
                      model: rest.model,
                      time: formatRestCountdown(rest.rest_until, nowMs),
                    })}
                  </p>
                ))}
                {quotaSupported && (
                  <KeyQuotaDetails
                    quota={key.quota}
                    nowMs={nowMs}
                    locale={locale}
                  />
                )}
              </div>

              <div className='col-span-3 min-w-0 space-y-1 text-xs md:col-span-1'>
                {traffic && traffic.stats.attempts > 0 ? (
                  <>
                    <div className='flex items-center gap-3 tabular-nums'>
                      <span
                        className={cn(
                          'font-medium',
                          (traffic.stats.attempt_availability ?? 100) < 95 &&
                            'text-destructive'
                        )}
                      >
                        {formatPercent(traffic.stats.attempt_availability, 1)}
                      </span>
                      <span className='text-muted-foreground'>
                        {t('{{count}} attempts', {
                          count: traffic.stats.attempts,
                        })}
                      </span>
                      <span className='text-muted-foreground'>
                        p95 {formatMs(traffic.stats.latency_p95_ms)}
                      </span>
                    </div>
                    <div
                      className='bg-muted h-1.5 w-full overflow-hidden rounded-full'
                      title={t('{{percent}}% of channel traffic', {
                        percent: sharePercent,
                      })}
                    >
                      <div
                        className='bg-primary h-full rounded-full'
                        style={{ width: `${sharePercent}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <span className='text-muted-foreground'>
                    {t('No traffic in 24h')}
                  </span>
                )}
                {health?.last_success_at ? (
                  <div className='text-muted-foreground'>
                    {t('Last success {{time}}', {
                      time: formatRelativeTime(health.last_success_at, locale),
                    })}
                  </div>
                ) : null}
              </div>

              <div className='row-start-1 flex items-center justify-end gap-1 md:row-auto'>
                {(state === 'resting' || modelRests.length > 0) && (
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    disabled={busy}
                    onClick={() => clearRest(key.index)}
                    title={t('Clear rest')}
                    aria-label={t('Clear rest')}
                  >
                    <Eraser className='h-4 w-4' />
                  </Button>
                )}
                <Button
                  variant='ghost'
                  size='icon-sm'
                  disabled={busy || state === 'probing'}
                  onClick={() => probeKey(key.index)}
                  title={t('Probe now')}
                  aria-label={t('Probe now')}
                >
                  {busy ? (
                    <Loader2 className='h-4 w-4 animate-spin' />
                  ) : (
                    <Activity className='h-4 w-4' />
                  )}
                </Button>
                {isMultiKey && (
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    className='text-destructive hover:text-destructive'
                    disabled={!canEditSensitive || busy}
                    onClick={() =>
                      setConfirmAction({ type: 'delete', keyIndex: key.index })
                    }
                    title={
                      canEditSensitive
                        ? t('Delete')
                        : t('No permission to perform this action')
                    }
                    aria-label={t('Delete')}
                  >
                    <Trash2 className='h-4 w-4' />
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          <>
            {t('Manage Keys')}
            <StatusBadge
              label={currentRow.name}
              variant='neutral'
              copyable={false}
            />
          </>
        }
        description={t(
          'Turn keys on or off, see how each one is doing, and add new ones.'
        )}
        contentClassName='flex max-h-[90vh] max-w-5xl flex-col'
        titleClassName='flex flex-wrap items-center gap-2'
        contentHeight='min(78vh, 780px)'
        bodyClassName='space-y-4'
      >
        <div className='flex min-h-0 flex-1 flex-col gap-4 overflow-hidden'>
          <div className='grid shrink-0 grid-cols-2 gap-3 md:grid-cols-4'>
            {summaryTiles.map((tile) => (
              <div key={tile.label} className='rounded-lg border p-3'>
                <div className='text-muted-foreground text-xs font-medium'>
                  {tile.label}
                </div>
                <div
                  className={cn(
                    'mt-1 text-2xl font-semibold tabular-nums',
                    tile.tone
                  )}
                >
                  {tile.value}
                </div>
                {tile.hint && (
                  <div
                    className='text-muted-foreground mt-0.5 truncate text-xs'
                    title={tile.hint}
                  >
                    {tile.hint}
                  </div>
                )}
              </div>
            ))}
          </div>

          {isMultiKey ? (
            <div className='flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2'>
              <div className='min-w-0'>
                <div className='text-sm font-medium'>
                  {t('Multi-Key Strategy')}
                </div>
                <div className='text-muted-foreground text-xs'>
                  {strategy === 'polling'
                    ? t('Use keys in turn, one after another')
                    : t('Randomly select a key from the pool for each request')}
                </div>
              </div>
              <SegmentedControl<'random' | 'polling'>
                size='sm'
                aria-label={t('Multi-Key Strategy')}
                value={strategy}
                disabled={savingStrategy || !canEditSensitive}
                onValueChange={changeStrategy}
                options={[
                  { value: 'random', label: t('Random') },
                  { value: 'polling', label: t('Polling') },
                ]}
              />
            </div>
          ) : (
            <p className='text-muted-foreground shrink-0 rounded-lg border px-3 py-2 text-xs'>
              {t(
                'This channel has one key. Add more keys to rotate between them and turn each one on or off.'
              )}
            </p>
          )}

          <div className='flex shrink-0 flex-wrap items-center justify-between gap-2'>
            <SegmentedControl<KeyFilter>
              size='sm'
              aria-label={t('Filter keys')}
              value={filter}
              onValueChange={setFilter}
              options={[
                { value: 'all', label: `${t('All')} ${counts.all}` },
                {
                  value: 'available',
                  label: `${t('Available')} ${counts.available}`,
                },
                {
                  value: 'resting',
                  label: `${t('Resting')} ${counts.resting}`,
                },
                {
                  value: 'disabled',
                  label: `${t('Disabled')} ${counts.manual + counts.auto}`,
                },
              ]}
            />
            <div className='flex flex-wrap items-center gap-2'>
              {quotaSupported && (
                <Button
                  variant='outline'
                  size='sm'
                  onClick={refreshQuota}
                  disabled={refreshingQuota}
                  title={t("Read every key's upstream quota now")}
                >
                  {refreshingQuota ? (
                    <Loader2 className='mr-1.5 h-4 w-4 animate-spin' />
                  ) : (
                    <Gauge className='mr-1.5 h-4 w-4' />
                  )}
                  {t('Refresh quota')}
                </Button>
              )}
              <Button
                variant='outline'
                size='sm'
                onClick={refreshAll}
                disabled={statusQuery.isFetching}
                aria-label={t('Refresh')}
                title={t('Refresh')}
              >
                <RefreshCw
                  className={cn(
                    'h-4 w-4',
                    statusQuery.isFetching && 'animate-spin'
                  )}
                />
              </Button>
              {isMultiKey && counts.manual + counts.auto > 0 && (
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => setConfirmAction({ type: 'enable-all' })}
                >
                  <Power className='mr-1.5 h-4 w-4' />
                  {t('Enable All')}
                </Button>
              )}
              {isMultiKey && counts.all - counts.manual - counts.auto > 0 && (
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => setConfirmAction({ type: 'disable-all' })}
                >
                  {t('Disable All')}
                </Button>
              )}
              {isMultiKey && counts.auto > 0 && (
                <Button
                  variant='outline'
                  size='sm'
                  className='text-destructive'
                  disabled={!canEditSensitive}
                  onClick={() => setConfirmAction({ type: 'delete-disabled' })}
                >
                  <Trash2 className='mr-1.5 h-4 w-4' />
                  {t('Delete Auto-Disabled')}
                </Button>
              )}
              <Button
                size='sm'
                disabled={!canEditSensitive}
                title={
                  canEditSensitive
                    ? undefined
                    : t('No permission to perform this action')
                }
                onClick={() => setAddOpen((value) => !value)}
              >
                <Plus className='mr-1.5 h-4 w-4' />
                {t('Add keys')}
              </Button>
            </div>
          </div>

          {addOpen && (
            <div className='shrink-0 space-y-2 rounded-lg border p-3'>
              <Textarea
                autoFocus
                rows={4}
                className='font-mono text-xs'
                placeholder={t('One key per line')}
                value={newKeys}
                onChange={(e) => setNewKeys(e.target.value)}
              />
              <div className='flex items-center justify-between gap-2'>
                <span className='text-muted-foreground text-xs'>
                  {t(
                    'New keys are appended and start enabled. Duplicates are skipped.'
                  )}
                </span>
                <div className='flex gap-2'>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => {
                      setAddOpen(false)
                      setNewKeys('')
                    }}
                  >
                    {t('Cancel')}
                  </Button>
                  <Button
                    size='sm'
                    disabled={adding || !newKeys.trim()}
                    onClick={appendKeys}
                  >
                    {adding && (
                      <Loader2 className='mr-1.5 h-4 w-4 animate-spin' />
                    )}
                    {t('Add')}
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className='min-h-0 flex-1 overflow-auto rounded-lg border'>
            {listContent}
          </div>
        </div>
      </Dialog>

      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(value) => !value && setConfirmAction(null)}
        title={t('Confirm Action')}
        desc={t(getMultiKeyConfirmMessage(confirmAction))}
        destructive={isDestructiveAction(confirmAction)}
        isLoading={isPerformingAction}
        handleConfirm={performAction}
      />
    </>
  )
}
