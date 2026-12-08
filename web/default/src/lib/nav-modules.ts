import type { QueryClient } from '@tanstack/react-query'

import { statusQueryOptions } from '@/hooks/use-status'

export type ModuleAccess = { enabled: boolean; requireAuth: boolean }

export type HeaderNavModule = 'playground' | 'create' | 'rankings' | 'pricing'

export type HeaderNavModules = {
  home: boolean
  console: boolean
  playground: ModuleAccess
  create: ModuleAccess
  pricing: ModuleAccess
  rankings: ModuleAccess
  docs: boolean
  about: boolean
  [key: string]: boolean | ModuleAccess
}

// Public strip defaults:
// Home · Chat · Studio · Model Hub · Docs · Rankings
// (+ Dashboard CTA via console flag).
// About is intentionally off by default — keep it in admin/footer paths only.
const DEFAULT_HEADER_NAV_MODULES: HeaderNavModules = {
  home: true,
  console: true,
  playground: { enabled: true, requireAuth: false },
  create: { enabled: true, requireAuth: false },
  pricing: { enabled: true, requireAuth: false },
  rankings: { enabled: true, requireAuth: false },
  docs: true,
  about: false,
}

const DEFAULTS: Record<HeaderNavModule, ModuleAccess> = {
  playground: DEFAULT_HEADER_NAV_MODULES.playground,
  create: DEFAULT_HEADER_NAV_MODULES.create,
  pricing: DEFAULT_HEADER_NAV_MODULES.pricing,
  rankings: DEFAULT_HEADER_NAV_MODULES.rankings,
}

function cloneHeaderNavDefaults(): HeaderNavModules {
  return {
    ...DEFAULT_HEADER_NAV_MODULES,
    playground: { ...DEFAULT_HEADER_NAV_MODULES.playground },
    create: { ...DEFAULT_HEADER_NAV_MODULES.create },
    pricing: { ...DEFAULT_HEADER_NAV_MODULES.pricing },
    rankings: { ...DEFAULT_HEADER_NAV_MODULES.rankings },
  }
}

export function parseHeaderNavBoolean(
  raw: unknown,
  fallback: boolean
): boolean {
  if (typeof raw === 'boolean') return raw
  if (typeof raw === 'number') {
    if (raw === 1) return true
    if (raw === 0) return false
    return fallback
  }
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1') return true
    if (normalized === 'false' || normalized === '0') return false
  }
  return fallback
}

function parseAccess(raw: unknown, fallback: ModuleAccess): ModuleAccess {
  if (
    typeof raw === 'boolean' ||
    typeof raw === 'number' ||
    typeof raw === 'string'
  ) {
    return {
      enabled: parseHeaderNavBoolean(raw, fallback.enabled),
      requireAuth: fallback.requireAuth,
    }
  }
  if (raw && typeof raw === 'object') {
    const r = raw as Record<string, unknown>
    return {
      enabled: parseHeaderNavBoolean(r.enabled, fallback.enabled),
      requireAuth: parseHeaderNavBoolean(r.requireAuth, fallback.requireAuth),
    }
  }
  return { ...fallback }
}

function parseHeaderNavRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || String(raw).trim() === '') return null
  if (raw && typeof raw === 'object') return raw as Record<string, unknown>

  try {
    return JSON.parse(String(raw)) as Record<string, unknown>
  } catch {
    return null
  }
}

export function parseHeaderNavModules(raw: unknown): HeaderNavModules {
  const result = cloneHeaderNavDefaults()
  const parsed = parseHeaderNavRecord(raw)
  if (!parsed) return result

  Object.entries(parsed).forEach(([key, value]) => {
    if (key === 'agents' || key === 'inspiration') {
      return
    }
    if (key === 'playground' || key === 'create') {
      result[key] = {
        ...parseAccess(value, result[key]),
        requireAuth: false,
      }
      return
    }
    if (key === 'pricing' || key === 'rankings') {
      result[key] = parseAccess(value, result[key])
      return
    }

    const fallback = result[key]
    if (
      typeof fallback === 'boolean' ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
    ) {
      result[key] = parseHeaderNavBoolean(
        value,
        typeof fallback === 'boolean' ? fallback : true
      )
    }
  })

  return result
}

export function parseHeaderNavModulesFromStatus(
  status: Record<string, unknown> | null
): HeaderNavModules {
  return parseHeaderNavModules(status?.HeaderNavModules)
}

/** Route guard lookup; reads the shared status query, fetching if stale. */
export async function getModuleAccess(
  queryClient: QueryClient,
  module: HeaderNavModule
): Promise<ModuleAccess> {
  try {
    const status = await queryClient.fetchQuery(statusQueryOptions)
    return parseHeaderNavModulesFromStatus(status)[module] ?? DEFAULTS[module]
  } catch {
    return { enabled: false, requireAuth: true }
  }
}
