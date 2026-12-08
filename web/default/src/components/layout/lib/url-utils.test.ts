import { describe, expect, it } from 'vitest'

import {
  isAdminWorkspacePath,
  isTopNavLinkActive,
  normalizeHref,
} from './url-utils'

describe('url-utils', () => {
  it('normalizes trailing slashes without altering root', () => {
    expect(normalizeHref('/')).toBe('/')
    expect(normalizeHref('/usage/overview/')).toBe('/usage/overview')
    expect(normalizeHref('/billing?tab=history')).toBe('/billing')
  })

  it('distinguishes admin workspace routes from user console routes', () => {
    expect(isAdminWorkspacePath('/admin/monitor/overview')).toBe(true)
    expect(isAdminWorkspacePath('/admin/analytics/models')).toBe(true)
    expect(isAdminWorkspacePath('/channels')).toBe(true)
    expect(isAdminWorkspacePath('/channels/model-routing')).toBe(true)
    expect(isAdminWorkspacePath('/models/metadata')).toBe(true)
    expect(isAdminWorkspacePath('/pricing-center')).toBe(true)
    expect(isAdminWorkspacePath('/users/overview')).toBe(true)
    expect(isAdminWorkspacePath('/system-settings/site')).toBe(true)

    expect(isAdminWorkspacePath('/dashboard/overview')).toBe(false)
    expect(isAdminWorkspacePath('/keys')).toBe(false)
    expect(isAdminWorkspacePath('/usage/overview')).toBe(false)
    expect(isAdminWorkspacePath('/billing')).toBe(false)
    expect(isAdminWorkspacePath('/rewards')).toBe(false)
    expect(isAdminWorkspacePath('/apps/connect')).toBe(false)
    expect(isAdminWorkspacePath('/profile')).toBe(false)
  })

  it('matches top nav links only on exact root or section prefixes', () => {
    expect(isTopNavLinkActive('/', '/')).toBe(true)
    expect(isTopNavLinkActive('/billing', '/')).toBe(false)
    expect(isTopNavLinkActive('/docs/streaming', '/docs')).toBe(true)
  })
})
