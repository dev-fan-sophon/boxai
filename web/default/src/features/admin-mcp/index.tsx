import { useSearch } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { SectionPageLayout } from '@/components/layout'

import { Approvals } from './Approvals'
import { CallLog } from './CallLog'
import { Grants } from './Grants'
import { ADMIN_MCP_TOOLS } from './install'
import { AdminMcpInstallCard } from './install-card'

function Panel(props: {
  title: string
  description?: string
  children: React.ReactNode
}) {
  return (
    <section className='bg-card ring-border flex min-w-0 flex-col gap-3 rounded-2xl p-4 ring-1 sm:p-5'>
      <div>
        <h2 className='text-sm font-semibold sm:text-base'>{props.title}</h2>
        {props.description && (
          <p className='text-muted-foreground mt-0.5 text-xs sm:text-sm'>
            {props.description}
          </p>
        )}
      </div>
      {props.children}
    </section>
  )
}

export function AdminMcpPage() {
  const { t } = useTranslation()
  const { approval } = useSearch({ from: '/_authenticated/admin/mcp/' })
  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>Admin MCP</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-4'>
          <Panel
            title={t('Approvals')}
            description={t(
              'Review the app and redacted request. Approval lets the app run this operation once.'
            )}
          >
            <Approvals key={approval} id={approval} />
          </Panel>
          <Panel
            title={t('Authorized apps')}
            description={t(
              'Revoking an app stops it at once; it has to sign in again.'
            )}
          >
            <Grants />
          </Panel>
          <Panel
            title={t('Call log')}
            description={t(
              'Operations run with your own admin permissions. Every call is recorded below and in the audit log.'
            )}
          >
            <CallLog />
          </Panel>
          <AdminMcpInstallCard />
          <Panel title={t('Tools')}>
            <ul className='grid gap-2 sm:grid-cols-2 lg:grid-cols-3'>
              {ADMIN_MCP_TOOLS.map((tool) => (
                <li
                  key={tool.name}
                  className='bg-muted/40 flex min-w-0 flex-col gap-0.5 rounded-xl px-3 py-2'
                >
                  <code className='text-xs font-semibold'>{tool.name}</code>
                  <span className='text-muted-foreground text-xs'>
                    {t(tool.descKey)}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
