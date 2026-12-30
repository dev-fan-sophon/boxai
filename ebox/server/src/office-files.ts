import { crc32, deflateRawSync } from 'node:zlib'

import { decodeText, parseCsv, unzip, xlsxSheets, xmlText } from './payslips.ts'

/**
 * Word and Excel files without an office suite: what the page shows of one, and changes to its words
 * and cells that leave everything else in the file, such as fonts, borders and other sheets, as it was.
 */

export type Block = { type: 'text' | 'heading'; text: string } | { type: 'table'; rows: string[][] }
export type SheetView = { name: string; rows: string[][]; more: boolean }
/** How the page shows a file. The content routes serve images and PDFs; `none` can only be downloaded. */
export type Preview =
  | { kind: 'image' | 'pdf' | 'none' }
  | { kind: 'sheets'; sheets: SheetView[] }
  | { kind: 'document'; blocks: Block[]; more: boolean }
  | { kind: 'text'; text: string; markdown: boolean; more: boolean }

const MAX_SHEETS = 12
const MAX_SHOWN_ROWS = 500
const MAX_SHOWN_COLUMNS = 60
const MAX_BLOCKS = 2_000
const MAX_TEXT = 200_000

export class OfficeProblem extends Error {}

export const extensionOf = (name: string): string => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

// ---------------------------------------------------------------------------
// Showing

/** A stored number as its sheet displays it: dates, percentages, grouped thousands. */
function shown(value: number, format: string): string {
  const code = (format.split(';')[0] ?? '').replace(/"[^"]*"|\\.|\[[^\]]*\]|_./g, '')
  if (/[ymdhs]/i.test(code) && !/[#0]/.test(code)) {
    const moment = new Date(Math.round((value - 25_569) * 86_400_000))
    if (Number.isNaN(moment.getTime())) return String(value)
    const [day, time] = [moment.toISOString().slice(0, 10).split('-').reverse().join('/'), moment.toISOString().slice(11, 16)]
    if (!/[yd]/i.test(code) && /h|s/i.test(code)) return time
    if (!/d/i.test(code) && /y/i.test(code)) return day.slice(3)
    return /h/i.test(code) ? `${day} ${time}` : day
  }
  const decimals = /\.(0+)/.exec(code)?.[1]?.length
  if (code.includes('%')) return `${(value * 100).toFixed(decimals ?? 0)}%`
  if (code.includes(',')) return value.toLocaleString('en-US', { minimumFractionDigits: decimals ?? 0, maximumFractionDigits: decimals ?? 0 })
  // Excel hides the noise of binary fractions, such as 0.30000000000000004.
  return String(Number(value.toPrecision(15)))
}

function trimmed(name: string, rows: string[][]): SheetView {
  const kept = rows.slice(0, MAX_SHOWN_ROWS).map((row) => row.slice(0, MAX_SHOWN_COLUMNS))
  while (kept.length > 0 && kept.at(-1)!.every((cell) => !cell)) kept.pop()
  const width = Math.max(0, ...kept.map((row) => row.findLastIndex((cell) => cell !== '') + 1))
  return { name, rows: kept.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? '')), more: rows.length > MAX_SHOWN_ROWS }
}

const PARAGRAPH = /<w:p(?=[\s>])(?:[^>]*\/>|[^>]*>[\s\S]*?<\/w:p>)/g
const runText = (xml: string) =>
  [...xml.matchAll(/<w:t(?=[\s>])[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*\/>/g)].map((match) => (match[2] ? (match[2] === 'tab' ? '\t' : '\n') : xmlText(match[1] ?? ''))).join('')
const paragraphs = (xml: string) => [...xml.matchAll(PARAGRAPH)].map((match) => match[0])

/** The end of the element that opens at `start`, counting the ones of its kind inside it. */
function closing(xml: string, start: number, tag: string): number {
  const marks = new RegExp(`<${tag}(?=[\\s>])[^>]*>|</${tag}>`, 'g')
  marks.lastIndex = start
  for (let depth = 0, mark = marks.exec(xml); mark; mark = marks.exec(xml)) {
    depth += mark[0].startsWith('</') ? -1 : 1
    if (depth === 0) return marks.lastIndex
  }
  return xml.length
}

function documentBlocks(xml: string): Block[] {
  const blocks: Block[] = []
  const words = (part: string) => {
    for (const paragraph of paragraphs(part)) {
      const text = runText(paragraph).trim()
      if (text) blocks.push({ type: /<w:pStyle w:val="(Heading|Title|[1-6]")/i.test(paragraph) ? 'heading' : 'text', text })
    }
  }
  const body = xml.slice(Math.max(0, xml.indexOf('<w:body')))
  let at = 0
  for (let table = body.search(/<w:tbl>/); table !== -1; ) {
    words(body.slice(at, table))
    at = closing(body, table, 'w:tbl')
    const rows = [...body.slice(table, at).matchAll(/<w:tr(?=[\s>])[\s\S]*?<\/w:tr>/g)].map((row) =>
      [...row[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>|<w:tc\s[\s\S]*?<\/w:tc>/g)].map((cell) => paragraphs(cell[0]).map(runText).join('\n').trim())
    )
    if (rows.some((row) => row.some(Boolean))) blocks.push({ type: 'table', rows })
    const next = body.slice(at).search(/<w:tbl>/)
    table = next === -1 ? -1 : at + next
  }
  words(body.slice(at))
  return blocks
}

/** What the page shows of a file. Pictures and PDFs are shown from their own address, so their bytes are not fetched. `text` is what was read of it, for kinds that cannot be shown themselves. */
export async function previewOf(file: { name: string; mime: string; text: string | null }, bytes: () => Promise<Uint8Array>): Promise<Preview> {
  const extension = extensionOf(file.name)
  if (/^image\/(png|jpe?g|webp|gif)$/i.test(file.mime)) return { kind: 'image' }
  if (file.mime === 'application/pdf' || extension === 'pdf') return { kind: 'pdf' }
  try {
    if (extension === 'xlsx' || extension === 'xlsm') return { kind: 'sheets', sheets: xlsxSheets(await bytes(), MAX_SHEETS, MAX_SHOWN_ROWS + 1, shown).map((sheet) => trimmed(sheet.name, sheet.rows)) }
    if (extension === 'csv' || extension === 'tsv') return { kind: 'sheets', sheets: [trimmed('', parseCsv(decodeText(await bytes())))] }
    if (extension === 'docx') {
      const xml = unzip(await bytes(), (name) => name === 'word/document.xml').get('word/document.xml')
      if (xml) {
        const blocks = documentBlocks(xml.toString('utf8'))
        return { kind: 'document', blocks: blocks.slice(0, MAX_BLOCKS), more: blocks.length > MAX_BLOCKS }
      }
    }
  } catch (error) {
    // A damaged or unusual file still shows the text that was read of it.
    console.error('ebox preview failed:', error)
  }
  const plain = /^(txt|md|markdown|json|log)$/.test(extension) || /^text\/(plain|markdown)/.test(file.mime)
  const text = file.text ?? (plain ? decodeText(await bytes()) : null)
  if (!text?.trim()) return { kind: 'none' }
  return { kind: 'text', text: text.slice(0, MAX_TEXT), markdown: extension === 'md' || !plain, more: text.length > MAX_TEXT }
}

// ---------------------------------------------------------------------------
// Changing

/** Words to replace in a document, or a cell to set in a sheet. */
export type FileEdit = { find: string; replace: string } | { sheet?: string; cell: string; value: string | number }
/** One change as a person reads it before confirming. */
export type FileChange = { where: string; before: string; after: string }

const escapeXml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A ZIP archive with these files. */
function zip(files: Map<string, Buffer>): Uint8Array<ArrayBuffer> {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const [name, raw] of files) {
    const data = deflateRawSync(raw)
    const label = Buffer.from(name, 'utf8')
    // Shared by both headers: version, UTF-8 names, deflate, a fixed date, checksum, sizes, name length.
    const common = Buffer.alloc(26)
    common.writeUInt16LE(20, 0)
    common.writeUInt16LE(0x0800, 2)
    common.writeUInt16LE(8, 4)
    common.writeUInt16LE(0x21, 8)
    common.writeUInt32LE(crc32(raw), 10)
    common.writeUInt32LE(data.length, 14)
    common.writeUInt32LE(raw.length, 18)
    common.writeUInt16LE(label.length, 22)
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, label, data])
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    centrals.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, tail, label]))
    locals.push(local)
    offset += local.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, directory, end]))
}

/** Replaces words inside one paragraph, also where they are split over several runs; the new words take the look of the first. */
function replaceInParagraph(paragraph: string, find: string, replace: string): string {
  const pieces = [...paragraph.matchAll(/<w:t(?=[\s>])[^>]*>([\s\S]*?)<\/w:t>/g)].map((match) => ({ start: match.index, end: match.index + match[0].length, text: xmlText(match[1]!), next: '' }))
  const owners = pieces.flatMap((piece) => Array.from({ length: piece.text.length }, () => piece))
  const whole = pieces.map((piece) => piece.text).join('')
  for (let at = 0; at < whole.length; ) {
    const found = whole.startsWith(find, at)
    owners[at]!.next += found ? replace : whole[at]
    at += found ? find.length : 1
  }
  return pieces.reduceRight((xml, piece) => (piece.next === piece.text ? xml : `${xml.slice(0, piece.start)}<w:t xml:space="preserve">${escapeXml(piece.next)}</w:t>${xml.slice(piece.end)}`), paragraph)
}

const wordsOf = (paragraph: string) => [...paragraph.matchAll(/<w:t(?=[\s>])[^>]*>([\s\S]*?)<\/w:t>/g)].map((match) => xmlText(match[1]!)).join('')

/** The first cell of the table row a paragraph lies in: it says which row a changed figure is on. */
function rowName(xml: string, at: number): string {
  const row = Math.max(xml.lastIndexOf('<w:tr>', at), xml.lastIndexOf('<w:tr ', at))
  if (row <= xml.lastIndexOf('</w:tr>', at)) return ''
  const cell = xml.indexOf('</w:tc>', row)
  return cell < at ? paragraphs(xml.slice(row, cell)).map(wordsOf).join(' ').trim() : ''
}

function editDocument(bytes: Uint8Array, edits: { find: string; replace: string }[]): { bytes: Uint8Array<ArrayBuffer>; changes: FileChange[] } {
  const files = unzip(bytes, () => true)
  let xml = files.get('word/document.xml')?.toString('utf8')
  if (!xml) throw new OfficeProblem('the Word document cannot be read')
  const changes: FileChange[] = []
  for (const { find, replace } of edits) {
    let count = 0
    xml = xml.replace(PARAGRAPH, (paragraph: string, at: number, whole: string) => {
      const before = wordsOf(paragraph)
      if (!before.includes(find)) return paragraph
      count += 1
      const next = replaceInParagraph(paragraph, find, replace)
      changes.push({ where: rowName(whole, at), before, after: wordsOf(next) })
      return next
    })
    if (count === 0) throw new OfficeProblem(`the document does not contain ${JSON.stringify(find)} inside one paragraph; copy the words exactly as read_file shows them`)
  }
  files.set('word/document.xml', Buffer.from(xml))
  return { bytes: zip(files), changes }
}

const columnOf = (letters: string) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)

function editWorkbook(bytes: Uint8Array, edits: { sheet?: string; cell: string; value: string | number }[]): { bytes: Uint8Array<ArrayBuffer>; changes: FileChange[] } {
  const files = unzip(bytes, () => true)
  const shownSheets = xlsxSheets(bytes, 200, 1_048_576, shown)
  const workbook = files.get('xl/workbook.xml')?.toString('utf8') ?? ''
  const relations = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? ''
  const targets = new Map([...relations.matchAll(/<Relationship\b[^>]*>/g)].map((match) => [/\bId="([^"]+)"/.exec(match[0])?.[1] ?? '', /\bTarget="([^"]+)"/.exec(match[0])?.[1] ?? '']))
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((match) => {
    const target = targets.get(/\br:id="([^"]+)"/.exec(match[0])?.[1] ?? '') ?? ''
    return { name: xmlText(/\bname="([^"]*)"/.exec(match[0])?.[1] ?? ''), path: target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}` }
  })
  const changes: FileChange[] = []
  let formulas = false
  for (const edit of edits) {
    const sheet = edit.sheet ? sheets.find((item) => item.name === edit.sheet) : sheets[0]
    const xml = sheet && files.get(sheet.path)?.toString('utf8')
    if (!sheet || !xml) throw new OfficeProblem(`no sheet ${JSON.stringify(edit.sheet ?? '')}; it has ${sheets.map((item) => item.name).join(', ')}`)
    const cell = edit.cell.toUpperCase()
    const [, letters, row] = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(cell) ?? []
    if (!letters || !row) throw new OfficeProblem(`${JSON.stringify(edit.cell)} is not a cell such as B12`)
    const line = shownSheets.find((item) => item.name === sheet.name)?.rows[Number(row) - 1] ?? []
    const before = line[columnOf(letters) - 1] ?? ''
    // Such as an employee's number and name: a cell's address alone says little to whoever confirms.
    const named = line.slice(0, columnOf(letters) - 1).filter((value) => /\p{L}/u.test(value)).slice(0, 2)
    const content = (style: string) =>
      edit.value === '' ? `<c r="${cell}"${style}/>` : typeof edit.value === 'number' ? `<c r="${cell}"${style}><v>${edit.value}</v></c>` : `<c r="${cell}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(edit.value)}</t></is></c>`
    const existing = new RegExp(`<c\\b(?=[^>]*\\br="${cell}")([^>]*?)(?:/>|>([\\s\\S]*?)</c>)`).exec(xml)
    let next: string
    if (existing) {
      if (existing[2]?.includes('<f')) {
        // A formula shared with other cells would take theirs with it.
        if (/<f\b[^>]*\bt="(shared|array)"/.test(existing[2])) throw new OfficeProblem(`${cell} holds a formula other cells use; change the cells it is computed from`)
        formulas = true
      }
      const style = /\bs="\d+"/.exec(existing[1]!)?.[0]
      next = xml.slice(0, existing.index) + content(style ? ` ${style}` : '') + xml.slice(existing.index + existing[0].length)
    } else {
      const written = new RegExp(`<row\\b(?=[^>]*\\br="${row}")([^>]*?)(?:/>|>([\\s\\S]*?)</row>)`).exec(xml)
      if (written) {
        const cells = written[2] ?? ''
        const after = [...cells.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)].find((match) => columnOf(match[1]!) > columnOf(letters))
        const at = after ? after.index : cells.length
        next = `${xml.slice(0, written.index)}<row${written[1]}>${cells.slice(0, at)}${content('')}${cells.slice(at)}</row>${xml.slice(written.index + written[0].length)}`
      } else {
        const added = `<row r="${row}">${content('')}</row>`
        const after = [...xml.matchAll(/<row\b[^>]*\br="(\d+)"/g)].find((match) => Number(match[1]) > Number(row))
        const at = after ? after.index : xml.indexOf('</sheetData>')
        next = at === -1 ? xml.replace(/<sheetData\s*\/>/, () => `<sheetData>${added}</sheetData>`) : xml.slice(0, at) + added + xml.slice(at)
      }
    }
    files.set(sheet.path, Buffer.from(next))
    changes.push({ where: [...named, ...(sheets.length > 1 ? [sheet.name] : []), cell].join(' · '), before, after: typeof edit.value === 'number' ? edit.value.toLocaleString('en-US', { maximumFractionDigits: 10 }) : edit.value })
  }
  // Totals computed from a changed cell are computed again when the file opens in Excel.
  const calc = /<calcPr\b([^>]*?)\/?>(?:<\/calcPr>)?/.exec(workbook)
  const recalculated = calc
    ? workbook.replace(calc[0], () => `<calcPr${calc[1]!.replace(/\s*fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`)
    : workbook.replace(/<\/sheets>(\s*<definedNames>[\s\S]*?<\/definedNames>)?/, (match) => `${match}<calcPr fullCalcOnLoad="1"/>`)
  files.set('xl/workbook.xml', Buffer.from(recalculated))
  if (formulas && files.delete('xl/calcChain.xml')) {
    // Excel rebuilds the list of formulas; a stale one makes it report a damaged file.
    files.set('xl/_rels/workbook.xml.rels', Buffer.from(relations.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/, '')))
    const types = files.get('[Content_Types].xml')?.toString('utf8')
    if (types) files.set('[Content_Types].xml', Buffer.from(types.replace(/<Override\b[^>]*calcChain[^>]*\/>/, '')))
  }
  return { bytes: zip(files), changes }
}

export const canEdit = (name: string): boolean => /^(docx|xlsx|xlsm|md|markdown|txt|csv)$/.test(extensionOf(name))

/** Applies changes to a file's bytes, or says why they cannot be. Nothing is saved here. */
export function editFile(name: string, bytes: Uint8Array, edits: FileEdit[]): { bytes: Uint8Array<ArrayBuffer>; changes: FileChange[] } {
  if (edits.length === 0) throw new OfficeProblem('give at least one change')
  const words = edits.filter((edit) => 'find' in edit)
  const cells = edits.filter((edit) => 'cell' in edit)
  if (words.some((edit) => !edit.find)) throw new OfficeProblem('find is empty')
  const extension = extensionOf(name)
  if (extension === 'docx') {
    if (cells.length > 0) throw new OfficeProblem('a Word document takes find and replace')
    return editDocument(bytes, words)
  }
  if (extension === 'xlsx' || extension === 'xlsm') {
    if (words.length > 0) throw new OfficeProblem('a workbook takes a cell and its value')
    return editWorkbook(bytes, cells)
  }
  if (!canEdit(name)) throw new OfficeProblem('only Word, Excel, CSV, and text files can be changed; prepare a new document instead')
  if (cells.length > 0) throw new OfficeProblem('a text file takes find and replace')
  let text = decodeText(bytes)
  const changes: FileChange[] = []
  for (const { find, replace } of words) {
    if (!text.includes(find)) throw new OfficeProblem(`the file does not contain ${JSON.stringify(find)}`)
    const start = text.lastIndexOf('\n', text.indexOf(find)) + 1
    const last = text.indexOf('\n', text.indexOf(find) + find.length)
    const before = text.slice(start, last === -1 ? text.length : last)
    changes.push({ where: '', before, after: before.replaceAll(find, () => replace) })
    text = text.replaceAll(find, () => replace)
  }
  // Excel reads a CSV's accents only with a byte order mark.
  return { bytes: new Uint8Array(Buffer.from(extension === 'csv' ? `﻿${text}` : text)), changes }
}
