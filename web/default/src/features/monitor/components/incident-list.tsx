import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { toIntlLocale } from '@/i18n/languages'

import type { MonitorIncident } from '../types'

const KIND_LABEL: Record<string, string> = {
  model_availability: 'Model availability',
  channel_down: 'Channel failing',
  channel_disabled: 'All keys disabled',
  key_disabled: 'Key disabled',
}

function incidentTarget(incident: MonitorIncident): string {
  if (incident.model_name) return incident.model_name
  if (incident.kind === 'key_disabled') {
    return `#${incident.channel_id} · key ${incident.key_index}`
  }
  return `#${incident.channel_id}`
}

export function IncidentList(props: {
  incidents: MonitorIncident[]
  emptyText?: string
}) {
  const { t, i18n } = useTranslation()
  const fmt = new Intl.DateTimeFormat(
    toIntlLocale(i18n.resolvedLanguage || i18n.language),
    {
      dateStyle: 'short',
      timeStyle: 'short',
    }
  )

  if (props.incidents.length === 0) {
    return (
      <p className='text-muted-foreground px-5 py-6 text-sm'>
        {props.emptyText ?? t('No incidents in this window')}
      </p>
    )
  }

  return (
    <ul className='divide-border divide-y'>
      {props.incidents.map((incident) => (
        <li
          key={incident.id}
          className='flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:gap-4'
        >
          <div className='flex shrink-0 items-center gap-2'>
            <Badge
              variant={incident.severity === 'down' ? 'destructive' : 'warning'}
            >
              {incident.severity === 'down' ? t('Down') : t('Degraded')}
            </Badge>
            {incident.status === 'open' ? (
              <Badge variant='outline'>{t('Open')}</Badge>
            ) : (
              <Badge variant='secondary'>{t('Resolved')}</Badge>
            )}
          </div>
          <div className='min-w-0 flex-1'>
            <p className='truncate text-sm font-medium'>
              {t(KIND_LABEL[incident.kind] ?? incident.kind)} ·{' '}
              <span className='font-mono'>{incidentTarget(incident)}</span>
            </p>
            <p className='text-muted-foreground truncate text-xs'>
              {incident.detail}
            </p>
          </div>
          <p className='text-muted-foreground shrink-0 text-xs tabular-nums'>
            {fmt.format(new Date(incident.opened_at * 1000))}
            {incident.closed_at
              ? ` – ${fmt.format(new Date(incident.closed_at * 1000))}`
              : ''}
          </p>
        </li>
      ))}
    </ul>
  )
}
