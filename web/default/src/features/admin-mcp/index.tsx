import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Trash2 } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatTimestamp } from '@/lib/format'

import {
  type AdminMcpGrant,
  getAdminMcpCalls,
  getAdminMcpGrants,
  revokeAdminMcpGrant,
} from './api'
import { ADMIN_MCP_TOOLS } from './install'
import { AdminMcpInstallCard } from './install-card'

const CALLS_PAGE_SIZE = 20

function Panel(props: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className='bg-card ring-border flex flex-col gap-3 rounded-2xl p-4 ring-1 sm:p-5'>
      <div>
        <h2 className='text-sm font-semibold sm:text-base'>{props.title}</h2>
        {props.description && (
          <p className='text-muted-foreground mt-0.5 text-xs sm:text-sm'>
            {props.description}
          </p>
        )}
      </div>
      {props.children}
    </section>
  )
}

export function AdminMcpPage() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const [revoking, setRevoking] = useState<AdminMcpGrant | null>(null)

  const grantsQuery = useQuery({
    queryKey: ['admin-mcp', 'grants'],
    queryFn: getAdminMcpGrants,
  })
  const callsQuery = useQuery({
    queryKey: ['admin-mcp', 'calls', page],
    queryFn: () => getAdminMcpCalls(page, CALLS_PAGE_SIZE),
    refetchInterval: 15_000,
  })
  const revoke = useMutation({
    mutationFn: (id: number) => revokeAdminMcpGrant(id),
    onSuccess: (res) => {
      if (!res.success) {
        toast.error(res.message || t('Failed to revoke'))
        return
      }
      toast.success(t('Authorization revoked'))
      setRevoking(null)
      queryClient.invalidateQueries({ queryKey: ['admin-mcp', 'grants'] })
    },
  })

  const grants = grantsQuery.data ?? []
  const calls = callsQuery.data?.items ?? []
  const totalPages = Math.max(
    1,
    Math.ceil((callsQuery.data?.total ?? 0) / CALLS_PAGE_SIZE)
  )

  let grantsContent: React.ReactNode
  if (grantsQuery.isLoading) {
    grantsContent = <Skeleton className='h-16 w-full rounded-xl' />
  } else if (grants.length === 0) {
    grantsContent = (
      <p className='text-muted-foreground text-sm'>
        {t('No app has been authorized yet.')}
      </p>
    )
  } else {
    grantsContent = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('App')}</TableHead>
            <TableHead>{t('User ID')}</TableHead>
            <TableHead>{t('Authorized at')}</TableHead>
            <TableHead>{t('Last used')}</TableHead>
            <TableHead className='w-12' />
          </TableRow>
        </TableHeader>
        <TableBody>
          {grants.map((grant) => (
            <TableRow key={grant.id}>
              <TableCell className='font-medium'>{grant.client_name}</TableCell>
              <TableCell className='tabular-nums'>{grant.user_id}</TableCell>
              <TableCell className='tabular-nums'>
                {formatTimestamp(grant.created_at)}
              </TableCell>
              <TableCell className='tabular-nums'>
                {formatTimestamp(grant.last_used_at)}
              </TableCell>
              <TableCell>
                <Button
                  variant='ghost'
                  size='icon'
                  aria-label={t('Revoke')}
                  onClick={() => setRevoking(grant)}
                >
                  <Trash2 />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    )
  }
  let callsContent: React.ReactNode
  if (callsQuery.isLoading) {
    callsContent = <Skeleton className='h-32 w-full rounded-xl' />
  } else if (calls.length === 0) {
    callsContent = (
      <p className='text-muted-foreground text-sm'>{t('No calls yet.')}</p>
    )
  } else {
    callsContent = (
      <>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Time')}</TableHead>
              <TableHead>{t('Admin')}</TableHead>
              <TableHead>{t('App')}</TableHead>
              <TableHead>{t('Operation')}</TableHead>
              <TableHead>{t('Result')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {calls.map((call) => (
              <TableRow key={call.id}>
                <TableCell className='text-xs whitespace-nowrap tabular-nums'>
                  {formatTimestamp(call.created_at)}
                </TableCell>
                <TableCell className='text-xs'>{call.username}</TableCell>
                <TableCell className='text-xs'>{call.client_name}</TableCell>
                <TableCell className='max-w-md'>
                  <div className='flex flex-col gap-0.5'>
                    <span className='text-xs font-medium'>
                      {call.operation}{' '}
                      <span className='text-muted-foreground font-normal'>
                        · {call.tool}
                      </span>
                    </span>
                    {call.path && (
                      <code className='text-muted-foreground truncate text-xs'>
                        {call.method} {call.path}
                      </code>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge
                    variant={call.success ? 'success' : 'destructive'}
                    title={call.message || undefined}
                  >
                    {call.success ? t('Success') : t('Failed')}
                    {call.status ? ` · ${call.status}` : ''}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {totalPages > 1 && (
          <div className='flex items-center justify-end gap-2 text-xs'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}
            >
              {t('Previous')}
            </Button>
            <span className='text-muted-foreground tabular-nums'>
              {page} / {totalPages}
            </span>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= totalPages}
              onClick={() => setPage((value) => value + 1)}
            >
              {t('Next')}
            </Button>
          </div>
        )}
      </>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>Admin MCP</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-6xl flex-col gap-4'>
          <AdminMcpInstallCard />

          <Panel
            title={t('Tools')}
            description={t(
              'Operations run with your own admin permissions. Every call is recorded below and in the audit log.'
            )}
          >
            <ul className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3'>
              {ADMIN_MCP_TOOLS.map((tool) => (
                <li
                  key={tool.name}
                  className='bg-muted/40 flex flex-col gap-0.5 rounded-xl px-3 py-2'
                >
                  <code className='text-xs font-semibold'>{tool.name}</code>
                  <span className='text-muted-foreground text-xs'>
                    {t(tool.descKey)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel
            title={t('Authorized apps')}
            description={t(
              'Revoking an app stops it at once; it has to sign in again.'
            )}
          >
            {grantsContent}
          </Panel>

          <Panel title={t('Call log')}>{callsContent}</Panel>
        </div>
        {/* SectionPageLayout renders only its slots, so the dialog lives here. */}
        <ConfirmDialog
          open={revoking !== null}
          onOpenChange={(open) => !open && setRevoking(null)}
          title={t('Revoke this authorization?')}
          desc={revoking?.client_name ?? ''}
          destructive
          confirmText={t('Revoke')}
          isLoading={revoke.isPending}
          handleConfirm={() => revoking && revoke.mutate(revoking.id)}
        />
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
