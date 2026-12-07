import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  Ban,
  Mail,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2,
  Users,
} from '@/components/icons'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PanelWrapper } from '@/features/dashboard/components/ui/panel-wrapper'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatNumber, formatTimestamp } from '@/lib/format'
import { useAuthStore } from '@/stores/auth-store'

import {
  cancelUserCampaign,
  deleteUserSegment,
  listUserCampaigns,
  listUserSegments,
  resumeUserCampaign,
} from '../../api'
import { ERROR_MESSAGES } from '../../constants'
import { CAMPAIGN_STATUS_META } from '../../lib/email'
import type { UserCampaign, UserSegment } from '../../types'
import { CampaignDialog } from './campaign-dialog'
import { CampaignRecipientsSheet } from './campaign-recipients-sheet'
import { EmailSuppressionsPanel } from './email-suppressions-panel'
import { EmailTemplatesPanel } from './email-templates-panel'
import { SegmentDialog } from './segment-dialog'

const CANCELLABLE = new Set(['scheduled', 'running', 'paused'])

export function SegmentsPanel() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((s) => s.auth.user)
  const canSendCampaign = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.USER_OPERATIONS,
    ADMIN_PERMISSION_ACTIONS.CAMPAIGN
  )
  const [editorOpen, setEditorOpen] = useState(false)
  const [campaignOpen, setCampaignOpen] = useState(false)
  const [activeSegment, setActiveSegment] = useState<UserSegment | undefined>()
  const [pendingDelete, setPendingDelete] = useState<UserSegment | undefined>()
  const [pendingCancel, setPendingCancel] = useState<UserCampaign>()
  const [inspected, setInspected] = useState<UserCampaign>()

  const segmentsQuery = useQuery({
    queryKey: ['user-ops', 'segments'],
    queryFn: listUserSegments,
    select: (res) => (res.success ? (res.data ?? []) : []),
  })
  const campaignsQuery = useQuery({
    queryKey: ['user-ops', 'campaigns'],
    queryFn: listUserCampaigns,
    select: (res) => (res.success ? (res.data ?? []) : []),
    refetchInterval: 10_000,
  })
  const refreshCampaigns = () =>
    void queryClient.invalidateQueries({ queryKey: ['user-ops', 'campaigns'] })

  const cancelMutation = useMutation({
    mutationFn: (id: number) => cancelUserCampaign(id),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Campaign cancelled'))
      refreshCampaigns()
    },
  })
  const resumeMutation = useMutation({
    mutationFn: (id: number) => resumeUserCampaign(id),
    onSuccess: (result) => {
      if (!result.success) return
      toast.success(t('Campaign resumed'))
      refreshCampaigns()
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteUserSegment(id),
    onSuccess: (result) => {
      if (!result.success) {
        toast.error(result.message || t(ERROR_MESSAGES.UNEXPECTED))
        return
      }
      toast.success(t('Segment deleted'))
      void queryClient.invalidateQueries({ queryKey: ['user-ops', 'segments'] })
    },
    onError: () => toast.error(t(ERROR_MESSAGES.UNEXPECTED)),
  })

  const segments = segmentsQuery.data ?? []
  const campaigns = campaignsQuery.data ?? []

  return (
    <div className='space-y-3'>
      <PanelWrapper
        title={t('Saved segments')}
        description={t('Reusable audiences for bulk actions and campaigns')}
        loading={segmentsQuery.isLoading}
        empty={!segmentsQuery.isLoading && segments.length === 0}
        emptyMessage={t('No segments yet. Create one to get started.')}
        height='h-48'
        headerActions={
          <Button
            size='sm'
            onClick={() => {
              setActiveSegment(undefined)
              setEditorOpen(true)
            }}
          >
            <Plus />
            {t('New segment')}
          </Button>
        }
      >
        <div className='grid gap-2 sm:grid-cols-2 xl:grid-cols-3'>
          {segments.map((segment) => (
            <div
              key={segment.id}
              className='ring-border flex flex-col gap-2 rounded-lg p-3 ring-1'
            >
              <div className='flex items-start justify-between gap-2'>
                <div className='min-w-0'>
                  <div className='truncate text-sm font-medium'>
                    {segment.name}
                  </div>
                  {segment.description && (
                    <div className='text-muted-foreground truncate text-xs'>
                      {segment.description}
                    </div>
                  )}
                </div>
                <Badge variant='secondary' className='shrink-0 font-mono'>
                  <Users className='size-3' />
                  {formatNumber(segment.cached_count)}
                </Badge>
              </div>
              <div className='text-muted-foreground text-2xs'>
                {segment.refreshed_at
                  ? t('Refreshed {{time}}', {
                      time: formatTimestamp(segment.refreshed_at),
                    })
                  : t('Never refreshed')}
              </div>
              <div className='flex flex-wrap gap-1.5'>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => {
                    setActiveSegment(segment)
                    setEditorOpen(true)
                  }}
                >
                  <Pencil />
                  {t('Edit')}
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
                    setActiveSegment(segment)
                    setCampaignOpen(true)
                  }}
                >
                  <Send />
                  {t('Send')}
                </Button>
                <Button
                  variant='ghost'
                  size='sm'
                  onClick={() => setPendingDelete(segment)}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))}
        </div>
      </PanelWrapper>

      <PanelWrapper
        title={t('Campaign history')}
        description={t('Delivery results of past outreach runs')}
        loading={campaignsQuery.isLoading}
        empty={!campaignsQuery.isLoading && campaigns.length === 0}
        emptyMessage={t('No campaigns sent yet.')}
        height='h-48'
        contentClassName='max-h-96 overflow-auto'
      >
        <table className='w-full text-xs'>
          <thead className='text-muted-foreground'>
            <tr>
              <th className='pb-2 text-left font-medium'>{t('Campaign')}</th>
              <th className='pb-2 text-left font-medium'>{t('Status')}</th>
              <th className='pb-2 text-right font-medium'>{t('Targets')}</th>
              <th className='pb-2 text-right font-medium'>{t('Delivered')}</th>
              <th className='pb-2 text-right font-medium'>{t('Failed')}</th>
              <th className='pb-2 text-right font-medium'>{t('Skipped')}</th>
              <th className='pb-2 text-right font-medium'>{t('Send time')}</th>
              <th className='pb-2' />
            </tr>
          </thead>
          <tbody>
            {campaigns.map((campaign) => {
              const meta = CAMPAIGN_STATUS_META[campaign.status]
              const isEmail = campaign.type === 'email'
              return (
                <tr key={campaign.id}>
                  <td className='max-w-56 py-1.5'>
                    <button
                      type='button'
                      disabled={!isEmail}
                      className='flex max-w-full items-center gap-1.5 text-left hover:underline disabled:no-underline'
                      onClick={() => setInspected(campaign)}
                    >
                      <Mail className='text-muted-foreground size-3.5 shrink-0' />
                      <span className='truncate'>{campaign.name}</span>
                    </button>
                    {campaign.message && (
                      <div
                        className='text-muted-foreground truncate'
                        title={campaign.message}
                      >
                        {campaign.message}
                      </div>
                    )}
                  </td>
                  <td className='py-1.5'>
                    <Badge variant={meta?.variant ?? 'outline'}>
                      {meta ? t(meta.labelKey) : campaign.status}
                    </Badge>
                  </td>
                  <td className='py-1.5 text-right tabular-nums'>
                    {formatNumber(campaign.target_count)}
                  </td>
                  <td className='py-1.5 text-right tabular-nums'>
                    {formatNumber(campaign.success_count)}
                  </td>
                  <td className='py-1.5 text-right tabular-nums'>
                    {formatNumber(campaign.failed_count)}
                  </td>
                  <td className='py-1.5 text-right tabular-nums'>
                    {formatNumber(campaign.skipped_count ?? 0)}
                  </td>
                  <td className='py-1.5 text-right whitespace-nowrap'>
                    {formatTimestamp(
                      campaign.scheduled_at || campaign.created_at
                    )}
                  </td>
                  <td className='py-1.5 text-right whitespace-nowrap'>
                    {campaign.status === 'paused' && (
                      <Button
                        variant='ghost'
                        size='icon-xs'
                        aria-label={t('Resume campaign')}
                        title={
                          canSendCampaign
                            ? t('Resume campaign')
                            : t('No permission to perform this action')
                        }
                        disabled={resumeMutation.isPending || !canSendCampaign}
                        onClick={() => {
                          if (!canSendCampaign) return
                          resumeMutation.mutate(campaign.id)
                        }}
                      >
                        <Play />
                      </Button>
                    )}
                    {CANCELLABLE.has(campaign.status) && (
                      <Button
                        variant='ghost'
                        size='icon-xs'
                        aria-label={t('Cancel campaign')}
                        title={
                          canSendCampaign
                            ? t('Cancel campaign')
                            : t('No permission to perform this action')
                        }
                        disabled={!canSendCampaign}
                        onClick={() => {
                          if (!canSendCampaign) return
                          setPendingCancel(campaign)
                        }}
                      >
                        <Ban />
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </PanelWrapper>

      <EmailTemplatesPanel />
      <EmailSuppressionsPanel />

      <SegmentDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        segment={activeSegment}
        onSaved={() => {
          void queryClient.invalidateQueries({
            queryKey: ['user-ops', 'segments'],
          })
        }}
      />
      <CampaignDialog
        open={campaignOpen}
        onOpenChange={setCampaignOpen}
        segment={activeSegment}
        onSent={refreshCampaigns}
      />
      <CampaignRecipientsSheet
        campaign={inspected}
        onOpenChange={(open) => {
          if (!open) setInspected(undefined)
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingCancel)}
        onOpenChange={(open) => {
          if (!open) setPendingCancel(undefined)
        }}
        title={t('Cancel campaign')}
        desc={t(
          'Recipients who have not received the email yet will be skipped. This cannot be undone.'
        )}
        destructive
        handleConfirm={() => {
          if (pendingCancel) cancelMutation.mutate(pendingCancel.id)
          setPendingCancel(undefined)
        }}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(undefined)
        }}
        title={t('Delete segment')}
        desc={t(
          'This removes the saved audience definition. Users are not affected.'
        )}
        destructive
        handleConfirm={() => {
          if (pendingDelete) deleteMutation.mutate(pendingDelete.id)
          setPendingDelete(undefined)
        }}
      />
    </div>
  )
}
