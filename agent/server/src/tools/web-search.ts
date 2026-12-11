import { defineTool } from '@earendil-works/pi-durable'

import { config } from '../config.ts'

type TavilyRow = { title?: unknown; url?: unknown; content?: unknown }

export type SearchSource = { url: string; title: string; domain: string }

export function webSearchTool() {
  return defineTool({
    name: 'web_search',
    description:
      'Search the live web for current information, facts, and sources. ' +
      'Returns excerpts with their source links; cite the links you use.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'The search query, in the language of the expected sources',
        },
      },
      required: ['query'],
    } as const,
    replay: 'safe',
    execute: async ({ query }, _api, context) => {
      const signal = context.abortSignal
      const response = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.tavilyApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          query: query.trim().slice(0, 2000),
          search_depth: 'basic',
          max_results: 8,
        }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
          : AbortSignal.timeout(20_000),
      })
      if (!response.ok) {
        throw new Error(`web search responded ${response.status}`)
      }
      const body = (await response.json()) as { results?: unknown }
      const rows = Array.isArray(body.results) ? (body.results as TavilyRow[]) : []
      const sources: SearchSource[] = []
      const excerpts: string[] = []
      for (const row of rows) {
        if (typeof row.url !== 'string' || !URL.canParse(row.url)) continue
        const url = new URL(row.url)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
        const title =
          typeof row.title === 'string' && row.title.trim()
            ? row.title.trim().slice(0, 500)
            : url.hostname
        const content =
          typeof row.content === 'string' ? row.content.trim().slice(0, 4000) : ''
        sources.push({ url: url.href, title, domain: url.hostname })
        excerpts.push(
          `${sources.length}. ${title}\nURL: ${url.href}${content ? `\n${content}` : ''}`
        )
      }
      if (sources.length === 0) {
        throw new Error('web search returned no usable results')
      }
      return {
        output: [{ type: 'text', text: excerpts.join('\n\n') }],
        details: { sources },
      }
    },
  })
}
