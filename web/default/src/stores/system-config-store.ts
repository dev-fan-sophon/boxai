import { create } from 'zustand'

import { DEFAULT_SYSTEM_NAME, DEFAULT_LOGO } from '@/lib/constants'

export interface CurrencyConfig {
  /** Number of quota units that equal one USD */
  quotaPerUnit: number
  /** The site's current exchange rate: VND per 1 USD */
  usdExchangeRate: number
}

export interface SystemConfig {
  systemName: string
  logo: string
  faviconUrl: string
  /** Light-scheme brand seed (#RRGGBB). */
  primaryColor: string
  /**
   * Dark-scheme brand fill. From /api/status this is the *effective* value
   * (override or auto-derived). Empty means CSS defaults.
   */
  primaryColorDark: string
  /**
   * True when admin set branding.primary_color_dark explicitly.
   * Used by settings forms; runtime theming only needs primaryColorDark.
   */
  primaryColorDarkCustom?: boolean
  footerHtml?: string
  demoSiteEnabled?: boolean
  displayTokenStatEnabled?: boolean
  businessTimezone: string
  currency: CurrencyConfig
}

const DEFAULT_BUSINESS_TIMEZONE = 'Asia/Ho_Chi_Minh'

export const DEFAULT_CURRENCY_CONFIG: CurrencyConfig = {
  quotaPerUnit: 500000,
  usdExchangeRate: 26000,
}

interface SystemConfigState {
  config: SystemConfig
  loadedLogoUrl: string
  setConfig: (config: Partial<SystemConfig>) => void
  setLoadedLogoUrl: (url: string) => void
}

/**
 * System configuration derived from `/api/status`. The status query
 * (`statusQueryOptions`) is the only writer of server values and owns
 * persistence; this store only holds the mapped view and local overrides.
 */
export const useSystemConfigStore = create<SystemConfigState>()((set) => ({
  config: {
    systemName: DEFAULT_SYSTEM_NAME,
    logo: DEFAULT_LOGO,
    faviconUrl: '',
    primaryColor: '',
    primaryColorDark: '',
    businessTimezone: DEFAULT_BUSINESS_TIMEZONE,
    currency: { ...DEFAULT_CURRENCY_CONFIG },
  },
  loadedLogoUrl: DEFAULT_LOGO,
  setConfig: (newConfig) =>
    set((state) => ({
      config: {
        ...state.config,
        ...newConfig,
        currency: {
          ...state.config.currency,
          ...newConfig.currency,
        },
      },
    })),
  setLoadedLogoUrl: (url) => set({ loadedLogoUrl: url }),
}))

interface StatusConfigData {
  system_name?: string
  logo?: string
  favicon_url?: string
  primary_color?: string
  primary_color_dark?: string
  primary_color_dark_custom?: boolean
  footer_html?: string
  demo_site_enabled?: boolean
  display_token_stat_enabled?: boolean
  quota_per_unit?: number
  usd_exchange_rate?: number
  business_timezone?: string
}

function toNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && !Number.isNaN(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (!Number.isNaN(parsed)) return parsed
  }
  return fallback
}

/**
 * Map `/api/status` response data to the system config structure
 */
export function mapStatusDataToConfig(
  data: StatusConfigData | undefined
): Partial<SystemConfig> {
  if (!data) return {}

  const currency: CurrencyConfig = {
    quotaPerUnit: toNumber(
      data.quota_per_unit,
      DEFAULT_CURRENCY_CONFIG.quotaPerUnit
    ),
    usdExchangeRate: toNumber(
      data.usd_exchange_rate,
      DEFAULT_CURRENCY_CONFIG.usdExchangeRate
    ),
  }

  return {
    systemName: data.system_name || DEFAULT_SYSTEM_NAME,
    logo: data.logo || DEFAULT_LOGO,
    faviconUrl: data.favicon_url || '',
    primaryColor: data.primary_color || '',
    primaryColorDark: data.primary_color_dark || '',
    primaryColorDarkCustom: Boolean(data.primary_color_dark_custom),
    footerHtml: data.footer_html,
    demoSiteEnabled: data.demo_site_enabled,
    displayTokenStatEnabled: data.display_token_stat_enabled,
    businessTimezone:
      data.business_timezone?.trim() || DEFAULT_BUSINESS_TIMEZONE,
    currency,
  }
}

// Selector helpers for convenience

export const getBusinessTimezone = () =>
  useSystemConfigStore.getState().config.businessTimezone ||
  DEFAULT_BUSINESS_TIMEZONE
