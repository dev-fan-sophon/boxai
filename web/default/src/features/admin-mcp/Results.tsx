import type { UseQueryResult } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

import { PAGE_SIZE, type Page } from './api'

export function Results<T>(props: {
  query: UseQueryResult<Page<T>>
  page: number
  onPage: (page: number) => void
  children: (items: T[]) => React.ReactNode
}) {
  const { t } = useTranslation()
  const { query, page } = props
  if (query.isError) {
    return (
      <div role='alert' className='flex flex-wrap items-center gap-3 text-sm'>
        {t('Failed to load data')}
        <Button
          size='sm'
          variant='outline'
          loading={query.isFetching}
          onClick={() => query.refetch()}
        >
          {t('Retry')}
        </Button>
      </div>
    )
  }
  if (query.isPending) return <Skeleton className='h-16 w-full rounded-xl' />
  const pages = Math.max(1, Math.ceil(query.data.total / PAGE_SIZE))
  return (
    <>
      {query.data.items?.length ? (
        props.children(query.data.items)
      ) : (
        <p className='text-muted-foreground text-sm'>{t('No results found')}</p>
      )}
      {(pages > 1 || page > 1) && (
        <div className='flex flex-wrap items-center justify-end gap-2 text-xs'>
          <Button
            variant='outline'
            size='sm'
            disabled={page <= 1}
            onClick={() => props.onPage(page - 1)}
          >
            {t('Previous')}
          </Button>
          <span className='text-muted-foreground tabular-nums'>
            {page} / {pages}
          </span>
          <Button
            variant='outline'
            size='sm'
            disabled={page >= pages}
            onClick={() => props.onPage(page + 1)}
          >
            {t('Next')}
          </Button>
        </div>
      )}
    </>
  )
}
