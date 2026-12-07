import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  SideDrawerSection,
  sideDrawerContentClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
} from '@/components/drawer-layout'
import {
  FileText,
  KeyRound,
  Laptop,
  LogOut,
  Power,
  PowerOff,
  ShieldCheck,
  Trash2,
} from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { DashboardSeriesChartView } from '@/features/dashboard/components/ui/dashboard-charts'
import { LOG_TYPE_ENUM } from '@/features/usage-logs/constants'
import {
  formatCurrencyUSD,
  formatNumber,
  formatQuota,
  formatTimestamp,
} from '@/lib/format'

import {
  deleteAdminUserToken,
  getAdminUserHeldQuota,
  getAdminUserProfile,
  getAdminUserSessions,
  getAdminUserTokens,
  revokeAdminUserSession,
  updateAdminUserTokenStatus,
} from '../../api'
import { buildDaySeriesChart } from '../../lib/ops'
import type {
  AdminUserSession,
  AdminUserToken,
  UserProfileTopUp,
} from '../../types'
import { UserBalanceSourcesSection } from './user-balance-sources'

function KeyValueRow(props: { label: string; value: React.ReactNode }) {
  return (
    <div className='flex items-baseline justify-between gap-3 text-xs'>
      <span className='text-muted-foreground'>{props.label}</span>
      <span className='min-w-0 truncate text-right font-medium'>
        {props.value}
      </span>
    </div>
  )
}

function formatTopUpOrderMoney(order: UserProfileTopUp): string {
  if (
    order.face_currency?.toUpperCase() === 'VND' &&
    order.face_amount_minor &&
    order.face_amount_minor > 0
  ) {
    const vndLabel = `${formatNumber(order.face_amount_minor)} ₫`
    if (order.amount_unit === 'usd_cent' && order.amount > 0) {
      return `${vndLabel} (${formatCurrencyUSD(order.amount / 100)})`
    }
    return vndLabel
  }
  return formatCurrencyUSD(order.money)
}

function getTokenStatusLabelKey(status: number): {
  labelKey: string
  variant: 'secondary' | 'outline' | 'destructive'
} {
  if (status === 1) return { labelKey: 'Enabled', variant: 'secondary' }
  if (status === 2) return { labelKey: 'Disabled', variant: 'outline' }
  if (status === 3) return { labelKey: 'Expired', variant: 'destructive' }
  if (status === 4) return { labelKey: 'Exhausted', variant: 'destructive' }
  return { labelKey: 'Unknown', variant: 'outline' }
}

export function UserProfileDrawer(props: {
  userId: number | null
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const userId = props.userId
  const [pendingDeleteToken, setPendingDeleteToken] =
    useState<AdminUserToken | null>(null)
  const [pendingRevokeSession, setPendingRevokeSession] =
    useState<AdminUserSession | null>(null)

  const { data, isLoading } = useQuery({
    queryKey: ['user-ops', 'profile', userId],
    queryFn: () => getAdminUserProfile(userId as number),
    select: (res) => (res.success ? res.data : undefined),
    enabled: userId != null,
  })

  const heldQuotaQuery = useQuery({
    queryKey: ['user-ops', 'held-quota', userId],
    queryFn: () => getAdminUserHeldQuota(userId as number),
    select: (res) => (res.success ? res.data : undefined),
    enabled: userId != null,
  })

  const tokensQuery = useQuery({
    queryKey: ['user-ops', 'tokens', userId],
    queryFn: () => getAdminUserTokens(userId as number),
    select: (res) => (res.success ? (res.data ?? []) : []),
    enabled: userId != null,
  })

  const sessionsQuery = useQuery({
    queryKey: ['user-ops', 'sessions', userId],
    queryFn: () => getAdminUserSessions(userId as number),
    select: (res) => (res.success ? (res.data ?? []) : []),
    enabled: userId != null,
  })

  const toggleTokenMutation = useMutation({
    mutationFn: ({ tokenId, status }: { tokenId: number; status: number }) =>
      updateAdminUserTokenStatus(userId as number, tokenId, status),
    onSuccess: (res) => {
      if (!res.success) {
        toast.error(res.message || t('Update failed'))
        return
      }
      toast.success(t('API key updated'))
      void queryClient.invalidateQueries({
        queryKey: ['user-ops', 'tokens', userId],
      })
    },
    onError: () => {
      toast.error(t('Update failed'))
    },
  })

  const deleteTokenMutation = useMutation({
    mutationFn: (tokenId: number) =>
      deleteAdminUserToken(userId as number, tokenId),
    onSuccess: (res) => {
      if (!res.success) {
        toast.error(res.message || t('Delete failed'))
        return
      }
      toast.success(t('API key deleted'))
      setPendingDeleteToken(null)
      void queryClient.invalidateQueries({
        queryKey: ['user-ops', 'tokens', userId],
      })
      void queryClient.invalidateQueries({
        queryKey: ['user-ops', 'profile', userId],
      })
    },
    onError: () => {
      toast.error(t('Delete failed'))
    },
  })

  const revokeSessionMutation = useMutation({
    mutationFn: (sessionId: string) =>
      revokeAdminUserSession(userId as number, sessionId),
    onSuccess: (res) => {
      if (!res.success) {
        toast.error(res.message || t('Revoke failed'))
        return
      }
      toast.success(t('Session revoked'))
      setPendingRevokeSession(null)
      void queryClient.invalidateQueries({
        queryKey: ['user-ops', 'sessions', userId],
      })
    },
    onError: () => {
      toast.error(t('Revoke failed'))
    },
  })

  const metrics = useMemo(() => data?.daily_metrics ?? [], [data])
  const usageChart = useMemo(
    () =>
      buildDaySeriesChart(
        metrics,
        [
          {
            key: 'quota',
            label: t('Quota'),
            value: (row) => row.quota,
          },
          {
            key: 'requests',
            label: t('Requests'),
            value: (row) => row.requests,
          },
        ],
        t('Consumption')
      ),
    [metrics, t]
  )

  const lifecycle = data?.lifecycle
  const user = data?.user
  const heldQuota = heldQuotaQuery.data
  const tokens = tokensQuery.data ?? []
  const sessions = sessionsQuery.data ?? []

  return (
    <>
      <Sheet open={userId != null} onOpenChange={props.onOpenChange}>
        <SheetContent
          className={sideDrawerContentClassName('sm:max-w-[640px]')}
        >
          <SheetHeader className={sideDrawerHeaderClassName()}>
            <SheetTitle>
              {user ? `${user.username} #${user.id}` : t('User details')}
            </SheetTitle>
            <SheetDescription>
              {user?.email || t('Full customer profile and activity history')}
            </SheetDescription>
          </SheetHeader>

          <div className={sideDrawerFormClassName()}>
            {isLoading && (
              <div className='space-y-3'>
                <Skeleton className='h-24 w-full' />
                <Skeleton className='h-48 w-full' />
                <Skeleton className='h-32 w-full' />
              </div>
            )}

            {!isLoading && data && (
              <>
                <SideDrawerSection>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <h3 className='text-sm font-medium'>{t('Profile')}</h3>
                    {user?.username && (
                      <div className='flex flex-wrap items-center gap-1.5'>
                        <Button
                          size='xs'
                          variant='outline'
                          render={
                            <Link
                              to='/admin/usage-logs/$section'
                              params={{ section: 'common' }}
                              search={{ username: user.username }}
                            />
                          }
                        >
                          <FileText className='size-3.5' aria-hidden='true' />
                          {t('Usage Logs')}
                        </Button>
                        <Button
                          size='xs'
                          variant='outline'
                          render={
                            <Link
                              to='/admin/usage-logs/$section'
                              params={{ section: 'common' }}
                              search={{
                                type: [String(LOG_TYPE_ENUM.MANAGE)],
                                username: user.username,
                              }}
                            />
                          }
                        >
                          <ShieldCheck
                            className='size-3.5'
                            aria-hidden='true'
                          />
                          {t('Audit Trail')}
                        </Button>
                      </div>
                    )}
                  </div>
                  {data.tags.length > 0 && (
                    <div className='flex flex-wrap gap-1.5'>
                      {data.tags.map((tag) => (
                        <Badge key={tag} variant='secondary'>
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <div className='grid gap-2 sm:grid-cols-2'>
                    <KeyValueRow
                      label={t('Group')}
                      value={user?.group ?? '-'}
                    />
                    <KeyValueRow
                      label={t('Balance')}
                      value={formatQuota(user?.quota ?? 0)}
                    />
                    {heldQuota && heldQuota.quota > 0 && (
                      <KeyValueRow
                        label={t('Held task quota')}
                        value={`${formatQuota(heldQuota.quota)} · ${t('{{count}} pending tasks', { count: heldQuota.count })}`}
                      />
                    )}
                    <KeyValueRow
                      label={t('Registered')}
                      value={
                        user?.created_at
                          ? formatTimestamp(user.created_at)
                          : '-'
                      }
                    />
                    <KeyValueRow
                      label={t('Last login')}
                      value={
                        user?.last_login_at
                          ? formatTimestamp(user.last_login_at)
                          : '-'
                      }
                    />
                    <KeyValueRow
                      label={t('Signup channel')}
                      value={user?.register_source || t('Unknown')}
                    />
                    <KeyValueRow
                      label={t('UTM source')}
                      value={user?.utm_source || t('Unknown')}
                    />
                    <KeyValueRow
                      label={t('Inviter')}
                      value={
                        data.inviter
                          ? `${data.inviter.username} #${data.inviter.id}`
                          : '-'
                      }
                    />
                    <KeyValueRow
                      label={t('Invited users')}
                      value={formatNumber(data.invitee_count)}
                    />
                    <KeyValueRow
                      label={t('API keys')}
                      value={formatNumber(data.token_count)}
                    />
                    <KeyValueRow
                      label={t('Check-ins')}
                      value={formatNumber(data.checkin_count)}
                    />
                  </div>
                </SideDrawerSection>

                {data.balance_sources && (
                  <UserBalanceSourcesSection data={data.balance_sources} />
                )}

                <SideDrawerSection>
                  <h3 className='text-sm font-medium'>{t('Lifecycle')}</h3>
                  <div className='grid gap-2 sm:grid-cols-2'>
                    <KeyValueRow
                      label={t('First call')}
                      value={
                        lifecycle?.first_active_at
                          ? formatTimestamp(lifecycle.first_active_at)
                          : t('Never')
                      }
                    />
                    <KeyValueRow
                      label={t('Last call')}
                      value={
                        lifecycle?.last_active_at
                          ? formatTimestamp(lifecycle.last_active_at)
                          : t('Never')
                      }
                    />
                    <KeyValueRow
                      label={t('Active days')}
                      value={formatNumber(lifecycle?.active_days ?? 0)}
                    />
                    <KeyValueRow
                      label={t('Active days (30d)')}
                      value={formatNumber(lifecycle?.active_days_30 ?? 0)}
                    />
                    <KeyValueRow
                      label={t('Lifetime spend')}
                      value={formatCurrencyUSD(
                        Math.round((lifecycle?.topup_money ?? 0) * 100) / 100
                      )}
                    />
                    <KeyValueRow
                      label={t('Paid orders')}
                      value={formatNumber(lifecycle?.topup_count ?? 0)}
                    />
                  </div>
                  <div className='h-56'>
                    <DashboardSeriesChartView
                      chart={usageChart}
                      variant='area'
                    />
                  </div>
                </SideDrawerSection>

                <SideDrawerSection>
                  <h3 className='text-sm font-medium'>{t('Top models')}</h3>
                  <div className='space-y-1.5'>
                    {data.top_models.map((usage) => (
                      <KeyValueRow
                        key={usage.model_name}
                        label={usage.model_name}
                        value={`${formatQuota(usage.quota)} · ${formatNumber(usage.requests)}`}
                      />
                    ))}
                    {data.top_models.length === 0 && (
                      <p className='text-muted-foreground text-xs'>
                        {t('No data available')}
                      </p>
                    )}
                  </div>
                </SideDrawerSection>

                <SideDrawerSection>
                  <h3 className='text-sm font-medium'>{t('Recent orders')}</h3>
                  <div className='space-y-1.5'>
                    {data.top_ups.map((order) => (
                      <KeyValueRow
                        key={order.id}
                        label={`${order.payment_provider || order.payment_method} · ${order.status}`}
                        value={`${formatTopUpOrderMoney(order)} · ${formatTimestamp(order.create_time)}`}
                      />
                    ))}
                    {data.top_ups.length === 0 && (
                      <p className='text-muted-foreground text-xs'>
                        {t('No data available')}
                      </p>
                    )}
                  </div>
                </SideDrawerSection>

                <SideDrawerSection>
                  <h3 className='text-sm font-medium'>{t('Recent logins')}</h3>
                  <div className='space-y-1.5'>
                    {(data.login_events ?? []).map((event) => (
                      <KeyValueRow
                        key={event.id}
                        label={formatTimestamp(event.created_at)}
                        value={`${event.content} · ${event.ip}`}
                      />
                    ))}
                    {(data.login_events ?? []).length === 0 && (
                      <p className='text-muted-foreground text-xs'>
                        {t('No data available')}
                      </p>
                    )}
                  </div>
                </SideDrawerSection>

                <SideDrawerSection>
                  <h3 className='text-sm font-medium'>
                    {t('API Keys & Sessions')}
                  </h3>

                  <div className='space-y-2'>
                    <p className='text-muted-foreground text-xs font-medium'>
                      {t('API keys')}
                    </p>
                    {tokens.length === 0 ? (
                      <p className='text-muted-foreground text-xs'>
                        {t('No data available')}
                      </p>
                    ) : (
                      <div className='space-y-2'>
                        {tokens.map((token) => {
                          const statusMeta = getTokenStatusLabelKey(
                            token.status
                          )
                          const canToggle =
                            token.status === 1 || token.status === 2
                          return (
                            <div
                              key={token.id}
                              className='border-border/70 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs'
                            >
                              <div className='min-w-0 space-y-0.5'>
                                <div className='flex items-center gap-1.5'>
                                  <KeyRound className='text-muted-foreground size-3.5 shrink-0' />
                                  <span className='truncate font-medium'>
                                    {token.name || `#${token.id}`}
                                  </span>
                                  <Badge variant={statusMeta.variant}>
                                    {t(statusMeta.labelKey)}
                                  </Badge>
                                </div>
                                <div className='text-muted-foreground text-2xs truncate font-mono'>
                                  {token.masked_key || '-'}
                                  {' · '}
                                  {token.unlimited_quota
                                    ? t('Unlimited')
                                    : formatQuota(token.remain_quota)}
                                </div>
                              </div>
                              <div className='flex shrink-0 items-center gap-1'>
                                {canToggle && (
                                  <Button
                                    variant='ghost'
                                    size='icon-xs'
                                    disabled={toggleTokenMutation.isPending}
                                    aria-label={
                                      token.status === 1
                                        ? t('Disable API key')
                                        : t('Enable API key')
                                    }
                                    title={
                                      token.status === 1
                                        ? t('Disable API key')
                                        : t('Enable API key')
                                    }
                                    onClick={() =>
                                      toggleTokenMutation.mutate({
                                        tokenId: token.id,
                                        status: token.status === 1 ? 2 : 1,
                                      })
                                    }
                                  >
                                    {token.status === 1 ? (
                                      <PowerOff />
                                    ) : (
                                      <Power />
                                    )}
                                  </Button>
                                )}
                                <Button
                                  variant='ghost'
                                  size='icon-xs'
                                  className='text-destructive hover:text-destructive'
                                  aria-label={t('Delete API key')}
                                  title={t('Delete API key')}
                                  onClick={() => setPendingDeleteToken(token)}
                                >
                                  <Trash2 />
                                </Button>
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className='space-y-2 pt-2'>
                    <p className='text-muted-foreground text-xs font-medium'>
                      {t('Client sessions')}
                    </p>
                    {sessions.length === 0 ? (
                      <p className='text-muted-foreground text-xs'>
                        {t('No active client sessions.')}
                      </p>
                    ) : (
                      <div className='space-y-2'>
                        {sessions.map((session) => (
                          <div
                            key={session.id}
                            className='border-border/70 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs'
                          >
                            <div className='min-w-0 space-y-0.5'>
                              <div className='flex items-center gap-1.5'>
                                <Laptop className='text-muted-foreground size-3.5 shrink-0' />
                                <span className='truncate font-medium'>
                                  {session.client_name || session.id}
                                </span>
                              </div>
                              <div className='text-muted-foreground text-2xs truncate'>
                                {t('Active since {{time}}', {
                                  time: formatTimestamp(session.created_at),
                                })}
                                {session.last_refreshed_at > 0 &&
                                  ` · ${t('Refreshed {{time}}', {
                                    time: formatTimestamp(
                                      session.last_refreshed_at
                                    ),
                                  })}`}
                              </div>
                            </div>
                            <Button
                              variant='ghost'
                              size='icon-xs'
                              className='text-destructive hover:text-destructive shrink-0'
                              aria-label={t('Revoke session')}
                              title={t('Revoke session')}
                              onClick={() => setPendingRevokeSession(session)}
                            >
                              <LogOut />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </SideDrawerSection>
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(pendingDeleteToken)}
        onOpenChange={(open) => {
          if (!open) setPendingDeleteToken(null)
        }}
        title={t('Delete API key?')}
        desc={t(
          'This will permanently revoke "{{name}}" ({{key}}). Integrations using it will stop working.',
          {
            name:
              pendingDeleteToken?.name || `#${pendingDeleteToken?.id ?? ''}`,
            key: pendingDeleteToken?.masked_key || '-',
          }
        )}
        confirmText={t('Delete')}
        destructive
        isLoading={deleteTokenMutation.isPending}
        handleConfirm={() => {
          if (!pendingDeleteToken) return
          deleteTokenMutation.mutate(pendingDeleteToken.id)
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingRevokeSession)}
        onOpenChange={(open) => {
          if (!open) setPendingRevokeSession(null)
        }}
        title={t('Revoke client session?')}
        desc={t(
          'This signs out "{{client}}" and invalidates its relay credentials.',
          {
            client:
              pendingRevokeSession?.client_name ||
              pendingRevokeSession?.id ||
              '',
          }
        )}
        confirmText={t('Revoke')}
        destructive
        isLoading={revokeSessionMutation.isPending}
        handleConfirm={() => {
          if (!pendingRevokeSession) return
          revokeSessionMutation.mutate(pendingRevokeSession.id)
        }}
      />
    </>
  )
}
