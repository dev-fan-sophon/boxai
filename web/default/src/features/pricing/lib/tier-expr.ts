import { BILLING_CACHE_VAR_MAP } from './billing-expr'

export const CACHE_MODE_TIMED = 'timed'
export const CACHE_MODE_OPENAI_TTL = 'openai_ttl'
export const CACHE_MODE_GENERIC = 'generic'
export type CacheMode =
  | typeof CACHE_MODE_TIMED
  | typeof CACHE_MODE_OPENAI_TTL
  | typeof CACHE_MODE_GENERIC

/** An unpriced OpenAI 12h cache write costs this multiple of the `cc` price. */
export const OPENAI_CACHE_CREATION_12H_MULTIPLIER = 2

export type TierConditionInput = {
  var: 'p' | 'c' | 'len'
  op: '<' | '<=' | '>' | '>='
  value: number | string
}

export type VisualTier = {
  label: string
  conditions: TierConditionInput[]
  input_unit_cost: number
  output_unit_cost: number
  cache_mode: CacheMode
  cache_read_unit_cost?: number
  cache_create_unit_cost?: number
  cache_create_1h_unit_cost?: number
  cache_create_12h_unit_cost?: number
  image_unit_cost?: number
  image_output_unit_cost?: number
  audio_input_unit_cost?: number
  audio_output_unit_cost?: number
  [field: string]: unknown
}

export type VisualConfig = {
  tiers: VisualTier[]
}

export function getTierCacheMode(
  tier: Partial<VisualTier> | null | undefined
): CacheMode {
  if (tier?.cache_mode === CACHE_MODE_TIMED) return CACHE_MODE_TIMED
  if (tier?.cache_mode === CACHE_MODE_OPENAI_TTL) return CACHE_MODE_OPENAI_TTL
  if (tier?.cache_mode === CACHE_MODE_GENERIC) return CACHE_MODE_GENERIC
  if (Number(tier?.cache_create_1h_unit_cost) > 0) return CACHE_MODE_TIMED
  if (Number(tier?.cache_create_12h_unit_cost) > 0) return CACHE_MODE_OPENAI_TTL
  return CACHE_MODE_GENERIC
}

export function normalizeVisualTier(
  tier: Partial<VisualTier> = {}
): VisualTier {
  return {
    label: tier.label ?? '',
    input_unit_cost: Number(tier.input_unit_cost) || 0,
    output_unit_cost: Number(tier.output_unit_cost) || 0,
    cache_mode: getTierCacheMode(tier),
    conditions: Array.isArray(tier.conditions) ? tier.conditions : [],
    ...tier,
    cache_read_unit_cost: Number(tier.cache_read_unit_cost) || 0,
    cache_create_unit_cost: Number(tier.cache_create_unit_cost) || 0,
    cache_create_1h_unit_cost: Number(tier.cache_create_1h_unit_cost) || 0,
    cache_create_12h_unit_cost: Number(tier.cache_create_12h_unit_cost) || 0,
    image_unit_cost: Number(tier.image_unit_cost) || 0,
    image_output_unit_cost: Number(tier.image_output_unit_cost) || 0,
    audio_input_unit_cost: Number(tier.audio_input_unit_cost) || 0,
    audio_output_unit_cost: Number(tier.audio_output_unit_cost) || 0,
  }
}

export function createDefaultVisualConfig(): VisualConfig {
  return {
    tiers: [
      normalizeVisualTier({
        conditions: [],
        input_unit_cost: 0,
        output_unit_cost: 0,
        label: 'base',
        cache_mode: CACHE_MODE_GENERIC,
      }),
    ],
  }
}

export function normalizeVisualConfig(
  config: VisualConfig | null | undefined
): VisualConfig {
  if (!config || !Array.isArray(config.tiers) || config.tiers.length === 0) {
    return createDefaultVisualConfig()
  }
  return {
    ...config,
    tiers: config.tiers.map((tier) => normalizeVisualTier(tier)),
  }
}

function buildConditionStr(conditions: TierConditionInput[]): string {
  if (!conditions || conditions.length === 0) return ''
  return conditions
    .filter((c) => c.var && c.op && c.value != null && c.value !== '')
    .map((c) => `${c.var} ${c.op} ${c.value}`)
    .join(' && ')
}

function buildTierBodyExpr(tier: VisualTier): string {
  const parts: string[] = []
  const ic = Number(tier.input_unit_cost) || 0
  const oc = Number(tier.output_unit_cost) || 0
  parts.push(`p * ${ic}`)
  parts.push(`c * ${oc}`)
  for (const cv of BILLING_CACHE_VAR_MAP) {
    const v = Number((tier as Record<string, unknown>)[cv.field]) || 0
    if (v !== 0) parts.push(`${cv.exprVar} * ${v}`)
  }
  return parts.join(' + ')
}

export function generateExprFromVisualConfig(
  config: VisualConfig | null | undefined
): string {
  if (!config || !config.tiers || config.tiers.length === 0) {
    return 'p * 0 + c * 0'
  }
  const tiers = config.tiers

  if (tiers.length === 1) {
    const tier = tiers[0]
    const label = tier.label || 'default'
    const body = `tier("${label}", ${buildTierBodyExpr(tier)})`
    const cond = buildConditionStr(tier.conditions)
    if (cond) {
      return `${cond} ? ${body} : p * 0 + c * 0`
    }
    return body
  }

  const parts: string[] = []
  for (let i = 0; i < tiers.length; i++) {
    const tier = tiers[i]
    const label = tier.label || `tier_${i + 1}`
    const body = `tier("${label}", ${buildTierBodyExpr(tier)})`
    const cond = buildConditionStr(tier.conditions)

    if (i < tiers.length - 1 && cond) {
      parts.push(`${cond} ? ${body}`)
    } else {
      parts.push(body)
    }
  }
  return parts.join(' : ')
}

export function tryParseVisualConfig(
  exprStr: string | null | undefined
): VisualConfig | null {
  if (!exprStr) return null
  try {
    let body = exprStr
    const versionMatch = body.match(/^v\d+:([\s\S]*)$/)
    if (versionMatch) body = versionMatch[1]
    const cacheVarNames = BILLING_CACHE_VAR_MAP.map((cv) => cv.exprVar)
    const optCacheStr = cacheVarNames
      .map((v) => `(?:\\s*\\+\\s*${v}\\s*\\*\\s*([\\d.eE+-]+))?`)
      .join('')

    const bodyPat = `p\\s*\\*\\s*([\\d.eE+-]+)\\s*\\+\\s*c\\s*\\*\\s*([\\d.eE+-]+)${optCacheStr}`

    const singleRe = new RegExp(`^tier\\("([^"]*)",\\s*${bodyPat}\\)$`)
    const simple = body.match(singleRe)
    if (simple) {
      const tier: Record<string, unknown> = {
        conditions: [],
        input_unit_cost: Number(simple[2]),
        output_unit_cost: Number(simple[3]),
        label: simple[1],
      }
      BILLING_CACHE_VAR_MAP.forEach((cv, i) => {
        const val = simple[4 + i]
        if (val != null) tier[cv.field] = Number(val)
      })
      return normalizeVisualConfig({
        tiers: [normalizeVisualTier(tier as Partial<VisualTier>)],
      })
    }

    const condGroup =
      `((?:(?:p|c|len)\\s*(?:<|<=|>|>=)\\s*[\\d.eE+]+)` +
      `(?:\\s*&&\\s*(?:p|c|len)\\s*(?:<|<=|>|>=)\\s*[\\d.eE+]+)*)`
    const tierRe = new RegExp(
      `(?:${condGroup}\\s*\\?\\s*)?tier\\("([^"]*)",\\s*${bodyPat}\\)`,
      'g'
    )
    const tiers: VisualTier[] = []
    let match: RegExpExecArray | null
    while ((match = tierRe.exec(body)) !== null) {
      const condStr = match[1] || ''
      const conditions: TierConditionInput[] = []
      if (condStr) {
        for (const cp of condStr.split(/\s*&&\s*/)) {
          const cm = cp.trim().match(/^(p|c|len)\s*(<|<=|>|>=)\s*([\d.eE+]+)$/)
          if (cm) {
            conditions.push({
              var: cm[1] as TierConditionInput['var'],
              op: cm[2] as TierConditionInput['op'],
              value: Number(cm[3]),
            })
          }
        }
      }
      const tier: Record<string, unknown> = {
        conditions,
        input_unit_cost: Number(match[3]),
        output_unit_cost: Number(match[4]),
        label: match[2],
      }
      const m = match
      BILLING_CACHE_VAR_MAP.forEach((cv, i) => {
        const val = m[5 + i]
        if (val != null) tier[cv.field] = Number(val)
      })
      tiers.push(normalizeVisualTier(tier as Partial<VisualTier>))
    }
    if (tiers.length === 0) return null

    const cfg = normalizeVisualConfig({ tiers })
    const regenerated = generateExprFromVisualConfig(cfg)
    if (regenerated.replaceAll(/\s+/g, '') !== body.replaceAll(/\s+/g, '')) {
      return null
    }
    return cfg
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Local cost evaluator (for the estimator preview)
// ---------------------------------------------------------------------------

const ESTIMATOR_VARS = [
  { var: 'cr', stateKey: 'cacheReadTokens' },
  { var: 'cc', stateKey: 'cacheCreateTokens' },
  { var: 'cc1h', stateKey: 'cacheCreate1hTokens' },
  { var: 'cc12h', stateKey: 'cacheCreate12hTokens' },
  { var: 'img', stateKey: 'imageTokens' },
  { var: 'img_o', stateKey: 'imageOutputTokens' },
  { var: 'ai', stateKey: 'audioInputTokens' },
  { var: 'ao', stateKey: 'audioOutputTokens' },
] as const

export type ExtraTokenValues = Record<
  (typeof ESTIMATOR_VARS)[number]['stateKey'],
  number
>

export type EvalResult = {
  cost: number
  matchedTier: string
  error: string | null
}

type ExprValue = number | string | boolean

type ExprToken =
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'ident'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'punct'; value: '(' | ')' | ',' | '?' | ':' }
  | { kind: 'eof' }

type ExprNode =
  | { kind: 'literal'; value: ExprValue }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: '+' | '-' | '!'; arg: ExprNode }
  | { kind: 'binary'; op: string; left: ExprNode; right: ExprNode }
  | {
      kind: 'conditional'
      cond: ExprNode
      whenTrue: ExprNode
      whenFalse: ExprNode
    }
  | { kind: 'call'; callee: string; args: ExprNode[] }

const ALLOWED_FUNCTIONS = new Set([
  'tier',
  'max',
  'min',
  'abs',
  'ceil',
  'floor',
])

function tokenizeExpr(input: string): ExprToken[] {
  const tokens: ExprToken[] = []
  let i = 0

  while (i < input.length) {
    const ch = input[i]
    if (/\s/.test(ch)) {
      i++
      continue
    }

    if (ch === '"' || ch === "'") {
      const quote = ch
      i++
      let value = ''
      let closed = false
      while (i < input.length) {
        const cur = input[i]
        if (cur === '\\') {
          i++
          if (i >= input.length) {
            throw new Error('Unterminated escape sequence in string literal')
          }
          const esc = input[i]
          if (esc === 'n') value += '\n'
          else if (esc === 't') value += '\t'
          else value += esc
          i++
          continue
        }
        if (cur === quote) {
          i++
          closed = true
          break
        }
        value += cur
        i++
      }
      if (!closed) {
        throw new Error('Unterminated string literal')
      }
      tokens.push({ kind: 'string', value })
      continue
    }

    if (
      (ch >= '0' && ch <= '9') ||
      (ch === '.' &&
        i + 1 < input.length &&
        input[i + 1] >= '0' &&
        input[i + 1] <= '9')
    ) {
      const rest = input.slice(i)
      const match = rest.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/)
      if (!match) {
        throw new Error(`Invalid number near "${rest.slice(0, 16)}"`)
      }
      const num = Number(match[0])
      if (!Number.isFinite(num)) {
        throw new Error(`Number out of range: ${match[0]}`)
      }
      tokens.push({ kind: 'number', value: num })
      i += match[0].length
      continue
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const rest = input.slice(i)
      const match = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/)
      const ident = match ? match[0] : ch
      if (ident === 'true') {
        tokens.push({ kind: 'boolean', value: true })
      } else if (ident === 'false') {
        tokens.push({ kind: 'boolean', value: false })
      } else {
        tokens.push({ kind: 'ident', value: ident })
      }
      i += ident.length
      continue
    }

    const two = input.slice(i, i + 2)
    if (
      two === '&&' ||
      two === '||' ||
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>='
    ) {
      tokens.push({ kind: 'op', value: two })
      i += 2
      continue
    }

    if (
      ch === '+' ||
      ch === '-' ||
      ch === '*' ||
      ch === '/' ||
      ch === '%' ||
      ch === '<' ||
      ch === '>' ||
      ch === '!'
    ) {
      tokens.push({ kind: 'op', value: ch })
      i++
      continue
    }

    if (ch === '(' || ch === ')' || ch === ',' || ch === '?' || ch === ':') {
      tokens.push({ kind: 'punct', value: ch })
      i++
      continue
    }

    throw new Error(`Unexpected character "${ch}" in expression`)
  }

  tokens.push({ kind: 'eof' })
  return tokens
}

function parseExprTokens(tokens: ExprToken[]): ExprNode {
  let pos = 0

  const peek = (): ExprToken => tokens[pos]
  const consume = (): ExprToken => {
    const tok = tokens[pos]
    pos++
    return tok
  }

  const expectPunct = (ch: '(' | ')' | ',' | '?' | ':') => {
    const tok = consume()
    if (tok.kind !== 'punct' || tok.value !== ch) {
      throw new Error(`Expected "${ch}" in expression`)
    }
  }

  const matchOp = (...ops: string[]): string | null => {
    const tok = peek()
    if (tok.kind === 'op' && ops.includes(tok.value)) {
      pos++
      return tok.value
    }
    return null
  }

  const parseConditional = (): ExprNode => {
    const cond = parseLogicalOr()
    const tok = peek()
    if (tok.kind === 'punct' && tok.value === '?') {
      consume()
      const whenTrue = parseConditional()
      expectPunct(':')
      const whenFalse = parseConditional()
      return { kind: 'conditional', cond, whenTrue, whenFalse }
    }
    return cond
  }

  const parseLogicalOr = (): ExprNode => {
    let left = parseLogicalAnd()
    let op = matchOp('||')
    while (op !== null) {
      const right = parseLogicalAnd()
      left = { kind: 'binary', op, left, right }
      op = matchOp('||')
    }
    return left
  }

  const parseLogicalAnd = (): ExprNode => {
    let left = parseEquality()
    let op = matchOp('&&')
    while (op !== null) {
      const right = parseEquality()
      left = { kind: 'binary', op, left, right }
      op = matchOp('&&')
    }
    return left
  }

  const parseEquality = (): ExprNode => {
    let left = parseRelational()
    let op = matchOp('==', '!=')
    while (op !== null) {
      const right = parseRelational()
      left = { kind: 'binary', op, left, right }
      op = matchOp('==', '!=')
    }
    return left
  }

  const parseRelational = (): ExprNode => {
    let left = parseAdditive()
    let op = matchOp('<', '<=', '>', '>=')
    while (op !== null) {
      const right = parseAdditive()
      left = { kind: 'binary', op, left, right }
      op = matchOp('<', '<=', '>', '>=')
    }
    return left
  }

  const parseAdditive = (): ExprNode => {
    let left = parseMultiplicative()
    let op = matchOp('+', '-')
    while (op !== null) {
      const right = parseMultiplicative()
      left = { kind: 'binary', op, left, right }
      op = matchOp('+', '-')
    }
    return left
  }

  const parseMultiplicative = (): ExprNode => {
    let left = parseUnary()
    let op = matchOp('*', '/', '%')
    while (op !== null) {
      const right = parseUnary()
      left = { kind: 'binary', op, left, right }
      op = matchOp('*', '/', '%')
    }
    return left
  }

  const parseUnary = (): ExprNode => {
    const op = matchOp('+', '-', '!')
    if (op !== null) {
      return {
        kind: 'unary',
        op: op as '+' | '-' | '!',
        arg: parseUnary(),
      }
    }
    return parsePrimary()
  }

  const parsePrimary = (): ExprNode => {
    const tok = consume()
    if (
      tok.kind === 'number' ||
      tok.kind === 'string' ||
      tok.kind === 'boolean'
    ) {
      return { kind: 'literal', value: tok.value }
    }
    if (tok.kind === 'ident') {
      const next = peek()
      if (next.kind === 'punct' && next.value === '(') {
        if (!ALLOWED_FUNCTIONS.has(tok.value)) {
          throw new Error(`Unsupported function call: ${tok.value}`)
        }
        consume()
        const args: ExprNode[] = []
        const afterOpen = peek()
        if (!(afterOpen.kind === 'punct' && afterOpen.value === ')')) {
          while (true) {
            args.push(parseConditional())
            const sep = peek()
            if (sep.kind === 'punct' && sep.value === ',') {
              consume()
              continue
            }
            break
          }
        }
        expectPunct(')')
        return { kind: 'call', callee: tok.value, args }
      }
      return { kind: 'ident', name: tok.value }
    }
    if (tok.kind === 'punct' && tok.value === '(') {
      const inner = parseConditional()
      expectPunct(')')
      return inner
    }
    throw new Error('Unexpected token in expression')
  }

  const root = parseConditional()
  if (peek().kind !== 'eof') {
    throw new Error('Unexpected trailing token in expression')
  }
  return root
}

function evalExprAst(
  node: ExprNode,
  env: Record<string, number>,
  onTier: (name: string) => void
): ExprValue {
  switch (node.kind) {
    case 'literal':
      return node.value
    case 'ident':
      if (!Object.hasOwn(env, node.name)) {
        throw new Error(`Unknown identifier: ${node.name}`)
      }
      return env[node.name]
    case 'unary': {
      const v = evalExprAst(node.arg, env, onTier)
      if (node.op === '+') return Number(v)
      if (node.op === '-') return -Number(v)
      return !v
    }
    case 'conditional': {
      const condVal = evalExprAst(node.cond, env, onTier)
      if (condVal) {
        return evalExprAst(node.whenTrue, env, onTier)
      }
      return evalExprAst(node.whenFalse, env, onTier)
    }
    case 'binary': {
      if (node.op === '&&') {
        const left = evalExprAst(node.left, env, onTier)
        return left ? evalExprAst(node.right, env, onTier) : left
      }
      if (node.op === '||') {
        const left = evalExprAst(node.left, env, onTier)
        return left ? left : evalExprAst(node.right, env, onTier)
      }
      const left = evalExprAst(node.left, env, onTier)
      const right = evalExprAst(node.right, env, onTier)
      switch (node.op) {
        case '+':
          if (typeof left === 'string' && typeof right === 'string') {
            return left + right
          }
          return Number(left) + Number(right)
        case '-':
          return Number(left) - Number(right)
        case '*':
          return Number(left) * Number(right)
        case '/':
          return Number(left) / Number(right)
        case '%':
          return Number(left) % Number(right)
        case '<':
          return left < right
        case '<=':
          return left <= right
        case '>':
          return left > right
        case '>=':
          return left >= right
        case '==':
          return left === right
        case '!=':
          return left !== right
        default:
          throw new Error(`Unsupported operator: ${node.op}`)
      }
    }
    case 'call': {
      const vals = node.args.map((arg) => evalExprAst(arg, env, onTier))
      switch (node.callee) {
        case 'tier': {
          if (vals.length !== 2) {
            throw new Error('tier() requires 2 arguments')
          }
          onTier(String(vals[0]))
          return Number(vals[1])
        }
        case 'abs': {
          if (vals.length !== 1) throw new Error('abs() requires 1 argument')
          return Math.abs(Number(vals[0]))
        }
        case 'ceil': {
          if (vals.length !== 1) throw new Error('ceil() requires 1 argument')
          return Math.ceil(Number(vals[0]))
        }
        case 'floor': {
          if (vals.length !== 1) throw new Error('floor() requires 1 argument')
          return Math.floor(Number(vals[0]))
        }
        case 'max': {
          if (vals.length === 0) throw new Error('max() requires arguments')
          return Math.max(...vals.map((v) => Number(v)))
        }
        case 'min': {
          if (vals.length === 0) throw new Error('min() requires arguments')
          return Math.min(...vals.map((v) => Number(v)))
        }
        default:
          throw new Error(`Unsupported function call: ${node.callee}`)
      }
    }
  }
}

export function evalExprLocally(
  exprStr: string,
  promptTokens: number,
  completionTokens: number,
  extraTokenValues: ExtraTokenValues
): EvalResult {
  try {
    const trimmed = (exprStr || '').trim()
    if (!trimmed) {
      return { cost: 0, matchedTier: '', error: null }
    }
    const body = trimmed.replace(/^v\d+:/, '').trim()
    if (!body) {
      return { cost: 0, matchedTier: '', error: null }
    }
    let matchedTier = ''
    const cacheReadTokens = extraTokenValues.cacheReadTokens || 0
    const cacheCreateTokens = extraTokenValues.cacheCreateTokens || 0
    const cacheCreate1hTokens = extraTokenValues.cacheCreate1hTokens || 0
    const cacheCreate12hTokens = extraTokenValues.cacheCreate12hTokens || 0
    const len =
      promptTokens +
      cacheReadTokens +
      cacheCreateTokens +
      cacheCreate1hTokens +
      cacheCreate12hTokens
    const env: Record<string, number> = {
      p: promptTokens,
      c: completionTokens,
      len,
    }
    for (const field of ESTIMATOR_VARS) {
      env[field.var] = extraTokenValues[field.stateKey] || 0
    }
    // Like backend token normalization, a 12h cache write without its own
    // price joins cc at twice its count.
    if (cacheCreate12hTokens > 0 && !/\bcc12h\b/.test(body)) {
      env.cc =
        cacheCreateTokens +
        cacheCreate12hTokens * OPENAI_CACHE_CREATION_12H_MULTIPLIER
    }
    const tokens = tokenizeExpr(body)
    const ast = parseExprTokens(tokens)
    const raw = evalExprAst(ast, env, (name) => {
      matchedTier = name
    })
    const cost = Number(raw) || 0
    return { cost, matchedTier, error: null }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    return { cost: 0, matchedTier: '', error: message }
  }
}

export function exprUsesExtraVars(exprStr: string): boolean {
  if (!exprStr) return false
  const varNames = ESTIMATOR_VARS.map((f) => f.var).join('|')
  return new RegExp(`\\b(${varNames})\\b`).test(exprStr)
}

export const ESTIMATOR_EXTRA_FIELDS = ESTIMATOR_VARS
