import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '@/components/confirm-dialog'
import {
  Copy,
  MoreHorizontal,
  Power,
  Search,
  TestTube,
  Trash2,
} from '@/components/icons'
import { DetailPane, DetailSection } from '@/components/master-detail'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { MonitorWindowName } from '@/features/monitor/types'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { useAuthStore } from '@/stores/auth-store'

import { CHANNEL_STATUS_CONFIG, MODEL_FETCHABLE_TYPES } from '../../constants'
import {
  channelsQueryKeys,
  handleDeleteChannel,
  handleToggleChannelStatus,
  isChannelEnabled,
} from '../../lib'
import type { ChannelRouteMembership } from '../../lib/channel-routes'
import { getChannelTypeLabel } from '../../lib/channel-utils'
import type { Channel } from '../../types'
import { CopyChannelDialog } from '../dialogs/copy-channel-dialog'
import { ChannelEditor } from '../drawers/channel-editor'
import { ChannelTypeLogo } from '../drawers/channel-editor-shared'
import { SavedChannelModelsDialog } from '../saved-channel-models-dialog'
import { ChannelKeysSection } from './channel-keys-section'
import { ChannelOverviewSection } from './channel-overview-section'
import { ChannelRoutesSection } from './channel-routes-section'

/** The full controls of one saved channel, in stacked sections. */
export function ChannelDetail(props: {
  channel: Channel
  routes: ChannelRouteMembership[]
  onSelect: (id: number | undefined) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const channel = props.channel
  const currentUser = useAuthStore((s) => s.auth.user)
  const canOperate = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.OPERATE
  )
  const canEditSensitive = hasPermission(
    currentUser,
    ADMIN_PERMISSION_RESOURCES.CHANNEL,
    ADMIN_PERMISSION_ACTIONS.SENSITIVE_WRITE
  )
  const [window, setWindow] = useState<MonitorWindowName>('24h')
  const [modelsMode, setModelsMode] = useState<'test' | 'discover' | null>(null)
  const [copyOpen, setCopyOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const enabled = isChannelEnabled(channel)
  const statusConfig =
    CHANNEL_STATUS_CONFIG[channel.status as keyof typeof CHANNEL_STATUS_CONFIG]

  const toggle = async () => {
    setToggling(true)
    try {
      await handleToggleChannelStatus(channel.id, channel.status, queryClient)
    } finally {
      setToggling(false)
    }
  }

  const jumpToKeys = () =>
    document
      .querySelector<HTMLElement>('[data-section="keys"]')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  const header = (
    <div className='flex flex-wrap items-center justify-between gap-3'>
      <div className='flex min-w-0 items-center gap-3'>
        <ChannelTypeLogo type={channel.type} size={28} />
        <div className='min-w-0'>
          <div className='flex min-w-0 flex-wrap items-center gap-2'>
            <h2 className='truncate text-lg font-semibold'>{channel.name}</h2>
            <span className='text-muted-foreground font-mono text-sm'>
              #{channel.id}
            </span>
            {statusConfig && (
              <StatusBadge
                label={t(statusConfig.label)}
                variant={statusConfig.variant}
                size='sm'
                showDot
                copyable={false}
              />
            )}
          </div>
          <p className='text-muted-foreground truncate text-xs'>
            {t(getChannelTypeLabel(channel.type))}
            {channel.group ? ` · ${channel.group}` : ''}
          </p>
        </div>
      </div>
      <div className='flex items-center gap-2'>
        <Button
          variant='outline'
          size='sm'
          disabled={!canOperate}
          onClick={() => setModelsMode('test')}
        >
          <TestTube data-icon='inline-start' />
          {t('Test Models')}
        </Button>
        <Button
          variant={enabled ? 'outline' : 'default'}
          size='sm'
          disabled={!canOperate || toggling}
          onClick={toggle}
        >
          <Power data-icon='inline-start' />
          {enabled ? t('Disable') : t('Enable')}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant='outline' size='icon-sm' />}
            aria-label={t('More actions')}
          >
            <MoreHorizontal className='size-4' aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align='end' className='w-48'>
            {MODEL_FETCHABLE_TYPES.has(channel.type) && (
              <DropdownMenuItem
                disabled={!canOperate}
                onClick={() => setModelsMode('discover')}
              >
                {t('Discover Models')}
                <DropdownMenuShortcut>
                  <Search size={16} />
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              disabled={!canEditSensitive}
              onClick={() => setCopyOpen(true)}
            >
              {t('Copy Channel')}
              <DropdownMenuShortcut>
                <Copy size={16} />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={!canEditSensitive}
              className='text-destructive focus:text-destructive'
              onClick={() => setDeleteOpen(true)}
            >
              {t('Delete')}
              <DropdownMenuShortcut>
                <Trash2 size={16} />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )

  return (
    <>
      <DetailPane
        header={header}
        sections={[
          { id: 'overview', title: t('Overview') },
          { id: 'keys', title: t('Keys') },
          {
            id: 'routes',
            title: `${t('Model routes')} ${props.routes.length}`,
          },
          { id: 'config', title: t('Configuration') },
        ]}
      >
        <DetailSection id='overview' title={t('Overview')}>
          <ChannelOverviewSection
            channel={channel}
            window={window}
            onWindowChange={setWindow}
          />
        </DetailSection>
        <DetailSection
          id='keys'
          title={t('Keys')}
          description={t(
            'Turn keys on or off, see how each one is doing, and add new ones.'
          )}
        >
          <ChannelKeysSection channel={channel} />
        </DetailSection>
        <DetailSection
          id='routes'
          title={t('Model routes')}
          description={t(
            'Disabling or deleting this channel affects these models.'
          )}
        >
          <ChannelRoutesSection memberships={props.routes} enabled={enabled} />
        </DetailSection>
        <DetailSection id='config' title={t('Configuration')}>
          <ChannelEditor
            key={channel.id}
            currentRow={channel}
            onSaved={() =>
              queryClient.invalidateQueries({
                queryKey: channelsQueryKeys.all,
              })
            }
            onManageKeys={jumpToKeys}
          />
        </DetailSection>
      </DetailPane>

      <SavedChannelModelsDialog
        channel={channel}
        open={modelsMode !== null}
        autoDiscover={modelsMode === 'discover'}
        onOpenChange={(open) => !open && setModelsMode(null)}
      />
      <CopyChannelDialog
        channel={channel}
        open={copyOpen}
        onOpenChange={setCopyOpen}
        onCopied={(id) => id > 0 && props.onSelect(id)}
      />
      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title={t('Delete Channel')}
        desc={
          props.routes.length > 0
            ? t(
                'This channel is in {{count}} model routes: {{models}}. Deleting it removes it from them.',
                {
                  count: props.routes.length,
                  models: props.routes
                    .slice(0, 8)
                    .map((route) => route.model)
                    .join(', '),
                }
              )
            : t('Are you sure you want to delete this channel?')
        }
        destructive
        confirmText={t('Delete')}
        handleConfirm={async () => {
          await handleDeleteChannel(channel.id, queryClient, () =>
            props.onSelect(undefined)
          )
          setDeleteOpen(false)
        }}
      />
    </>
  )
}
