import { useTranslation } from 'react-i18next'

import { Label } from '@/components/ui/label'
import { MULTI_GROUP_ENABLED } from '@/lib/multi-group'
import { usePlaygroundStore } from '@/stores/playground-store'

import { StyledSelect } from './visual-controls'

/** Routing group selector when multi-group billing/routing is enabled. */
export function ChannelSelect() {
  const { t } = useTranslation()
  const group = usePlaygroundStore((state) => state.config.group)
  const groups = usePlaygroundStore((state) => state.groups)
  const updateConfig = usePlaygroundStore((state) => state.updateConfig)

  if (!MULTI_GROUP_ENABLED) return null

  const options =
    groups.length > 0
      ? groups.map((option) => ({
          value: option.value,
          label: option.desc
            ? `${option.label} — ${option.desc}`
            : option.label,
        }))
      : [{ value: group, label: group }]

  return (
    <div className='space-y-1.5'>
      <Label htmlFor='create-group' className='text-xs'>
        {t('Channel')}
      </Label>
      <StyledSelect
        id='create-group'
        ariaLabel={t('Channel')}
        value={group}
        options={options}
        onChange={(value) => updateConfig({ group: value })}
      />
    </div>
  )
}
