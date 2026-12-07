import type { Table } from '@tanstack/react-table'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTableBulkActions as BulkActionsToolbar } from '@/components/data-table'
import { Mail, Wand2 } from '@/components/icons'
import { Button } from '@/components/ui/button'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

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
  const currentUser = useAuthStore((s) => s.auth.user)
  const canBulkUsers = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
    ADMIN_PERMISSION_ACTIONS.BULK
  )
  const canSendCampaign = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
    ADMIN_PERMISSION_ACTIONS.CAMPAIGN
  )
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
          disabled={!canBulkUsers}
          title={
            !canBulkUsers
              ? t('No permission to perform this action')
              : undefined
          }
          onClick={() => {
            if (!canBulkUsers) return
            setDialogOpen(true)
          }}
          aria-label={t('Bulk action')}
        >
          <Wand2 />
          {t('Bulk action')}
        </Button>
        <Button
          variant='outline'
          size='sm'
          disabled={!canSendCampaign}
          title={
            !canSendCampaign
              ? t('No permission to perform this action')
              : undefined
          }
          onClick={() => {
            if (!canSendCampaign) return
            setEmailOpen(true)
          }}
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
