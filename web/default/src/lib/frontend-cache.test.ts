import { afterEach, describe, expect, it, vi } from 'vitest'

import { initializeFrontendCache } from './frontend-cache'

function createStorageMock(initial: Record<string, string>) {
  const store = new Map<string, string>(Object.entries(initial))
  return {
    get length() {
      return store.size
    },
    key(index: number) {
      return [...store.keys()][index] ?? null
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
    removeItem(key: string) {
      store.delete(key)
    },
    snapshot() {
      return Object.fromEntries(store.entries())
    },
  }
}

describe('initializeFrontendCache', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('migrates legacy newapi cache version key without wiping UI cache', () => {
    const localStorage = createStorageMock({
      'newapi:default:cache-version': 'default-v1',
      'dashboard:prefs': '{"mode":"compact"}',
    })
    vi.stubGlobal('window', { localStorage })

    initializeFrontendCache()

    expect(localStorage.snapshot()).toEqual({
      'boxai:default:cache-version': 'default-v1',
      'dashboard:prefs': '{"mode":"compact"}',
    })
  })

  it('clears stale cache entries while keeping preserved keys when version is absent', () => {
    const localStorage = createStorageMock({
      'stale:cache': '1',
      user: '{"id":1}',
    })
    vi.stubGlobal('window', { localStorage })

    initializeFrontendCache()

    expect(localStorage.snapshot()).toEqual({
      'boxai:default:cache-version': 'default-v1',
      user: '{"id":1}',
    })
  })
})
