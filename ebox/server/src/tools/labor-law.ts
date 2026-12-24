import { defineTool } from '@earendil-works/pi-durable'

import { expandQuery, findLaw, lawArticle, lawDocuments, searchLaw } from '../law.ts'

const text = (value: string, isError = false) => ({ output: [{ type: 'text' as const, text: value }], isError })

/**
 * Search and read the Vietnamese laws kept with Ebox, article by article:
 * labour, social insurance, employment, PIT, civil and commercial law,
 * enterprises, VAT, corporate income tax, tax administration, workplace
 * safety, trade unions, fire safety, foreigners' entry and residence, and
 * personal data. The names say labor_law_* because stored conversations
 * already call them so. Answers cite the article and its source link, and
 * a question the texts do not cover is said to be not covered.
 */
export function laborLawTools() {
  const documents = () =>
    lawDocuments()
      .map((document) => `${document.law_id}: ${document.law_title} (${document.number}, in force from ${document.effective_from})`)
      .join('; ')

  const search = defineTool({
    name: 'labor_law_search',
    description:
      'Search the Vietnamese laws Ebox keeps, by keywords: labour (Labour Code 2019, Decree 145/2020, the decree on foreign workers, Employment Law 2025 on unemployment insurance), Social Insurance Law 2024, PIT, Civil Code 2015 (contracts, deposits, penalties, power of attorney, limitation periods), Commercial Law, Enterprise Law, VAT, corporate income tax, Tax Administration Law, Occupational Safety and Health Law, Trade Union Law, fire prevention, foreigners\' entry, exit and residence (visas, temporary residence cards), and Personal Data Protection Law. ' +
      'Search in Vietnamese with the words the law uses ("thời gian thử việc", "phạt vi phạm hợp đồng", "vốn điều lệ"); accents are optional. Common English and Chinese terms are mapped to Vietnamese, others are not. ' +
      'Returns matching articles with a snippet; read the full article with labor_law_article before relying on it, and cite law, article, and source link. ' +
      'Other laws, decrees and circulars are not kept: when nothing here answers, say the texts Ebox keeps do not cover it instead of answering from memory.',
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
        return text(
          `${searched}No article in the texts Ebox keeps matches. Try once more with the Vietnamese legal wording; if that finds nothing either, tell the person the texts Ebox keeps do not cover this. Do not answer from memory or guess. Documents: ${documents()}`
        )
      }
      // Below 0.4 in every hit, the articles share a word or two with the question but are not about it;
      // questions the texts cover scored 0.45 or more when this was tuned on about 45 queries.
      const weak = Math.max(...hits.map((hit) => hit.coverage)) < 0.4
      return text(
        searched +
          (weak
            ? 'Only weak matches: these articles share few of the query\'s words and probably do not answer it. Unless one clearly does once read in full, tell the person the texts Ebox keeps do not cover this; do not guess.\n\n'
            : '') +
          hits
            .map((hit) => `[${hit.law_id} · Điều ${hit.number}] ${hit.title} — ${hit.law_title}${hit.chapter ? `, ${hit.chapter}` : ''}\n${hit.snippet}\nSource: ${hit.source_url}`)
            .join('\n\n') +
          (weak ? '' : '\n\nIf none of these articles answers the question, say the texts Ebox keeps do not cover it; do not answer from memory.')
      )
    },
  })

  const article = defineTool({
    name: 'labor_law_article',
    description:
      'Read one article in full from the Vietnamese laws Ebox keeps: law is a document id from labor_law_search (such as blld-2019 or ldn-2020), its number (45/2019/QH14), or its name; article is the article number (such as 36 or 16a).',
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
