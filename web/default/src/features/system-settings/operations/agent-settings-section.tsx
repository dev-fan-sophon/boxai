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

/** Who may open BoxAI Agent at /agent/. Administrators always may. */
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
          <CardTitle>{t('BoxAI Agent access')}</CardTitle>
          <CardDescription>
            {t(
              'Administrators can always use the agent. Other users need to be on the allowlist until it is open to everyone.'
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className='grid gap-4'>
          <div className='flex items-center justify-between gap-4'>
            <Label htmlFor='agent-open-to-all'>
              {t('Open to all users')}
            </Label>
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
    </div>
  )
}
