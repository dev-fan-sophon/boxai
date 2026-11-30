import type {
  CampaignStatus,
  EmailContent,
  EmailLocale,
  EmailTemplate,
} from '../types'

/** Campaign email languages; Vietnamese is the primary market. */
export const EMAIL_LOCALES: Array<{ value: EmailLocale; labelKey: string }> = [
  { value: 'vi', labelKey: 'Vietnamese' },
  { value: 'en', labelKey: 'English' },
  { value: 'zh', labelKey: 'Chinese' },
]

/** Personalization variables the server fills in per recipient. */
export const EMAIL_VARIABLES: Array<{ token: string; labelKey: string }> = [
  { token: '{{name}}', labelKey: 'Recipient name' },
  { token: '{{email}}', labelKey: 'Recipient email' },
  { token: '{{site_name}}', labelKey: 'Site name' },
  { token: '{{site_url}}', labelKey: 'Site URL' },
  { token: '{{brand_color}}', labelKey: 'Brand color' },
  { token: '{{unsubscribe_url}}', labelKey: 'Unsubscribe link' },
]

export const EMAIL_TEMPLATE_CATEGORIES: Array<{
  value: string
  labelKey: string
}> = [
  { value: 'onboarding', labelKey: 'Onboarding' },
  { value: 'announcement', labelKey: 'Announcement' },
  { value: 'promotion', labelKey: 'Promotion' },
  { value: 'reengagement', labelKey: 'Re-engagement' },
  { value: 'newsletter', labelKey: 'Newsletter' },
  { value: 'other', labelKey: 'Other' },
]

export const CAMPAIGN_STATUS_META: Record<
  CampaignStatus,
  {
    labelKey: string
    variant: 'success' | 'warning' | 'info' | 'destructive' | 'outline'
  }
> = {
  scheduled: { labelKey: 'Scheduled', variant: 'outline' },
  running: { labelKey: 'Sending', variant: 'info' },
  paused: { labelKey: 'Paused', variant: 'warning' },
  completed: { labelKey: 'Completed', variant: 'success' },
  partial: { labelKey: 'Partially delivered', variant: 'warning' },
  failed: { labelKey: 'Failed', variant: 'destructive' },
  cancelled: { labelKey: 'Cancelled', variant: 'outline' },
}

export function blankEmailContent(): EmailContent {
  return {
    default_locale: 'vi',
    locales: { vi: { subject: '', preheader: '', body: '' } },
  }
}

export function parseTemplateContent(template: EmailTemplate): EmailContent {
  try {
    const parsed = JSON.parse(template.content) as EmailContent
    if (parsed && parsed.locales) return parsed
  } catch {
    // Fall through to an empty draft for unreadable rows.
  }
  return blankEmailContent()
}

/** True when the default language has both a subject and a body. */
export function isEmailContentReady(content: EmailContent): boolean {
  const version = content.locales[content.default_locale]
  return Boolean(version?.subject.trim() && version.body.trim())
}
