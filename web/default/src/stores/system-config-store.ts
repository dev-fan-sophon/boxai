import { create } from 'zustand'

import { DEFAULT_SYSTEM_NAME, DEFAULT_LOGO } from '@/lib/constants'

export type CurrencyDisplayType = 'USD' | 'CNY' | 'VND' | 'TOKENS' | 'CUSTOM'

export interface CurrencyConfig {
  /** Whether to render quota values as currency instead of raw units */
  displayInCurrency: boolean
  /** Currency presentation strategy configured by the admin */
  quotaDisplayType: CurrencyDisplayType
  /** Number of quota units that equal one USD */
  quotaPerUnit: number
  /** Exchange rate from USD to the configured local currency */
  usdExchangeRate: number
  /** Custom currency symbol configured by the admin (used when type === CUSTOM) */
  customCurrencySymbol: string
  /** Exchange rate from USD to the custom currency (used when type === CUSTOM) */
  customCurrencyExchangeRate: number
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

export const DEFAULT_BUSINESS_TIMEZONE = 'Asia/Ho_Chi_Minh'

export const DEFAULT_CURRENCY_CONFIG: CurrencyConfig = {
  displayInCurrency: true,
  quotaDisplayType: 'VND',
  quotaPerUnit: 500000,
  usdExchangeRate: 26000,
  customCurrencySymbol: '¤',
  customCurrencyExchangeRate: 1,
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
  display_in_currency?: boolean
  quota_display_type?: string
  quota_per_unit?: number
  usd_exchange_rate?: number
  custom_currency_symbol?: string
  custom_currency_exchange_rate?: number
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
    displayInCurrency:
      data.display_in_currency ?? DEFAULT_CURRENCY_CONFIG.displayInCurrency,
    quotaDisplayType:
      (data.quota_display_type as CurrencyDisplayType | undefined) ??
      DEFAULT_CURRENCY_CONFIG.quotaDisplayType,
    quotaPerUnit: toNumber(
      data.quota_per_unit,
      DEFAULT_CURRENCY_CONFIG.quotaPerUnit
    ),
    usdExchangeRate: toNumber(
      data.usd_exchange_rate,
      DEFAULT_CURRENCY_CONFIG.usdExchangeRate
    ),
    customCurrencySymbol:
      data.custom_currency_symbol?.trim() ||
      DEFAULT_CURRENCY_CONFIG.customCurrencySymbol,
    customCurrencyExchangeRate: toNumber(
      data.custom_currency_exchange_rate,
      DEFAULT_CURRENCY_CONFIG.customCurrencyExchangeRate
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
export const getSystemName = () =>
  useSystemConfigStore.getState().config.systemName

export const getLogo = () => useSystemConfigStore.getState().config.logo

export const getFooterHtml = () =>
  useSystemConfigStore.getState().config.footerHtml

export const getBusinessTimezone = () =>
  useSystemConfigStore.getState().config.businessTimezone ||
  DEFAULT_BUSINESS_TIMEZONE
