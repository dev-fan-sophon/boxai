import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { History, Loader2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { formatTimestampToDate } from '@/lib/format'

import {
  listRouteGroupRevisions,
  rollbackRouteGroup,
  routeGroupQueryKeys,
} from '../api'
import type { RouteGroup } from '../types'

type RouteRevisionsProps = {
  group: RouteGroup
}

/** Saved versions of a route group; restoring one saves it as a new revision. */
export function RouteRevisions(props: RouteRevisionsProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const groupId = props.group.id
  const revisions = useQuery({
    queryKey: routeGroupQueryKeys.revisions(groupId),
    queryFn: () => listRouteGroupRevisions(groupId),
    enabled: groupId > 0,
  })
  const rollback = useMutation({
    mutationFn: (revision: number) => rollbackRouteGroup(groupId, revision),
    onSuccess: () => {
      toast.success(t('Route group restored'))
      queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
    },
    onError: (error) => toast.error(error.message),
  })

  return (
    <div>
      {revisions.isLoading && (
        <div className='flex justify-center py-6'>
          <Loader2 className='text-muted-foreground h-5 w-5 animate-spin' />
        </div>
      )}
      <ul className='divide-y rounded-lg border px-3'>
        {(revisions.data ?? []).map((revision) => (
          <li
            key={revision.id}
            className='flex items-center justify-between gap-3 py-2 text-sm'
          >
            <span>
              {t('Revision {{n}}', { n: revision.revision })}
              <span className='text-muted-foreground ml-2 text-xs'>
                {formatTimestampToDate(revision.created_at)}
              </span>
            </span>
            {revision.revision === props.group.revision ? (
              <span className='text-muted-foreground text-xs'>
                {t('Current')}
              </span>
            ) : (
              <Button
                variant='outline'
                size='sm'
                disabled={rollback.isPending}
                onClick={() => rollback.mutate(revision.revision)}
              >
                <History className='mr-1 h-4 w-4' />
                {t('Restore')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
