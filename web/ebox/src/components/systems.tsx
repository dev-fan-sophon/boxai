import { Factory, Gauge, Plugs } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { connectionsApi } from '../api-connections'
import type { DeskSystem, System, SystemError } from '../api-connections'
import { formatTime } from '../format'

/** What Ebox calls each system it can connect, and how it says that one stopped answering. */

export type FieldId = 'url' | 'account' | 'user' | 'app' | 'secret' | 'source'
export type SystemField = { id: FieldId; label: string; example?: string; optional?: boolean }
type SystemInfo = { label: string; family: 'erp' | 'mes' | 'mcp'; /** It can also run inside the company's network. */ onSite?: boolean; fields: SystemField[] }

export const SYSTEMS: Record<System, SystemInfo> = {
  kingdee: {
    label: 'Kingdee Cloud',
    family: 'erp',
    onSite: true,
    fields: [
      { id: 'url', label: 'System address', example: 'https://erp.example.com/K3Cloud' },
      { id: 'account', label: 'Data centre ID' },
      { id: 'user', label: 'User name' },
      { id: 'app', label: 'App ID' },
      { id: 'secret', label: 'App secret' },
    ],
  },
  u8: {
    label: 'Yonyou U8',
    family: 'erp',
    fields: [
      { id: 'user', label: 'Caller ID (from_account)' },
      { id: 'account', label: 'Provider ID (to_account)' },
      { id: 'app', label: 'App key' },
      { id: 'secret', label: 'App secret' },
      { id: 'source', label: 'Data source number', optional: true },
    ],
  },
  sap_b1: {
    label: 'SAP Business One',
    family: 'erp',
    onSite: true,
    fields: [
      { id: 'url', label: 'System address', example: 'https://sap.example.com:50000' },
      { id: 'account', label: 'Company database' },
      { id: 'user', label: 'User name' },
      { id: 'secret', label: 'Password' },
    ],
  },
  odoo: {
    label: 'Odoo',
    family: 'erp',
    onSite: true,
    fields: [
      { id: 'url', label: 'System address', example: 'https://company.odoo.com' },
      { id: 'account', label: 'Database', optional: true },
      { id: 'secret', label: 'API key' },
    ],
  },
  misa: {
    label: 'MISA AMIS',
    family: 'erp',
    fields: [
      { id: 'account', label: 'Company code' },
      { id: 'app', label: 'App ID' },
      { id: 'secret', label: 'Access code' },
    ],
  },
  blacklake: {
    label: 'Blacklake',
    family: 'mes',
    fields: [
      { id: 'account', label: 'Factory number' },
      { id: 'app', label: 'App key' },
      { id: 'secret', label: 'App secret' },
    ],
  },
  xinheyun: {
    label: 'Xinheyun',
    family: 'mes',
    fields: [
      { id: 'app', label: 'App key' },
      { id: 'secret', label: 'App secret' },
    ],
  },
  mcp: { label: 'MCP server', family: 'mcp', fields: [] },
}

export const SYSTEM_ERRORS: Record<SystemError, string> = {
  auth: 'The system refused the account. Check it with the system’s administrator.',
  address: 'The system’s address did not answer. It must be reachable from the internet.',
  connect: 'The system cannot be reached right now. Ebox keeps trying.',
  rights: 'The account may not read every list the plan needs.',
  failed: 'The last reading failed. Ebox keeps trying.',
  changed: 'The server changed what its tools do. Look at them again before Ebox uses them.',
  computer: 'The computer that reaches this system is offline. Open BoxAI Connect on it.',
  permission: 'This address is no longer allowed on the computer. Save the connection again and allow it there.',
  certificate: 'The system shows another certificate than before. Save the connection again if that is right.',
  update: 'BoxAI Connect on that computer is too old. Update it, then read again.',
}

export const FAMILY_LOOK: Record<'erp' | 'mes' | 'mcp', { icon: Icon; tone: string }> = {
  erp: { icon: Factory, tone: 'bg-[#0a7cff]/10 text-[#0a7cff]' },
  mes: { icon: Gauge, tone: 'bg-emerald-500/10 text-emerald-700' },
  mcp: { icon: Plugs, tone: 'bg-violet-500/10 text-violet-700' },
}

type Shown = Pick<DeskSystem, 'system' | 'name' | 'demo' | 'state' | 'last_ok' | 'last_error'>
export const systemName = (item: Pick<Shown, 'system' | 'name'>, t: TFunction) => item.name || t(SYSTEMS[item.system].label)

/** One dot and a few words: does it still answer. */
export function systemStatus(item: Shown, t: TFunction): { dot: string; words: string; bad: boolean } {
  if (item.state === 'paused') return { dot: 'bg-amber-500', words: t('Paused'), bad: false }
  if (item.last_error) return { dot: 'bg-rose-500', words: t('Needs attention'), bad: true }
  if (item.demo) return { dot: 'bg-violet-500', words: t('Sample'), bad: false }
  return { dot: 'bg-emerald-500', words: item.last_ok ? t('Read {{time}}', { time: formatTime(item.last_ok) }) : t('Connected'), bad: false }
}

export function SystemTile(props: { system: System; size?: 'sm' | 'md' }) {
  const look = FAMILY_LOOK[SYSTEMS[props.system].family]
  return (
    <span className={`grid shrink-0 place-items-center ${props.size === 'sm' ? 'size-8 rounded-lg' : 'size-10 rounded-xl'} ${look.tone}`}>
      <look.icon size={props.size === 'sm' ? 16 : 20} weight='duotone' />
    </span>
  )
}

export function useDeskSystems(spaceId: string, stamp: string): DeskSystem[] {
  const [systems, setSystems] = useState<DeskSystem[]>([])
  useEffect(() => {
    let current = true
    connectionsApi.ofDesk(spaceId).then(
      (next) => current && setSystems(next),
      () => undefined
    )
    return () => {
      current = false
    }
  }, [spaceId, stamp])
  return systems
}

/** The systems a desk reads, for everyone on it. Only an admin gets the way to the connection center. */
export function DeskSystems(props: { systems: DeskSystem[]; onCenter?: () => void }) {
  const { t } = useTranslation()
  return (
    <ul className='grid gap-2'>
      {props.systems.map((item) => {
        const status = systemStatus(item, t)
        return (
          <li key={item.id} className={`flex items-start gap-3 rounded-2xl p-3 ${status.bad ? 'bg-rose-50' : 'bg-ink/[0.04]'}`}>
            <SystemTile system={item.system} />
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-[14px] font-medium text-neutral-900'>{systemName(item, t)}</span>
              <span className='flex items-center gap-1.5 text-[13px] text-neutral-500'>
                <span className={`size-2 shrink-0 rounded-full ${status.dot}`} />
                {status.words}
              </span>
              {status.bad && <span className='mt-1 block text-[13px] text-rose-700'>{t(SYSTEM_ERRORS[item.last_error!])}</span>}
            </span>
            {status.bad && props.onCenter && (
              <button type='button' onClick={props.onCenter} className='t-press min-h-9 shrink-0 rounded-lg px-2 text-[13px] font-medium text-[#0a6be0]'>
                {t('Fix it')}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
