import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { formatTimestamp } from '@/lib/format'

import { type CallFilters, getAdminMcpPage } from './api'
import { Results } from './Results'

export function CallLog() {
  const { t } = useTranslation()
  const [page, setPage] = useState(1)
  const [filters, setFilters] = useState<CallFilters>()
  const form = useForm<CallFilters>()
  const query = useQuery({
    queryKey: ['admin-mcp', 'calls', page, filters],
    queryFn: () => getAdminMcpPage('calls', page, filters),
    refetchInterval: 15000,
  })
  return (
    <>
      <form
        className='grid gap-2 md:grid-cols-[repeat(3,minmax(0,1fr))_auto]'
        onSubmit={form.handleSubmit((values) => {
          setFilters({
            operation: values.operation.trim(),
            client_name: values.client_name.trim(),
            username: values.username.trim(),
          })
          setPage(1)
        })}
      >
        <Input
          {...form.register('operation')}
          placeholder={t('Operation')}
          aria-label={t('Operation')}
        />
        <Input
          {...form.register('client_name')}
          placeholder={t('App')}
          aria-label={t('App')}
        />
        <Input
          {...form.register('username')}
          placeholder={t('Admin')}
          aria-label={t('Admin')}
        />
        <div className='flex flex-wrap gap-2'>
          <Button type='submit'>{t('Filter')}</Button>
          <Button
            type='button'
            variant='outline'
            onClick={() => {
              form.reset()
              setFilters(undefined)
              setPage(1)
            }}
          >
            {t('Reset')}
          </Button>
        </div>
      </form>
      <Results query={query} page={page} onPage={setPage}>
        {(calls) => (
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
                  <TableCell>{formatTimestamp(call.created_at)}</TableCell>
                  <TableCell
                    className='max-w-40 truncate'
                    title={call.username}
                  >
                    {call.username}
                  </TableCell>
                  <TableCell
                    className='max-w-40 truncate'
                    title={call.client_name}
                  >
                    {call.client_name}
                  </TableCell>
                  <TableCell className='max-w-md'>
                    <div className='flex min-w-0 flex-col gap-0.5'>
                      <span className='font-medium break-all whitespace-normal'>
                        {call.operation}{' '}
                        <span className='text-muted-foreground font-normal'>
                          · {call.tool}
                        </span>
                      </span>
                      {call.path && (
                        <code
                          className='text-muted-foreground truncate'
                          title={`${call.method} ${call.path}`}
                        >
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
        )}
      </Results>
    </>
  )
}
