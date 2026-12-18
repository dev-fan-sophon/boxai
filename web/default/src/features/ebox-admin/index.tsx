import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Pencil, RefreshCw, Search, Users } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebounce } from '@/hooks/use-debounce'
import { formatQuota, formatTimestamp } from '@/lib/format'
import { cn } from '@/lib/utils'

import { type Change, type Detail, type Directory, keys, load } from './api'
import { ChangeDialog } from './change-dialog'

function Pager({
  page,
  total,
  onChange,
}: {
  page: number
  total: number
  onChange: (page: number) => void
}) {
  const { t } = useTranslation()
  const pages = Math.ceil(total / 10)
  if (pages <= 1) return null
  return (
    <div className='flex items-center justify-between gap-2 text-xs tabular-nums'>
      <Button
        size='sm'
        variant='outline'
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
      >
        {t('Previous page')}
      </Button>
      {page} / {pages}
      <Button
        size='sm'
        variant='outline'
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
      >
        {t('Next page')}
      </Button>
    </div>
  )
}

export function EboxAdmin() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [search, setSearch] = useState('')
  const keyword = useDebounce(search.trim(), 250)
  const [page, setPage] = useState(1)
  const [selected, select] = useState<number>()
  const query = useQuery({
    queryKey: [...keys, 'directory', keyword, page],
    queryFn: () => load<Directory>('', page, keyword),
  })
  const teams = query.data?.items ?? []
  const active = teams.find((team) => team.id === selected) ?? teams[0]
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Ebox workspaces')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto grid w-full max-w-7xl items-start gap-5 text-sm lg:grid-cols-[19rem_minmax(0,1fr)]'>
          <aside className='bg-card ring-border grid min-w-0 gap-3 rounded-2xl p-3 ring-1'>
            <div className='flex items-center justify-between ps-1'>
              <h2 className='font-semibold'>
                {t('Ebox workspaces')} · {query.data?.total ?? '…'}
              </h2>
              <Button
                variant='ghost'
                size='icon'
                aria-label={t('Refresh')}
                onClick={() => client.invalidateQueries({ queryKey: keys })}
              >
                <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />
              </Button>
            </div>
            <div className='relative'>
              <Search className='text-muted-foreground absolute start-3 top-1/2 size-4 -translate-y-1/2' />
              <Input
                className='ps-9'
                placeholder={t('Team, member, email or ID')}
                aria-label={t('Team, member, email or ID')}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                  select(undefined)
                }}
              />
            </div>
            {query.isLoading && <Skeleton className='h-24' />}
            {query.isError && (
              <Button variant='outline' onClick={() => query.refetch()}>
                {t('Retry')}
              </Button>
            )}
            {query.isSuccess && !teams.length && (
              <p className='text-muted-foreground p-4 text-center'>
                {keyword ? t('No results found') : t('No workspaces yet')}
              </p>
            )}
            <div className='grid max-h-52 gap-1 overflow-auto lg:max-h-none'>
              {teams.map((team) => (
                <button
                  key={team.id}
                  type='button'
                  aria-pressed={team.id === active.id}
                  onClick={() => select(team.id)}
                  className='hover:bg-muted aria-pressed:bg-primary/10 aria-pressed:text-primary grid min-w-0 gap-1 rounded-xl p-3 text-start transition-colors'
                >
                  <span className='flex items-center gap-2'>
                    <span
                      className={cn(
                        'size-2 shrink-0 rounded-full',
                        team.status === 1 ? 'bg-emerald-500' : 'bg-destructive'
                      )}
                    />
                    <span className='truncate font-medium'>{team.name}</span>
                    <span className='ms-auto tabular-nums'>
                      {formatQuota(team.quota)}
                    </span>
                  </span>
                  <span className='text-muted-foreground flex items-center gap-1 text-xs'>
                    <span className='truncate'>
                      #{team.id} · {team.short_name} ·{' '}
                      {team.creator || `#${team.created_by}`}
                    </span>
                    <Users className='ms-auto size-3 shrink-0' />
                    {team.members}
                  </span>
                </button>
              ))}
            </div>
            <Pager
              page={page}
              total={query.data?.total ?? 0}
              onChange={setPage}
            />
          </aside>
          {active && keyword === search.trim() && (
            <Workspace key={active.id} id={active.id} />
          )}
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}

function Workspace({ id }: { id: number }) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [change, setChange] = useState<Change>()
  const [filter, setFilter] = useState('')
  const query = useQuery({
    queryKey: [...keys, id, page],
    queryFn: () => load<Detail>(`/${id}`, page),
  })
  if (query.isError) {
    return (
      <div role='alert'>
        {query.error.message}{' '}
        <Button variant='outline' onClick={() => query.refetch()}>
          {t('Retry')}
        </Button>
      </div>
    )
  }
  if (!query.data) return <Skeleton className='h-64 rounded-2xl' />
  const { detail, audit } = query.data
  const team = detail.workspace
  const members = detail.members ?? []
  const usage = detail.usage ?? []
  const admins = members.filter((m) => m.role === 'admin').length
  const shown = members.filter((m) =>
    [m.user_id, m.username, m.display_name, m.email]
      .join(' ')
      .toLowerCase()
      .includes(filter.trim().toLowerCase())
  )
  const month = usage.reduce((sum, row) => sum + row.quota, 0)
  const roles = {
    admin: t('Admin'),
    member: t('Member'),
    service: t('Service account'),
  }
  const actions: Record<string, string> = {
    'workspace.create': t('Create workspace'),
    'workspace.rename': t('Rename'),
    'workspace.enable': t('Enable'),
    'workspace.disable': t('Disable'),
    'member.role': t('Role'),
    'member.limit': t('Monthly limit'),
    'billing.topup': t('Adjust balance'),
    'member.join': t('Join'),
    'invite.create': t('Invite'),
    'invite.revoke': t('Revoke invitation'),
    'member.remove': t('Remove member'),
    'member.leave': t('Leave workspace'),
    'service.create': `${t('Create')} · ${t('Service account')}`,
    'service.delete': `${t('Delete')} · ${t('Service account')}`,
  }
  return (
    <div className='[&>section]:bg-card [&>section]:ring-border grid min-w-0 gap-4 break-words [&>section]:min-w-0 [&>section]:rounded-2xl [&>section]:p-5 [&>section]:ring-1'>
      <section>
        <div className='flex flex-wrap items-center gap-2'>
          <h2 className='text-xl font-semibold wrap-anywhere'>{team.name}</h2>
          <Badge variant={team.status === 1 ? 'secondary' : 'destructive'}>
            {team.status === 1 ? t('Enabled') : t('Disabled')}
          </Badge>
          <Button
            className='ms-auto'
            variant='outline'
            size='sm'
            onClick={() => setChange({ kind: 'status' })}
          >
            {team.status === 1 ? t('Disable') : t('Enable')}
          </Button>
        </div>
        <p className='text-muted-foreground text-xs'>
          #{id} · {team.short_name} · {formatTimestamp(team.created_at)}
        </p>
        <div className='my-5 grid grid-cols-2 gap-4 sm:grid-cols-3'>
          {[
            [t('Team balance'), team.quota],
            [t('Monthly usage'), month],
            [t('Total usage'), team.used_quota],
          ].map(([label, value]) => (
            <div key={label}>
              <p className='text-muted-foreground text-xs'>{label}</p>
              <div className='mt-1 text-xl font-semibold tabular-nums'>
                {formatQuota(Number(value))}
              </div>
            </div>
          ))}
        </div>
        <Button size='sm' onClick={() => setChange({ kind: 'quota' })}>
          {t('Adjust balance')}
        </Button>
        {usage.length > 0 && (
          <div className='mt-5 grid gap-3 border-t pt-4'>
            <h3 className='font-medium'>{t('Monthly usage')} · UTC</h3>
            {usage.map((row) => (
              <div key={row.model} className='grid gap-1 text-xs'>
                <div className='flex flex-wrap justify-between gap-2'>
                  <span className='wrap-anywhere'>{row.model}</span>
                  <span>
                    {t('Requests')}: {row.requests} · {formatQuota(row.quota)}
                  </span>
                </div>
                <Progress
                  aria-label={row.model}
                  value={month ? (100 * row.quota) / month : 0}
                />
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <div className='flex flex-wrap items-center justify-between gap-2 pb-2'>
          <h3 className='font-semibold'>
            {t('Members')} ·{' '}
            {members.filter((m) => m.role !== 'service').length}
            {members.some((m) => m.role === 'service') &&
              ` + ${t('Service account')} · ${members.filter((m) => m.role === 'service').length}`}
          </h3>
          <Input
            className='max-w-52'
            placeholder={t('Search members')}
            aria-label={t('Search members')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        {!shown.length && (
          <p className='text-muted-foreground py-3'>{t('No results found')}</p>
        )}
        <div className='max-h-96 divide-y overflow-auto'>
          {shown.map((m) => (
            <div
              key={m.user_id}
              className='grid items-center gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,1fr)_auto]'
            >
              <div className='min-w-0'>
                <p className='font-medium wrap-anywhere'>
                  {m.display_name || m.username}{' '}
                  <span className='text-muted-foreground text-xs'>
                    #{m.user_id}
                  </span>
                </p>
                <p
                  className='text-muted-foreground truncate text-xs'
                  title={m.email}
                >
                  {m.email || m.username}
                </p>
              </div>
              <div className='grid gap-1 text-xs tabular-nums'>
                <span>
                  {t('Monthly usage')} · {formatQuota(m.month_used)} /{' '}
                  {m.monthly_limit
                    ? formatQuota(m.monthly_limit)
                    : t('Unlimited')}
                </span>
                {m.monthly_limit > 0 && (
                  <Progress
                    aria-label={m.username}
                    value={Math.min(
                      100,
                      (100 * m.month_used) / m.monthly_limit
                    )}
                  />
                )}
              </div>
              <div className='flex items-center justify-end gap-1'>
                <Button
                  size='sm'
                  variant='ghost'
                  disabled={
                    m.role === 'service' || (m.role === 'admin' && admins === 1)
                  }
                  onClick={() => setChange({ kind: 'role', member: m })}
                >
                  {roles[m.role]}
                  <Pencil className='size-3 in-disabled:hidden' />
                </Button>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => setChange({ kind: 'limit', member: m })}
                >
                  {t('Monthly limit')}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h3 className='mb-2 font-semibold'>{t('Audit log')}</h3>
        {audit.items?.map((event) => {
          let detail = event.detail
          if (event.action === 'billing.topup') {
            detail = detail.replace(
              /^[+-]\d+/,
              (value) =>
                (Number(value) > 0 ? '+' : '') + formatQuota(Number(value))
            )
          }
          if (event.action === 'member.limit') {
            detail = Number(detail)
              ? formatQuota(Number(detail))
              : t('Unlimited')
          }
          if (detail === 'platform admin') detail = ''
          if (event.action === 'member.role') {
            detail = detail
              .split(' → ')
              .map((role) => (role === 'admin' ? roles.admin : roles.member))
              .join(' → ')
          }
          return (
            <div
              key={event.id}
              className='flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t py-2.5 text-xs wrap-anywhere'
            >
              <time className='text-muted-foreground tabular-nums'>
                {formatTimestamp(event.created_at)}
              </time>
              <span>{event.actor_username || `#${event.actor_user_id}`}</span>
              <span className='font-medium'>
                {actions[event.action] ?? event.action}
              </span>
              <span>
                {event.target_username} {detail}
              </span>
            </div>
          )
        })}
        <Pager page={page} total={audit.total} onChange={setPage} />
      </section>
      {change && (
        <ChangeDialog
          team={team}
          change={change}
          close={() => setChange(undefined)}
          saved={() => {
            setPage(1)
            setChange(undefined)
          }}
        />
      )}
    </div>
  )
}
