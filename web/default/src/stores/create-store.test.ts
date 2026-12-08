import { afterEach, describe, expect, it } from 'vitest'

import { useCreateStore } from './create-store'

describe('useCreateStore studio UI defaults', () => {
  afterEach(() => {
    useCreateStore.getState().resetCreateData()
    useCreateStore.getState().setStudioTheme('dark')
    useCreateStore.getState().setFeedOrder('newest')
    useCreateStore.getState().setLibraryLayout('masonry')
  })

  it('defaults to dark gallery theme, newest-first feed, and masonry library', () => {
    const state = useCreateStore.getState()
    expect(state.studioTheme).toBe('dark')
    expect(state.feedOrder).toBe('newest')
    expect(state.libraryLayout).toBe('masonry')
  })

  it('toggles studio theme and updates feed order and library layout', () => {
    const store = useCreateStore.getState()
    store.toggleStudioTheme()
    expect(useCreateStore.getState().studioTheme).toBe('light')
    store.toggleStudioTheme()
    expect(useCreateStore.getState().studioTheme).toBe('dark')

    store.setFeedOrder('oldest')
    expect(useCreateStore.getState().feedOrder).toBe('oldest')

    store.setLibraryLayout('grid')
    expect(useCreateStore.getState().libraryLayout).toBe('grid')
  })
})
