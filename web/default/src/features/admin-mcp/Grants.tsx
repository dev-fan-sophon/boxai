import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import dayjs from 'dayjs'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { Trash2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatTimestamp } from '@/lib/format'

import {
  type AdminMcpGrant,
  getAdminMcpPage,
  revokeAdminMcpGrant,
  updateGrant,
} from './api'
import { type GrantForm, grantSchema, MAX_PER_MINUTE } from './lib/grant'
import { Results } from './Results'

function useScopeLabels() {
  const { t } = useTranslation()
  return {
    all: t('All'),
    readonly: t('Read only'),
    ebox: 'Ebox',
    channels: t('Channels'),
  }
}

function GrantEditor(props: { grant: AdminMcpGrant; close: () => void }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const scopes = useScopeLabels()
  const { grant } = props
  const form = useForm<GrantForm>({
    resolver: zodResolver(grantSchema),
    defaultValues: {
      scope: grant.scope,
      expires_at: grant.expires_at
        ? dayjs.unix(grant.expires_at).format('YYYY-MM-DDTHH:mm:ss')
        : '',
      max_quota: grant.max_quota,
      per_minute: grant.per_minute,
    },
  })
  const save = useMutation({
    mutationFn: (values: GrantForm) =>
      updateGrant(grant.id, {
        ...values,
        expires_at: values.expires_at ? dayjs(values.expires_at).unix() : 0,
      }),
    onSuccess: () => {
      toast.success(t('Updated successfully'))
      props.close()
      client.invalidateQueries({ queryKey: ['admin-mcp', 'grants'] })
    },
  })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) props.close()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('Edit')} · {grant.client_name}
          </DialogTitle>
          <DialogDescription>
            {t('User ID')}: {grant.user_id} · ID: {grant.id}
          </DialogDescription>
        </DialogHeader>
        <form
          className='grid gap-4 text-sm'
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
        >
          <label className='grid gap-1.5'>
            {t('Scope')}
            <NativeSelect className='w-full' {...form.register('scope')}>
              {Object.entries(scopes).map(([value, label]) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <label className='grid min-w-0 gap-1.5'>
            {t('Expires at')}
            <Input
              className='peer'
              type='datetime-local'
              step={1}
              {...form.register('expires_at')}
              aria-invalid={!!form.formState.errors.expires_at}
            />
            <span className='text-muted-foreground peer-aria-invalid:text-destructive text-xs'>
              {t('Choose a future time or leave blank for no expiration.')}
            </span>
          </label>
          {(['max_quota', 'per_minute'] as const).map((field) => (
            <label key={field} className='grid gap-1.5'>
              {field === 'max_quota'
                ? t('Amount limit (quota units)')
                : t('Requests per minute')}
              <Input
                required
                type='number'
                min={0}
                max={
                  field === 'per_minute'
                    ? MAX_PER_MINUTE
                    : Number.MAX_SAFE_INTEGER
                }
                step={1}
                {...form.register(field, { valueAsNumber: true })}
                aria-invalid={!!form.formState.errors[field]}
              />
              <span className='text-muted-foreground text-xs'>
                {t('0 means unlimited')}
              </span>
            </label>
          ))}
          <DialogFooter>
            <Button
              type='button'
              variant='outline'
              disabled={save.isPending}
              onClick={props.close}
            >
              {t('Cancel')}
            </Button>
            <Button type='submit' loading={save.isPending}>
              {t('Save changes')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function Grants() {
  const { t } = useTranslation()
  const client = useQueryClient()
  const scopes = useScopeLabels()
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState<AdminMcpGrant | null>(null)
  const [revoking, setRevoking] = useState<AdminMcpGrant | null>(null)
  const query = useQuery({
    queryKey: ['admin-mcp', 'grants', page],
    queryFn: () => getAdminMcpPage('grants', page),
  })
  const revoke = useMutation({
    mutationFn: revokeAdminMcpGrant,
    onSuccess: () => {
      toast.success(t('Authorization revoked'))
      setRevoking(null)
      if (page > 1 && query.data?.items.length === 1) setPage(page - 1)
      client.invalidateQueries({ queryKey: ['admin-mcp', 'grants'] })
    },
  })
  return (
    <>
      <Results query={query} page={page} onPage={setPage}>
        {(items) =>
          items.map((grant) => (
            <article
              key={grant.id}
              className='grid gap-3 rounded-xl border p-3 text-sm'
            >
              <div className='flex flex-wrap items-center justify-between gap-2'>
                <div className='min-w-0 break-all'>
                  <strong>{grant.client_name}</strong> · {t('User ID')}:{' '}
                  {grant.user_id} · ID: {grant.id}
                  <div className='text-muted-foreground mt-1 flex flex-wrap gap-x-4 text-xs'>
                    <span>
                      {t('Authorized at')}: {formatTimestamp(grant.created_at)}
                    </span>
                    <span>
                      {t('Last used')}:{' '}
                      {grant.last_used_at
                        ? formatTimestamp(grant.last_used_at)
                        : '—'}
                    </span>
                  </div>
                </div>
                <div className='flex flex-wrap gap-2'>
                  <Button
                    variant='outline'
                    size='sm'
                    onClick={() => setEditing(grant)}
                  >
                    {t('Edit')}
                  </Button>
                  <Button
                    variant='ghost'
                    size='sm'
                    onClick={() => setRevoking(grant)}
                  >
                    <Trash2 aria-hidden='true' data-icon='inline-start' />
                    {t('Revoke')}
                  </Button>
                </div>
              </div>
              <dl className='grid grid-cols-2 gap-3 lg:grid-cols-4'>
                {[
                  [t('Scope'), scopes[grant.scope]],
                  [
                    t('Expires at'),
                    grant.expires_at
                      ? formatTimestamp(grant.expires_at)
                      : t('Never expires'),
                  ],
                  [
                    t('Amount limit (quota units)'),
                    grant.max_quota || t('Unlimited'),
                  ],
                  [
                    t('Requests per minute'),
                    grant.per_minute || t('Unlimited'),
                  ],
                ].map(([label, value]) => (
                  <div key={label} className='min-w-0'>
                    <dt className='text-muted-foreground text-xs'>{label}</dt>
                    <dd className='tabular-nums'>{value}</dd>
                  </div>
                ))}
              </dl>
            </article>
          ))
        }
      </Results>
      {editing && (
        <GrantEditor grant={editing} close={() => setEditing(null)} />
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(open) => {
          if (!open && !revoke.isPending) setRevoking(null)
        }}
        title={t('Revoke this authorization?')}
        desc={
          revoking
            ? `${revoking.client_name} · ${t('User ID')}: ${revoking.user_id} · ID: ${revoking.id}`
            : ''
        }
        destructive
        confirmText={t('Revoke')}
        isLoading={revoke.isPending}
        handleConfirm={() => revoking && revoke.mutate(revoking.id)}
      />
    </>
  )
}
