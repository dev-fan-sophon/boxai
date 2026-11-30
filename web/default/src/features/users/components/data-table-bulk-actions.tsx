import type { Table } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableBulkActions as BulkActionsToolbar } from '@/components/data-table'
import { Mail, Wand2 } from '@/components/icons'
import { Button } from '@/components/ui/button'

import type { AdminUserRow } from '../types'
import { BulkActionsDialog } from './ops/bulk-actions-dialog'
import { CampaignDialog } from './ops/campaign-dialog'
import { useUsers } from './users-provider'

interface DataTableBulkActionsProps {
  table: Table<AdminUserRow>
}

export function DataTableBulkActions({ table }: DataTableBulkActionsProps) {
  const { t } = useTranslation()
  const { triggerRefresh } = useUsers()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [emailOpen, setEmailOpen] = useState(false)

  const selectedIds = table
    .getFilteredSelectedRowModel()
    .rows.map((row) => row.original.id)

  return (
    <>
      <BulkActionsToolbar table={table} entityName='user'>
        <Button
          variant='outline'
          size='sm'
          onClick={() => setDialogOpen(true)}
          aria-label={t('Bulk action')}
        >
          <Wand2 />
          {t('Bulk action')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          onClick={() => setEmailOpen(true)}
          aria-label={t('Send email')}
        >
          <Mail />
          {t('Send email')}
        </Button>
      </BulkActionsToolbar>
      <CampaignDialog
        open={emailOpen}
        onOpenChange={setEmailOpen}
        userIds={selectedIds}
        onSent={() => table.resetRowSelection()}
      />
      <BulkActionsDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        userIds={selectedIds}
        onApplied={() => {
          table.resetRowSelection()
          triggerRefresh()
        }}
      />
    </>
  )
}
