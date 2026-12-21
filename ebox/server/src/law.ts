import { readdirSync, readFileSync } from 'node:fs'

/**
 * Vietnam's public labour-law texts, one JSON file per document in
 * data/law/, split into articles. Search is keyword BM25 over the
 * articles with Vietnamese diacritics folded away, so "thu viec" finds
 * "thử việc". English and Chinese queries go through a small list of
 * common HR terms mapped to their Vietnamese legal wording; anything
 * beyond it should be searched in Vietnamese, as the tool says.
 */

export type LawArticle = {
  law_id: string
  law_title: string
  /** The document's number, such as 45/2019/QH14. */
  law_number: string
  number: string
  title: string
  text: string
  chapter: string
  effective_from: string
  source_url: string
}

export type LawDocument = {
  law_id: string
  number: string
  law_title: string
  kind: string
  issued: string
  effective_from: string
  source_url: string
  retrieved: string
  note?: string
  aliases?: string[]
  articles: { number: string; title: string; chapter: string; text: string }[]
}

export type LawHit = Omit<LawArticle, 'text'> & { snippet: string; score: number }

const DIRECTORY = new URL('../data/law/', import.meta.url)

/** Folds Vietnamese to plain ASCII letters for matching: "Điều khoản" → "dieu khoan". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
}

const STOP = new Set(['va', 'cua', 'la', 'cac', 'nhung', 'duoc', 'cho', 'trong', 'theo', 'nay', 'co', 'voi', 'thi', 'khi', 'de', 'tai', 've', 'mot', 'hoac', 'den', 'tu', 'bi', 'da', 'o', 'the', 'of', 'and', 'or', 'a', 'an', 'in', 'to', 'for', 'is', 'what', 'how'])

const tokens = (text: string) => fold(text).split(/[^a-z0-9]+/).filter((token) => token && !STOP.has(token))

/** Common HR terms in English and Chinese, with the Vietnamese wording the law uses. */
export const SYNONYMS: [RegExp, string][] = [
  [/overtime|加班/i, 'làm thêm giờ'],
  [/annual leave|paid leave|年假|带薪假/i, 'nghỉ hằng năm'],
  [/probation|试用/i, 'thử việc'],
  [/maternity|pregnan|产假|怀孕|生育/i, 'thai sản lao động nữ mang thai'],
  [/sick|病假|疾病/i, 'ốm đau'],
  [/terminat|dismiss|fire[ds]?\b|layoff|解雇|辞退|解除|开除/i, 'chấm dứt hợp đồng lao động sa thải'],
  [/resign|quit|辞职|离职/i, 'người lao động đơn phương chấm dứt hợp đồng lao động'],
  [/severance|经济补偿|离职补偿/i, 'trợ cấp thôi việc'],
  [/redundan|job loss|裁员/i, 'trợ cấp mất việc làm'],
  [/minimum wage|最低工资/i, 'lương tối thiểu'],
  [/salary|wage|pay\b|payroll|工资|薪资|薪酬/i, 'tiền lương'],
  [/social insurance|社保|社会保险/i, 'bảo hiểm xã hội'],
  [/health insurance|医保|医疗保险/i, 'bảo hiểm y tế'],
  [/unemployment|失业/i, 'bảo hiểm thất nghiệp trợ cấp thất nghiệp'],
  [/work permit|劳动许可|工作许可/i, 'giấy phép lao động'],
  [/foreign|expat|外籍|外国/i, 'người lao động nước ngoài'],
  [/contract|合同/i, 'hợp đồng lao động'],
  [/disciplin|处分|纪律/i, 'kỷ luật lao động'],
  [/working hours|work hours|工时|工作时间/i, 'thời giờ làm việc'],
  [/holiday|public holiday|tet\b|节假日|春节|法定假/i, 'nghỉ lễ tết'],
  [/income tax|\bpit\b|个税|个人所得税/i, 'thuế thu nhập cá nhân'],
  [/dependen|赡养|抚养/i, 'người phụ thuộc'],
  [/deduction|扣除/i, 'giảm trừ gia cảnh'],
  [/retire|pension|退休|养老/i, 'nghỉ hưu hưu trí'],
  [/night|夜班|夜间/i, 'làm việc vào ban đêm'],
  [/bonus|奖金/i, 'thưởng'],
  [/union|工会/i, 'công đoàn'],
  [/minor|child|未成年/i, 'lao động chưa thành niên'],
  [/strike|罢工/i, 'đình công'],
  [/dispute|争议|仲裁/i, 'tranh chấp lao động'],
  [/internal rules|work rules|规章|内部规定/i, 'nội quy lao động'],
  [/notice|提前通知|通知期/i, 'báo trước'],
  [/allowance|补贴|津贴/i, 'phụ cấp'],
  [/compensation|damages|赔偿/i, 'bồi thường'],
  [/accident|工伤/i, 'tai nạn lao động'],
]

type Indexed = { article: LawArticle; terms: Map<string, number>; length: number }

let cache: { documents: LawDocument[]; index: Indexed[]; df: Map<string, number>; average: number } | undefined

/** The documents in data/law/, read once. An install without them has none. */
export function lawDocuments(): LawDocument[] {
  return corpus().documents
}

function corpus() {
  if (cache) return cache
  let names: string[] = []
  try {
    names = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')).sort()
  } catch {
    names = []
  }
  const documents = names.map((name) => JSON.parse(readFileSync(new URL(name, DIRECTORY), 'utf8')) as LawDocument)
  const index: Indexed[] = []
  const df = new Map<string, number>()
  for (const document of documents) {
    for (const item of document.articles) {
      const article: LawArticle = {
        law_id: document.law_id,
        law_title: document.law_title,
        law_number: document.number,
        number: item.number,
        title: item.title,
        text: item.text,
        chapter: item.chapter,
        effective_from: document.effective_from,
        source_url: document.source_url,
      }
      // The title counts twice: it names what the article is about.
      const words = [...tokens(item.title), ...tokens(item.title), ...tokens(item.text)]
      const terms = new Map<string, number>()
      for (let i = 0; i < words.length; i++) {
        terms.set(words[i]!, (terms.get(words[i]!) ?? 0) + 1)
        // Pairs of syllables, so "thu viec" outranks articles with "thu" and "viec" apart.
        if (i + 1 < words.length) terms.set(`${words[i]} ${words[i + 1]}`, (terms.get(`${words[i]} ${words[i + 1]}`) ?? 0) + 1)
      }
      for (const term of terms.keys()) df.set(term, (df.get(term) ?? 0) + 1)
      index.push({ article, terms, length: words.length })
    }
  }
  const average = index.reduce((sum, item) => sum + item.length, 0) / Math.max(1, index.length)
  cache = { documents, index, df, average }
  return cache
}

/** The Vietnamese words a query is searched with: itself, plus the legal wording of the HR terms it uses. */
export function expandQuery(query: string): { text: string; expanded: string[] } {
  const expanded = SYNONYMS.filter(([pattern]) => pattern.test(query)).map(([, words]) => words)
  return { text: [query, ...expanded].join(' '), expanded }
}

function snippetOf(text: string, terms: string[], size = 360): string {
  const lines = text.split('\n')
  let best = lines[0] ?? ''
  let bestScore = -1
  for (const line of lines) {
    const folded = fold(line)
    const score = terms.reduce((sum, term) => sum + (folded.includes(term) ? (term.includes(' ') ? 3 : 1) : 0), 0)
    if (score > bestScore) {
      best = line
      bestScore = score
    }
  }
  return Array.from(best).length > size ? `${Array.from(best).slice(0, size).join('')}…` : best
}

/** Articles ranked by BM25 for `query`, best first. */
export function searchLaw(query: string, limit = 8): LawHit[] {
  const { index, df, average } = corpus()
  const words = tokens(expandQuery(query).text)
  const terms = [...new Set([...words, ...words.slice(0, -1).map((word, i) => `${word} ${words[i + 1]}`)])]
  if (terms.length === 0 || index.length === 0) return []
  const k1 = 1.2
  const b = 0.75
  const hits: LawHit[] = []
  for (const item of index) {
    let score = 0
    for (const term of terms) {
      const frequency = item.terms.get(term)
      if (!frequency) continue
      const n = df.get(term) ?? 0
      const idf = Math.log(1 + (index.length - n + 0.5) / (n + 0.5))
      const weight = term.includes(' ') ? 1.5 : 1
      score += weight * idf * ((frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * item.length) / average)))
    }
    if (score <= 0) continue
    const { text, ...rest } = item.article
    hits.push({ ...rest, snippet: snippetOf(text, terms), score: Math.round(score * 100) / 100 })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(limit, 30)))
}

/** The document a person or the agent names: its id, its number, or a known name such as "Bộ luật Lao động". */
export function findLaw(name: string): LawDocument | undefined {
  const wanted = fold(name).replace(/\s+/g, ' ').trim()
  const documents = corpus().documents
  return (
    documents.find((document) => document.law_id === wanted || fold(document.number) === wanted) ??
    documents.find((document) => wanted.includes(fold(document.number))) ??
    documents.find((document) => (document.aliases ?? []).some((alias) => wanted.includes(fold(alias)) || fold(alias).includes(wanted))) ??
    documents.find((document) => fold(document.law_title).includes(wanted))
  )
}

/** One article of a document, by its number ("36" or "Điều 36"). */
export function lawArticle(name: string, number: string): LawArticle | undefined {
  const document = findLaw(name)
  if (!document) return undefined
  const wanted = fold(number).replace(/^dieu\s*/, '').replace(/\.$/, '').trim()
  return corpus().index.find((item) => item.article.law_id === document.law_id && fold(item.article.number) === wanted)?.article
}
