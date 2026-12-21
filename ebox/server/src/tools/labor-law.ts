import { defineTool } from '@earendil-works/pi-durable'

import { expandQuery, findLaw, lawArticle, lawDocuments, searchLaw } from '../law.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/**
 * Search and read Vietnam's labour, social-insurance, employment and PIT
 * laws, article by article, from the public texts kept with Ebox. Answers
 * about the law cite the article and its source link.
 */
export function laborLawTools() {
  const documents = () =>
    lawDocuments()
      .map((document) => `${document.law_id}: ${document.law_title} (${document.number}, in force from ${document.effective_from})`)
      .join('; ')

  const search = defineTool({
    name: 'labor_law_search',
    description:
      'Search Vietnamese labour law by keywords: the Labour Code 2019, Social Insurance Law 2024, Employment Law 2025 (unemployment insurance), Decree 145/2020, the decree on foreign workers, and the PIT law. ' +
      'Search in Vietnamese with the words the law uses ("thời gian thử việc", "trợ cấp thôi việc"); accents are optional. Common English and Chinese HR terms are mapped to Vietnamese, others are not. ' +
      'Returns matching articles with a snippet; read the full article with labor_law_article before relying on it, and cite law, article, and source link.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number', description: 'How many articles, 1 to 20; 8 by default.' },
      },
      required: ['query'],
    } as const,
    replay: 'safe',
    execute: async ({ query, limit }) => {
      if (lawDocuments().length === 0) return text('The law texts are not installed on this server.', true)
      const wanted = String(query ?? '').trim().slice(0, 500)
      if (!wanted) return text('Give a query.', true)
      const count = typeof limit === 'number' && Number.isFinite(limit) ? Math.max(1, Math.min(20, Math.round(limit))) : 8
      const hits = searchLaw(wanted, count)
      const { expanded } = expandQuery(wanted)
      const searched = expanded.length > 0 ? `Searched also for: ${expanded.join('; ')}.\n` : ''
      if (hits.length === 0) {
        return text(`${searched}No article matches. Try the Vietnamese legal wording. Documents: ${documents()}`)
      }
      return text(
        searched +
          hits
            .map((hit) => `[${hit.law_id} · Điều ${hit.number}] ${hit.title} — ${hit.law_title}${hit.chapter ? `, ${hit.chapter}` : ''}\n${hit.snippet}\nSource: ${hit.source_url}`)
            .join('\n\n')
      )
    },
  })

  const article = defineTool({
    name: 'labor_law_article',
    description:
      'Read one article in full: law is a document id from labor_law_search (such as blld-2019), its number (45/2019/QH14), or its name; article is the article number.',
    parameters: {
      type: 'object',
      properties: { law: { type: 'string' }, article: { type: 'string' } },
      required: ['law', 'article'],
    } as const,
    replay: 'safe',
    execute: async ({ law, article: number }) => {
      const document = findLaw(String(law ?? ''))
      if (!document) return text(`No such document. Documents: ${documents()}`, true)
      const found = lawArticle(document.law_id, String(number ?? ''))
      if (!found) return text(`${document.law_title} has no article ${String(number)}; it has ${document.articles.length}.`, true)
      return text(
        `${found.law_title} (${found.law_number}), Điều ${found.number}. ${found.title}\n${found.chapter}\nIn force from ${found.effective_from}${document.note ? `. ${document.note}` : ''}\nSource: ${found.source_url}\n\n${found.text}`
      )
    },
  })

  return [search, article]
}
