import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { StaticDataTable } from '@/components/data-table'
import { History, Pencil, Plus, Trash2 } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { formatTimestampToDate } from '@/lib/format'

import { deleteRouteGroup, listRouteGroups, routeGroupQueryKeys } from './api'
import { RouteGroupEditor } from './components/route-group-editor'
import { RouteGroupRevisionsDialog } from './components/route-group-revisions-dialog'
import type { RouteGroup } from './types'

type EditorState = { group: RouteGroup | null } | null

export function RouteGroups() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [editor, setEditor] = useState<EditorState>(null)
  const [history, setHistory] = useState<RouteGroup | null>(null)
  const [deleting, setDeleting] = useState<RouteGroup | null>(null)
  const groups = useQuery({
    queryKey: routeGroupQueryKeys.list(),
    queryFn: listRouteGroups,
  })
  const remove = useMutation({
    mutationFn: (id: number) => deleteRouteGroup(id),
    onSuccess: () => {
      toast.success(t('Route group deleted'))
      queryClient.invalidateQueries({ queryKey: routeGroupQueryKeys.all })
      setDeleting(null)
    },
    onError: (error) => toast.error(error.message),
  })

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Route groups')}</SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          <Button size='sm' onClick={() => setEditor({ group: null })}>
            <Plus className='mr-1 h-4 w-4' />
            {t('New route group')}
          </Button>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <p className='text-muted-foreground mb-4 text-sm'>
            {t(
              'A route group sends its models through ordered tiers of channels. Models without a route group keep using channel priority.'
            )}
          </p>
          <StaticDataTable
            data={groups.data ?? []}
            getRowKey={(group) => group.id}
            columns={[
              {
                id: 'name',
                header: t('Name'),
                cellClassName: 'font-medium',
                cell: (group) => group.name,
              },
              {
                id: 'models',
                header: t('Models'),
                cellClassName: 'max-w-xs truncate text-sm',
                cell: (group) => group.models.join(', '),
              },
              {
                id: 'tiers',
                header: t('Tiers'),
                cell: (group) =>
                  group.tiers
                    .map((tier) =>
                      tier.members.map((m) => `#${m.channel_id}`).join(' ')
                    )
                    .join(' → '),
              },
              {
                id: 'status',
                header: t('Status'),
                cell: (group) => (
                  <StatusBadge
                    label={group.enabled ? t('Enabled') : t('Disabled')}
                    variant={group.enabled ? 'success' : 'neutral'}
                    size='sm'
                    showDot
                    copyable={false}
                  />
                ),
              },
              {
                id: 'revision',
                header: t('Revision'),
                cellClassName: 'text-muted-foreground text-sm',
                cell: (group) =>
                  `r${group.revision} · ${formatTimestampToDate(group.updated_at)}`,
              },
              {
                id: 'actions',
                header: t('Actions'),
                className: 'text-right',
                cell: (group) => (
                  <div className='flex justify-end gap-1'>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Edit')}
                      onClick={() => setEditor({ group })}
                    >
                      <Pencil className='h-4 w-4' />
                    </Button>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Revision history')}
                      onClick={() => setHistory(group)}
                    >
                      <History className='h-4 w-4' />
                    </Button>
                    <Button
                      variant='ghost'
                      size='sm'
                      aria-label={t('Delete')}
                      onClick={() => setDeleting(group)}
                    >
                      <Trash2 className='h-4 w-4' />
                    </Button>
                  </div>
                ),
              },
            ]}
          />
          {!groups.isLoading && (groups.data ?? []).length === 0 && (
            <p className='text-muted-foreground py-8 text-center text-sm'>
              {t('No route groups yet')}
            </p>
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {/* SectionPageLayout renders only its slots, so dialogs live beside it. */}
      {editor && (
        <RouteGroupEditor
          group={editor.group}
          onClose={() => setEditor(null)}
        />
      )}
      <RouteGroupRevisionsDialog
        group={history}
        onOpenChange={(open) => !open && setHistory(null)}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('Delete route group')}
        desc={t('Its models go back to channel priority routing immediately.')}
        destructive
        isLoading={remove.isPending}
        handleConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </>
  )
}
