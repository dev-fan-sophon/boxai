import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatTimestamp } from '@/lib/format'

import { type AdminMcpApproval, decideApproval, getAdminMcpPage } from './api'
import { Results } from './Results'

function Approval(props: { request: AdminMcpApproval }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const { request } = props
  const [approve, setApprove] = useState<boolean | null>(null)
  const [expired, setExpired] = useState(
    () => request.expires_at * 1000 <= Date.now()
  )
  useEffect(() => {
    if (expired || request.status !== 'pending') return
    const timer = setTimeout(
      () => setExpired(true),
      request.expires_at * 1000 - Date.now()
    )
    return () => clearTimeout(timer)
  }, [expired, request.status, request.expires_at])
  const decision = useMutation({
    mutationFn: (value: boolean) => decideApproval(request.id, value),
    onSuccess: (_, value) => {
      toast.success(value ? t('Approved') : t('Rejected'))
      setApprove(null)
    },
    onSettled: () =>
      client.invalidateQueries({ queryKey: ['admin-mcp', 'approvals'] }),
  })
  const status =
    request.status === 'pending' && expired ? 'expired' : request.status
  const statuses = {
    pending: t('Pending'),
    approved: t('Approved'),
    rejected: t('Rejected'),
    used: t('Used'),
    expired: t('Expired'),
  }
  const preview = (
    <pre className='bg-muted/50 max-h-52 overflow-auto rounded-lg p-3 text-xs break-all whitespace-pre-wrap'>
      {request.preview}
    </pre>
  )
  const summary = (
    <span className='flex min-w-0 flex-wrap items-center gap-2 text-sm break-all'>
      <strong>{request.client_name}</strong>
      <code>{request.operation}</code>
      <Badge variant={status === 'pending' ? 'warning' : 'secondary'}>
        {statuses[status]}
      </Badge>
    </span>
  )
  const details = (
    <div className='text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs break-all'>
      <span>
        {t('Created at')}: {formatTimestamp(request.created_at)}
      </span>
      <span>
        {t('Expires at')}: {formatTimestamp(request.expires_at)}
      </span>
      <span>ID: {request.id}</span>
    </div>
  )
  if (status !== 'pending') {
    return (
      <details className='rounded-xl border p-3'>
        <summary className='cursor-pointer text-sm'>
          <span className='inline-block max-w-full align-middle'>
            {summary}
          </span>
        </summary>
        <div className='mt-3 grid gap-2'>
          {details}
          {preview}
        </div>
      </details>
    )
  }
  const action = approve ? t('Approve') : t('Reject')
  return (
    <article className='grid min-w-0 gap-2 rounded-xl border p-3'>
      {summary}
      {details}
      {preview}
      <div className='flex flex-wrap justify-end gap-2'>
        <Button size='sm' variant='outline' onClick={() => setApprove(false)}>
          {t('Reject')}
        </Button>
        <Button size='sm' onClick={() => setApprove(true)}>
          {t('Approve')}
        </Button>
      </div>
      <ConfirmDialog
        open={approve !== null}
        onOpenChange={(open) => {
          if (!open && !decision.isPending) setApprove(null)
        }}
        title={action}
        desc={summary}
        confirmText={action}
        isLoading={decision.isPending}
        handleConfirm={() => {
          if (approve !== null) decision.mutate(approve)
        }}
      >
        {details}
        {preview}
      </ConfirmDialog>
    </article>
  )
}

export function Approvals(props: { id?: string }) {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const query = useQuery({
    queryKey: ['admin-mcp', 'approvals', page, props.id],
    queryFn: async () => {
      const result = await getAdminMcpPage(
        'approvals',
        page,
        props.id ? { id: props.id } : undefined
      )
      if (!props.id) return result
      const items = result.items?.filter((item) => item.id === props.id) ?? []
      return { items, total: items.length }
    },
    refetchInterval: 15000,
  })
  return (
    <>
      {props.id && (
        <Button
          className='w-fit'
          variant='outline'
          size='sm'
          render={<Link to='/admin/mcp' search={{}} />}
        >
          {t('View all requests')}
        </Button>
      )}
      <Results query={query} page={page} onPage={setPage}>
        {(items) => (
          <>
            {items
              .filter((item) => item.status === 'pending')
              .map((item) => (
                <Approval key={item.id} request={item} />
              ))}
            {items.some((item) => item.status !== 'pending') && (
              <h3 className='text-muted-foreground text-xs font-medium'>
                {t('History')}
              </h3>
            )}
            {items
              .filter((item) => item.status !== 'pending')
              .map((item) => (
                <Approval key={item.id} request={item} />
              ))}
          </>
        )}
      </Results>
    </>
  )
}
