import { readdirSync, readFileSync } from 'node:fs'

/**
 * Vietnam's public legal texts kept with Ebox: labour, social insurance,
 * civil and commercial law, enterprises, tax, workplace safety, trade
 * unions, fire safety, foreigners' residence and personal data. One JSON
 * file per document in data/law/, split into articles. Search is keyword
 * BM25 over the articles with Vietnamese diacritics folded away, so "thu
 * viec" finds "thử việc". English and Chinese queries go through a list of
 * common terms mapped to their Vietnamese legal wording; anything beyond it
 * should be searched in Vietnamese, as the tool says.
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

export type LawHit = Omit<LawArticle, 'text'> & {
  snippet: string
  score: number
  /** How much of the query's wording, after expansion, the article contains, 0 to 1: below 0.4 it likely does not answer. */
  coverage: number
}

const DIRECTORY = new URL('../data/law/', import.meta.url)

/** Folds Vietnamese to plain ASCII letters for matching: "Điều khoản" → "dieu khoan". */
export function fold(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
}

// Folded syllables that are also legal words stay searchable: "co" (cổ đông), "tai" (tai nạn), "thi" (thị thực), "the" (thẻ), "an" (an toàn), "tu" (đầu tư).
const STOP = new Set(['va', 'cua', 'la', 'cac', 'nhung', 'duoc', 'cho', 'trong', 'theo', 'nay', 'voi', 'khi', 've', 'mot', 'hoac', 'da', 'o', 'of', 'and', 'or', 'a', 'in', 'for', 'is', 'what', 'how'])

/** Vietnamese and English question words, folded. */
const QUESTION = /\b(bao lau|bao nhieu|nhu the nao|the nao|la gi|co phai|khong|khi nao|o dau|bao gio|may|gi|ai|nao|days?|months?|years?|much|many|long|when|which|who|does|should|must|can|per)\b/g

const tokens = (text: string) => fold(text).split(/[^a-z0-9]+/).filter((token) => token && !STOP.has(token))

/** A question about a commercial or civil deal rather than employment. */
const COMMERCIAL = String.raw`commercial|business deal|supplier|customer|client|buyer|seller|vendor|\bsales?\b|purchase|goods|\blease|\brent|\bloan|deposit|agency|franchise|商业|商事|商务|买卖|供货|供应商|客户|租赁|借款|货物|定金|订金|代理`
/** A question about immigration rather than foreign workers' permits. */
const IMMIGRATION = String.raw`visa|residen|entry|enter |exit|passport|immigra|签证|居留|入境|出境|护照|移民`
/** A question about employment. */
const LABOUR = String.raw`employ|labou?r|worker|staff|job|salary|wage|probation|劳动|劳务|雇|员工|职工|工资|试用`

/**
 * Common English and Chinese terms with the Vietnamese wording the law uses.
 * A contract is an employment contract when the query names employment (an
 * employee, salary, probation...) and no deal, and a contract in general
 * otherwise; termination and disputes count as employment unless the query
 * names a deal (a buyer, goods, a lease, a deposit...). So a commercial
 * contract question reaches the Civil Code and Commercial Law instead of the
 * Labour Code. A company is company law only when nothing names employment.
 */
export const SYNONYMS: [RegExp, string][] = [
  [/overtime|加班/i, 'làm thêm giờ'],
  [/annual leave|paid leave|年假|带薪假/i, 'nghỉ hằng năm'],
  [/probation|试用/i, 'thử việc'],
  [/maternity|pregnan|产假|怀孕|生育/i, 'thai sản lao động nữ mang thai'],
  [/sick|病假|疾病/i, 'ốm đau'],
  [new RegExp(String.raw`^(?![\s\S]*(${COMMERCIAL}))[\s\S]*(terminat|dismiss|\bfir(e|es|ed|ing)\b(?!\s*(safety|prevention|fighting|protection|alarm|drill|inspection|exit|extinguish|hazard|code|department|equipment|insurance))|layoff|解雇|辞退|解除|开除)`, 'i'), 'chấm dứt hợp đồng lao động sa thải'],
  [new RegExp(String.raw`^(?=[\s\S]*(${COMMERCIAL}))[\s\S]*(terminat|cancel|rescind|解除|终止|取消)`, 'i'), 'hủy bỏ hợp đồng đơn phương chấm dứt thực hiện hợp đồng'],
  [/misconduct|违纪|违反纪律/i, 'kỷ luật lao động sa thải'],
  [/resign|quit|辞职|离职/i, 'người lao động đơn phương chấm dứt hợp đồng lao động'],
  [/severance|经济补偿|离职补偿/i, 'trợ cấp thôi việc'],
  [/redundan|job loss|裁员/i, 'trợ cấp mất việc làm'],
  [/minimum wage|最低工资/i, 'lương tối thiểu'],
  [/salary|wage|pay\b|payroll|工资|薪资|薪酬/i, 'tiền lương'],
  [/social insurance|社保|社会保险/i, 'bảo hiểm xã hội'],
  [/health insurance|医保|医疗保险/i, 'bảo hiểm y tế'],
  [/contribution rate|premium|缴费|缴纳/i, 'mức đóng'],
  [/unemployment|失业/i, 'bảo hiểm thất nghiệp trợ cấp thất nghiệp'],
  [/work permit|劳动许可|工作许可/i, 'giấy phép lao động'],
  [new RegExp(String.raw`^(?![\s\S]*(${IMMIGRATION}))[\s\S]*(foreign|expat|外籍|外国)`, 'i'), 'người lao động nước ngoài'],
  [new RegExp(String.raw`^(?=[\s\S]*(${IMMIGRATION}))[\s\S]*(foreign|expat|外籍|外国)`, 'i'), 'người nước ngoài'],
  [new RegExp(String.raw`(employment|labou?r|work|job)\s+contract|劳动合同|雇佣合同|劳务合同|^(?=[\s\S]*(${LABOUR}))(?![\s\S]*(${COMMERCIAL}))[\s\S]*(contract|合同)`, 'i'), 'hợp đồng lao động'],
  [new RegExp(String.raw`^(?![\s\S]*((employment|labou?r|work|job)\s+contract|劳动合同|雇佣合同|劳务合同))(?=[\s\S]*(${COMMERCIAL})|(?![\s\S]*(${LABOUR})))[\s\S]*(contract|agreement|合同|协议)`, 'i'), 'hợp đồng'],
  [/disciplin|处分|纪律/i, 'kỷ luật lao động'],
  [/\brights?\b|权利|权益/i, 'quyền'],
  [/obligation|duties|义务/i, 'nghĩa vụ'],
  [/breach|违约/i, 'vi phạm hợp đồng'],
  [/penalt|违约金|罚则/i, 'phạt vi phạm mức phạt vi phạm'],
  [/\bcap\b|maximum|limit|上限|最高|最多|最长/i, 'tối đa không quá'],
  [/deposit|定金|订金|押金/i, 'đặt cọc'],
  [/power of attorney|authori[sz]ation|授权|委托书/i, 'ủy quyền đại diện theo ủy quyền'],
  [/force majeure|不可抗力/i, 'bất khả kháng'],
  [/limitation period|statute of limitation|诉讼时效|时效/i, 'thời hiệu khởi kiện'],
  [/interest rate|late payment interest|利率|利息/i, 'lãi suất tiền lãi'],
  [/guarantee|mortgage|collateral|security interest|担保|抵押|质押|保证人/i, 'bảo lãnh thế chấp cầm cố biện pháp bảo đảm'],
  [/inherit|testament|继承|遗嘱/i, 'thừa kế di chúc'],
  [/agency|agent\b|代理/i, 'đại lý thương mại'],
  [/franchis|特许经营/i, 'nhượng quyền thương mại'],
  [/sale of goods|purchase|买卖合同|货物买卖/i, 'mua bán hàng hóa'],
  // An employer is a company too: only a question that is not about employment is about company law.
  [new RegExp(String.raw`^(?![\s\S]*(${LABOUR}))[\s\S]*(compan|公司)`, 'i'), 'công ty'],
  [new RegExp(String.raw`^(?![\s\S]*(${LABOUR}))[\s\S]*(enterprise(?! income tax)|企业(?!所得税))`, 'i'), 'doanh nghiệp'],
  [/shareholder|stockholder|股东/i, 'cổ đông'],
  [/joint[- ]stock|股份公司|股份有限公司/i, 'công ty cổ phần'],
  [/\bllc\b|limited liability|有限责任公司|有限公司/i, 'công ty trách nhiệm hữu hạn'],
  [/charter capital|registered capital|注册资本|注册资金/i, 'vốn điều lệ'],
  [/capital contribution|contribute capital|出资|实缴/i, 'góp vốn'],
  [/legal representative|法定代表人|法人代表/i, 'người đại diện theo pháp luật'],
  [/board of directors|董事会/i, 'hội đồng quản trị'],
  [/general meeting|股东大会|股东会/i, 'đại hội đồng cổ đông hội đồng thành viên'],
  [/dividend|分红|股息/i, 'cổ tức'],
  [/dissol|解散|注销/i, 'giải thể doanh nghiệp'],
  [/business registration|business licen[cs]e|营业执照|工商登记/i, 'đăng ký doanh nghiệp'],
  [/branch|分公司/i, 'chi nhánh'],
  [/representative office|代表处/i, 'văn phòng đại diện'],
  [/invoice|发票/i, 'hóa đơn hóa đơn điện tử'],
  [/\bvat\b|value[- ]added|增值税/i, 'thuế giá trị gia tăng'],
  [/(tax|vat|cit)\s+rates?|税率/i, 'mức thuế suất'],
  [/corporate income tax|\bcit\b|enterprise income tax|企业所得税/i, 'thuế thu nhập doanh nghiệp'],
  [/tax registration|tax code|税务登记|税号/i, 'đăng ký thuế mã số thuế'],
  [/tax return|tax declaration|file tax|报税|纳税申报|税务申报/i, 'khai thuế hồ sơ khai thuế'],
  [/tax refund|退税/i, 'hoàn thuế'],
  [/late payment|滞纳金/i, 'tiền chậm nộp'],
  [/finali[sz]ation|汇算/i, 'quyết toán thuế'],
  [/tax administration|tax authorit|税务局|征管/i, 'quản lý thuế cơ quan thuế'],
  [/fire (safety|prevention|fighting|protection|alarm|drill|inspection|exit|extinguish|hazard|code|equipment)|firefight|消防|防火|火灾/i, 'phòng cháy chữa cháy'],
  [/personal data|data protection|privacy|个人信息|个人数据|隐私|数据保护/i, 'bảo vệ dữ liệu cá nhân'],
  [/consent|同意/i, 'sự đồng ý'],
  [/cross[- ]border|跨境|出境数据/i, 'chuyển dữ liệu cá nhân xuyên biên giới'],
  [/data breach|leak|泄露/i, 'vi phạm quy định bảo vệ dữ liệu cá nhân'],
  [/visa|签证/i, 'thị thực'],
  [/extension|extend|renew|延期|续签/i, 'gia hạn'],
  [/temporary residen|\btrc\b|residence card|居留证|居留卡|临时居留|暂住/i, 'tạm trú thẻ tạm trú'],
  [/permanent residen|永久居留|永居/i, 'thường trú thẻ thường trú'],
  [/entry|入境/i, 'nhập cảnh'],
  [/\bexit\b|出境/i, 'xuất cảnh'],
  [/passport|护照/i, 'hộ chiếu'],
  [/occupational safety|workplace safety|\bosh\b|安全生产|劳动安全|职业安全/i, 'an toàn, vệ sinh lao động'],
  [/occupational disease|职业病/i, 'bệnh nghề nghiệp'],
  [new RegExp(String.raw`^(?=[\s\S]*(${COMMERCIAL}))[\s\S]*(dispute|争议|纠纷|仲裁)`, 'i'), 'tranh chấp giải quyết tranh chấp thương mại'],
  [/working hours|work hours|工时|工作时间/i, 'thời giờ làm việc'],
  [/holiday|public holiday|tet\b|节假日|春节|法定假/i, 'nghỉ lễ tết'],
  [/(?<!(corporate|enterprise|company) )income tax|\bpit\b|个税|个人所得税/i, 'thuế thu nhập cá nhân'],
  [/dependen|赡养|抚养/i, 'người phụ thuộc'],
  [/deduction|扣除/i, 'giảm trừ gia cảnh'],
  [/retire|pension|退休|养老/i, 'nghỉ hưu hưu trí'],
  [/night|夜班|夜间/i, 'làm việc vào ban đêm'],
  [/bonus|奖金/i, 'thưởng'],
  [/union|工会/i, 'công đoàn'],
  [/union (fee|dues|fund)|工会经费|工会会费/i, 'kinh phí công đoàn đoàn phí công đoàn'],
  [/minor|child|未成年/i, 'lao động chưa thành niên'],
  [/strike|罢工/i, 'đình công'],
  [new RegExp(String.raw`^(?![\s\S]*(${COMMERCIAL}))[\s\S]*(dispute|争议|纠纷|仲裁)`, 'i'), 'tranh chấp lao động'],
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
  const { text: searched, expanded } = expandQuery(query)
  const words = tokens(searched)
  const terms = [...new Set([...words, ...words.slice(0, -1).map((word, i) => `${word} ${words[i + 1]}`)])]
  if (terms.length === 0 || index.length === 0) return []
  // Coverage counts the Vietnamese wording of each mapped term (by its syllable pairs) and the query's own
  // words the texts know; words the texts never use count only when nothing was mapped, since then they are
  // what the person asked about. Question words such as "bao lâu" do not count.
  const own = tokens(fold(query).replace(QUESTION, ' ')).filter((word) => expanded.length === 0 || df.has(word))
  // Only pairs some text uses count: "tranh chấp giải quyết" joins two wordings and "chap giai" is in no text.
  // A phrase none of whose pairs any text uses ("bằng sáng chế") is a wording the texts do not have.
  const units = [own, ...expanded.map(tokens)]
    .filter((parts) => parts.length > 0)
    .map((parts) => ({ parts, pairs: parts.slice(0, -1).map((part, i) => `${part} ${parts[i + 1]}`).filter((pair) => df.has(pair)) }))
  const k1 = 1.2
  const b = 0.75
  const scored: { item: Indexed; score: number }[] = []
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
    if (score > 0) scored.push({ item, score })
  }
  return scored
    .sort((x, y) => y.score - x.score)
    .slice(0, Math.max(1, Math.min(limit, 30)))
    .map(({ item, score }) => {
      // Folded syllables collide ("nhan" is nhân, nhận and nhãn), so a phrase counts a quarter by its
      // syllables and three quarters by its syllable pairs: sharing loose syllables is not a match.
      let covered = 0
      for (const { parts, pairs } of units) {
        const syllables = parts.filter((part) => item.terms.has(part)).length / parts.length
        const paired = pairs.length === 0 ? 0 : pairs.filter((pair) => item.terms.has(pair)).length / pairs.length
        covered += parts.length === 1 ? syllables : syllables / 4 + (3 * paired) / 4
      }
      const { text, ...rest } = item.article
      const coverage = units.length === 0 ? 1 : covered / units.length
      return { ...rest, snippet: snippetOf(text, terms), score: Math.round(score * 100) / 100, coverage: Math.round(coverage * 100) / 100 }
    })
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
