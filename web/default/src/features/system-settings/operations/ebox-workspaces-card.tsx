import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { api } from '@/lib/api'
import { formatQuota, parseQuotaFromDollars } from '@/lib/format'

type AdminWorkspace = {
  id: number
  name: string
  short_name: string
  status: number
  members: number
  quota: number
  used_quota: number
  created_at: number
}

type WorkspacePage = { items: AdminWorkspace[] | null; total: number }

const ACTIVE = 1
const DISABLED = 2

/** Ebox teams, for disabling one that breaks the rules or stops paying. */
export function EboxWorkspacesCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [amounts, setAmounts] = useState<Record<number, string>>({})

  const workspaces = useQuery({
    queryKey: ['admin', 'ebox-workspaces', keyword],
    queryFn: async () => {
      const response = await api.get('/api/workspace-admin/workspaces', {
        params: { keyword, p: 1, page_size: 100 },
      })
      if (!response.data.success) throw new Error(response.data.message)
      return response.data.data as WorkspacePage
    },
  })

  const setStatus = useMutation({
    mutationFn: async (input: { id: number; status: number }) => {
      const response = await api.put(
        `/api/workspace-admin/workspaces/${input.id}/status`,
        { status: input.status }
      )
      if (!response.data.success) throw new Error(response.data.message)
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ['admin', 'ebox-workspaces'],
      }),
    onError: (error: Error) => toast.error(error.message),
  })

  const topUp = useMutation({
    mutationFn: async (input: { id: number; quota: number }) => {
      const response = await api.post(
        `/api/workspace-admin/workspaces/${input.id}/quota`,
        { quota: input.quota, note: 'admin console' }
      )
      if (!response.data.success) throw new Error(response.data.message)
    },
    onSuccess: (_, input) => {
      setAmounts((current) => ({ ...current, [input.id]: '' }))
      toast.success(t('Team balance updated'))
      return queryClient.invalidateQueries({
        queryKey: ['admin', 'ebox-workspaces'],
      })
    },
    onError: (error: Error) => toast.error(error.message),
  })

  const rows = (workspaces.data?.items ?? []).filter(
    (workspace) => workspace.status !== 3
  )

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Ebox workspaces')}</CardTitle>
        <CardDescription>
          {t(
            'Each workspace is one team. Disabling a workspace keeps its members but stops them from using Ebox and from inviting anyone.'
          )}{' '}
          {t(
            'A team pays for its members’ Ebox use from its balance. Enter a negative amount to correct a balance.'
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className='grid gap-3'>
        <Input
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder={t('Search by name or short name')}
          className='max-w-xs'
        />
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Name')}</TableHead>
              <TableHead>{t('Short name')}</TableHead>
              <TableHead className='text-right'>{t('Members')}</TableHead>
              <TableHead className='text-right'>{t('Team balance')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead>{t('Top up')}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className='text-muted-foreground text-center'
                >
                  {workspaces.isLoading
                    ? t('Loading...')
                    : t('No workspaces yet')}
                </TableCell>
              </TableRow>
            )}
            {rows.map((workspace) => (
              <TableRow key={workspace.id}>
                <TableCell>{workspace.name}</TableCell>
                <TableCell className='font-mono text-xs'>
                  {workspace.short_name}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {workspace.members}
                </TableCell>
                <TableCell className='text-right tabular-nums'>
                  {formatQuota(workspace.quota)}
                  <div className='text-muted-foreground text-xs'>
                    {t('Spent {{amount}}', {
                      amount: formatQuota(workspace.used_quota),
                    })}
                  </div>
                </TableCell>
                <TableCell>
                  {workspace.status === ACTIVE ? (
                    <Badge variant='secondary'>{t('Active')}</Badge>
                  ) : (
                    <Badge variant='destructive'>{t('Disabled')}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  <form
                    className='flex items-center gap-2'
                    onSubmit={(event) => {
                      event.preventDefault()
                      const quota = parseQuotaFromDollars(
                        Number(amounts[workspace.id])
                      )
                      if (quota === 0) return
                      topUp.mutate({ id: workspace.id, quota })
                    }}
                  >
                    <Input
                      className='h-8 w-24'
                      inputMode='decimal'
                      aria-label={t('Top up amount')}
                      placeholder={t('Amount')}
                      value={amounts[workspace.id] ?? ''}
                      onChange={(event) =>
                        setAmounts((current) => ({
                          ...current,
                          [workspace.id]: event.target.value,
                        }))
                      }
                    />
                    <Button
                      type='submit'
                      size='sm'
                      variant='outline'
                      disabled={topUp.isPending || !amounts[workspace.id]}
                    >
                      {t('Add')}
                    </Button>
                  </form>
                </TableCell>
                <TableCell className='text-right'>
                  <Button
                    size='sm'
                    variant='outline'
                    disabled={setStatus.isPending}
                    onClick={() =>
                      setStatus.mutate({
                        id: workspace.id,
                        status: workspace.status === ACTIVE ? DISABLED : ACTIVE,
                      })
                    }
                  >
                    {workspace.status === ACTIVE ? t('Disable') : t('Enable')}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
