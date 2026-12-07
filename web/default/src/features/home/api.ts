import { api } from '@/lib/api'

import type { HomePageContentResponse, HomeStatsResponse } from './types'

export async function getHomePageContent(): Promise<HomePageContentResponse> {
  const response = await api.get('/api/home_page_content')
  return response.data
}

// The stats are optional decoration: the endpoint answers 403 while the
// pricing or rankings module is off, and the sections render without them.
export async function getHomeStats(): Promise<HomeStatsResponse> {
  const response = await api.get('/api/home/stats', {
    skipBusinessError: true,
    skipErrorHandler: true,
  })
  return response.data
}
