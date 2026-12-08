import { describe, expect, it } from 'vitest'

import {
  checkIsActive,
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
    expect(isAdminWorkspacePath('/system-info')).toBe(true)

    expect(isAdminWorkspacePath('/dashboard/overview')).toBe(false)
    expect(isAdminWorkspacePath('/keys')).toBe(false)
    expect(isAdminWorkspacePath('/usage/overview')).toBe(false)
    expect(isAdminWorkspacePath('/billing')).toBe(false)
    expect(isAdminWorkspacePath('/rewards')).toBe(false)
    expect(isAdminWorkspacePath('/apps/connect')).toBe(false)
    expect(isAdminWorkspacePath('/profile')).toBe(false)
  })

  it('matches top nav links on exact root, docs subpages, or section prefixes', () => {
    expect(isTopNavLinkActive('/', '/')).toBe(true)
    expect(isTopNavLinkActive('/billing', '/')).toBe(false)
    expect(isTopNavLinkActive('/docs/streaming', '/docs')).toBe(true)
    expect(
      isTopNavLinkActive('/docs/api/overview', '/docs/start/getting-started')
    ).toBe(true)
  })

  it('matches sidebar activeUrls by prefix without leaking Channels into Model routing', () => {
    const usageItem = {
      title: 'Usage',
      url: '/usage/overview',
      activeUrls: ['/usage', '/usage-logs'],
    }
    expect(checkIsActive('/usage/logs?page=1', usageItem)).toBe(true)
    expect(checkIsActive('/usage/tasks', usageItem)).toBe(true)

    const appsItem = {
      title: 'Apps',
      url: '/apps/connect',
      activeUrls: ['/apps'],
    }
    expect(checkIsActive('/apps/desktop', appsItem)).toBe(true)

    const pricingItem = {
      title: 'Pricing Center',
      url: '/pricing-center',
      activeUrls: ['/pricing-center'],
    }
    expect(checkIsActive('/pricing-center/models', pricingItem)).toBe(true)

    const monitorItem = {
      title: 'Monitor',
      url: '/admin/monitor/overview',
      activeUrls: ['/admin/monitor'],
    }
    expect(checkIsActive('/admin/monitor/channels', monitorItem)).toBe(true)

    const channelsItem = {
      title: 'Channels',
      url: '/channels',
    }
    expect(checkIsActive('/channels', channelsItem)).toBe(true)
    expect(checkIsActive('/channels/model-routing', channelsItem)).toBe(false)
  })
})
