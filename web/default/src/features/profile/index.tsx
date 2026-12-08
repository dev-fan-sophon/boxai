import { useNavigate } from '@tanstack/react-router'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Laptop, Moon, Sun } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTheme } from '@/context/theme-provider'
import { MOTION_TRANSITION } from '@/lib/motion'

import { DesktopSessionsCard } from './components/desktop-sessions-card'
import { LanguagePreferencesCard } from './components/language-preferences-card'
import { PasskeyCard } from './components/passkey-card'
import { ProfileAccountCard } from './components/profile-account-card'
import { ProfileHeader } from './components/profile-header'
import { ProfileSecurityCard } from './components/profile-security-card'
import {
  ProfileSectionLabel,
  ProfileSurface,
} from './components/profile-surface'
import { AccountBindingsTab } from './components/tabs/account-bindings-tab'
import { NotificationTab } from './components/tabs/notification-tab'
import { TwoFACard } from './components/two-fa-card'
import { useProfile } from './hooks'

export type ProfileTab =
  | 'account'
  | 'security'
  | 'bindings'
  | 'notifications'
  | 'general'
  | 'preferences'

type CanonicalProfileTab = 'account' | 'security' | 'bindings' | 'notifications'
type ThemeMode = 'light' | 'dark' | 'system'

function resolveProfileTab(tab?: ProfileTab): CanonicalProfileTab {
  if (tab === 'security') return 'security'
  if (tab === 'bindings') return 'bindings'
  if (tab === 'notifications' || tab === 'preferences') return 'notifications'
  return 'account'
}

function FadeIn(props: {
  children: ReactNode
  delay?: number
  className?: string
}) {
  return (
    <motion.div
      className={props.className}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...MOTION_TRANSITION.default, delay: props.delay ?? 0 }}
    >
      {props.children}
    </motion.div>
  )
}

function AppearancePreferencesCard() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()

  return (
    <section>
      <ProfileSectionLabel
        title={t('Appearance')}
        description={t('Choose light, dark, or system theme')}
      />
      <ProfileSurface padded>
        <div className='flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'>
          <div className='flex min-w-0 items-center gap-3'>
            <span className='bg-muted/60 text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-xl'>
              <Sun className='size-4 dark:hidden' aria-hidden='true' />
              <Moon className='hidden size-4 dark:block' aria-hidden='true' />
            </span>
            <div className='min-w-0'>
              <div className='text-sm font-medium'>{t('Color theme')}</div>
              <p className='text-muted-foreground text-xs'>
                {t('Switch interface brightness across the console.')}
              </p>
            </div>
          </div>

          <SegmentedControl<ThemeMode>
            size='md'
            aria-label={t('Color theme')}
            value={theme}
            onValueChange={setTheme}
            options={[
              {
                value: 'light',
                label: t('Light'),
                icon: <Sun className='size-4' />,
              },
              {
                value: 'dark',
                label: t('Dark'),
                icon: <Moon className='size-4' />,
              },
              {
                value: 'system',
                label: t('System'),
                icon: <Laptop className='size-4' />,
              },
            ]}
          />
        </div>
      </ProfileSurface>
    </section>
  )
}

function TabCardSkeleton(props: { title: string; description: string }) {
  return (
    <div>
      <ProfileSectionLabel
        title={props.title}
        description={props.description}
      />
      <ProfileSurface padded>
        <div className='space-y-3'>
          {['a', 'b', 'c'].map((k) => (
            <Skeleton key={k} className='h-14 w-full rounded-xl' />
          ))}
        </div>
      </ProfileSurface>
    </div>
  )
}

export function Profile(props: { tab?: ProfileTab }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const {
    profile,
    loading,
    isError,
    updating,
    refetch,
    refreshProfile,
    updateProfile,
  } = useProfile()

  const activeTab = resolveProfileTab(props.tab)

  const handleTabChange = (nextTab: string) => {
    if (
      nextTab !== 'account' &&
      nextTab !== 'security' &&
      nextTab !== 'bindings' &&
      nextTab !== 'notifications'
    ) {
      return
    }
    void navigate({
      to: '/profile',
      search: { tab: nextTab },
      replace: true,
    })
  }

  if (isError && !profile) {
    return (
      <SectionPageLayout>
        <SectionPageLayout.Title>{t('Profile')}</SectionPageLayout.Title>
        <SectionPageLayout.Content>
          <div className='mx-auto w-full max-w-6xl'>
            <ErrorState
              title={t('Failed to load profile')}
              description={t('Check your connection and try again.')}
              onRetry={() => void refetch()}
            />
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>
    )
  }

  return (
    <SectionPageLayout>
      <SectionPageLayout.Title>{t('Profile')}</SectionPageLayout.Title>
      <SectionPageLayout.Content>
        <div className='mx-auto flex w-full max-w-6xl flex-col gap-6 sm:gap-8'>
          <FadeIn>
            <ProfileHeader profile={profile} loading={loading} />
          </FadeIn>

          <Tabs value={activeTab} onValueChange={handleTabChange}>
            <TabsList className='w-max max-w-full justify-start overflow-x-auto'>
              <TabsTrigger value='account'>{t('Account')}</TabsTrigger>
              <TabsTrigger value='security'>{t('Security')}</TabsTrigger>
              <TabsTrigger value='bindings'>{t('Bindings')}</TabsTrigger>
              <TabsTrigger value='notifications'>
                {t('Notifications')}
              </TabsTrigger>
            </TabsList>

            <TabsContent value='account' className='mt-5 space-y-6'>
              <FadeIn>
                <ProfileAccountCard
                  profile={profile}
                  loading={loading}
                  saving={updating}
                  onSaveDisplayName={(name) =>
                    updateProfile({ display_name: name })
                  }
                />
              </FadeIn>
              <FadeIn delay={0.04}>
                <LanguagePreferencesCard
                  profile={profile}
                  onProfileUpdate={refreshProfile}
                />
              </FadeIn>
              <FadeIn delay={0.08}>
                <AppearancePreferencesCard />
              </FadeIn>
              <FadeIn delay={0.12}>
                <DesktopSessionsCard />
              </FadeIn>
            </TabsContent>

            <TabsContent value='security' className='mt-5'>
              <div className='grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.42fr)] lg:items-start lg:gap-8'>
                <FadeIn>
                  <ProfileSecurityCard profile={profile} loading={loading} />
                </FadeIn>

                <aside className='space-y-6'>
                  <FadeIn delay={0.05}>
                    <ProfileSectionLabel
                      title={t('Protection')}
                      description={t(
                        'Sign-in methods and devices for this account'
                      )}
                    />
                    <div className='space-y-3 sm:space-y-4'>
                      <TwoFACard loading={loading} />
                      <PasskeyCard loading={loading} />
                    </div>
                  </FadeIn>
                </aside>
              </div>
            </TabsContent>

            <TabsContent value='bindings' className='mt-5'>
              <FadeIn>
                {loading || !profile ? (
                  <TabCardSkeleton
                    title={t('Account Bindings')}
                    description={t(
                      'Connect sign-in providers to recover or switch seamlessly.'
                    )}
                  />
                ) : (
                  <div>
                    <ProfileSectionLabel
                      title={t('Account Bindings')}
                      description={t(
                        'Connect sign-in providers to recover or switch seamlessly.'
                      )}
                    />
                    <ProfileSurface padded>
                      <AccountBindingsTab
                        profile={profile}
                        onUpdate={refreshProfile}
                      />
                    </ProfileSurface>
                  </div>
                )}
              </FadeIn>
            </TabsContent>

            <TabsContent value='notifications' className='mt-5'>
              <FadeIn>
                {loading || !profile ? (
                  <TabCardSkeleton
                    title={t('Notifications')}
                    description={t(
                      'Configure quota warning thresholds and alert channels.'
                    )}
                  />
                ) : (
                  <div>
                    <ProfileSectionLabel
                      title={t('Notifications')}
                      description={t(
                        'Configure quota warning thresholds and alert channels.'
                      )}
                    />
                    <ProfileSurface padded>
                      <NotificationTab
                        profile={profile}
                        onUpdate={refreshProfile}
                      />
                    </ProfileSurface>
                  </div>
                )}
              </FadeIn>
            </TabsContent>
          </Tabs>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
