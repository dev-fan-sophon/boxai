import { useNavigate } from '@tanstack/react-router'
import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { ErrorState } from '@/components/error-state'
import { Laptop, Moon, Sun } from '@/components/icons'
import { SectionPageLayout } from '@/components/layout'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTheme } from '@/context/theme-provider'
import { MOTION_TRANSITION } from '@/lib/motion'

import { DesktopSessionsCard } from './components/desktop-sessions-card'
import { LanguagePreferencesCard } from './components/language-preferences-card'
import { PasskeyCard } from './components/passkey-card'
import { ProfileHeader } from './components/profile-header'
import { ProfileSecurityCard } from './components/profile-security-card'
import { ProfileSettingsCard } from './components/profile-settings-card'
import {
  ProfileSectionLabel,
  ProfileSurface,
} from './components/profile-surface'
import { TwoFACard } from './components/two-fa-card'
import { useProfile } from './hooks'

export type ProfileTab = 'general' | 'security' | 'preferences'
type ThemeMode = 'light' | 'dark' | 'system'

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

export function Profile(props: { tab?: ProfileTab }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { profile, loading, isError, refetch, refreshProfile } = useProfile()

  const activeTab: ProfileTab =
    props.tab === 'security' || props.tab === 'preferences'
      ? props.tab
      : 'general'

  const handleTabChange = (nextTab: string) => {
    if (
      nextTab !== 'general' &&
      nextTab !== 'security' &&
      nextTab !== 'preferences'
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
              <TabsTrigger value='general'>{t('General')}</TabsTrigger>
              <TabsTrigger value='security'>{t('Security')}</TabsTrigger>
              <TabsTrigger value='preferences'>{t('Preferences')}</TabsTrigger>
            </TabsList>

            <TabsContent value='general' className='mt-5'>
              <FadeIn>
                <ProfileSettingsCard
                  profile={profile}
                  loading={loading}
                  onProfileUpdate={refreshProfile}
                />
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
                      <DesktopSessionsCard />
                    </div>
                  </FadeIn>
                </aside>
              </div>
            </TabsContent>

            <TabsContent value='preferences' className='mt-5 space-y-6'>
              <FadeIn>
                <LanguagePreferencesCard
                  profile={profile}
                  onProfileUpdate={refreshProfile}
                />
              </FadeIn>
              <FadeIn delay={0.05}>
                <AppearancePreferencesCard />
              </FadeIn>
            </TabsContent>
          </Tabs>
        </div>
      </SectionPageLayout.Content>
    </SectionPageLayout>
  )
}
