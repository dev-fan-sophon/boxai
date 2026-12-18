import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

import { useUpdateOption } from '../hooks/use-update-option'
import type { OperationsSettings } from '../types'

/**
 * Who may open Ebox at /ebox/, and the Ebox workspaces. Administrators
 * always may; members of an active workspace may too.
 */
export function AgentSettingsSection(props: {
  defaultValues: OperationsSettings
}) {
  const { t } = useTranslation()
  const updateOption = useUpdateOption()
  const [openToAll, setOpenToAll] = useState(
    props.defaultValues['agent.open_to_all']
  )
  const [allowedUserIds, setAllowedUserIds] = useState(
    props.defaultValues['agent.allowed_user_ids']
  )

  const save = () =>
    updateOption.mutateAsync([
      { key: 'agent.allowed_user_ids', value: allowedUserIds.trim() },
      { key: 'agent.open_to_all', value: openToAll },
    ])

  return (
    <div className='flex flex-col gap-4'>
      <Card>
        <CardHeader>
          <CardTitle>{t('Ebox access')}</CardTitle>
          <CardDescription>
            {t(
              'Administrators and members of an active workspace can always use Ebox. Other users need to be on the allowlist to use it or create a workspace.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='grid gap-4'>
          <div className='flex items-center justify-between gap-4'>
            <Label htmlFor='agent-open-to-all'>{t('Open to all users')}</Label>
            <Switch
              id='agent-open-to-all'
              checked={openToAll}
              onCheckedChange={setOpenToAll}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='agent-allowed-users'>{t('Allowed user IDs')}</Label>
            <Textarea
              id='agent-allowed-users'
              value={allowedUserIds}
              onChange={(event) => setAllowedUserIds(event.target.value)}
              placeholder='3, 20, 28'
              rows={4}
              disabled={openToAll}
            />
            <p className='text-muted-foreground text-sm'>
              {t('Separate IDs with commas, spaces, or new lines.')}
            </p>
          </div>
        </CardContent>
      </Card>
      <div className='flex justify-end'>
        <Button disabled={updateOption.isPending} onClick={() => void save()}>
          {t('Save')}
        </Button>
      </div>
      <Link
        to='/admin/ebox'
        className='text-primary w-fit text-sm hover:underline'
      >
        {t('Ebox workspaces')} →
      </Link>
    </div>
  )
}
