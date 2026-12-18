import { createHash } from 'node:crypto'
import type { Task } from './types'

export type TaskBlock = {
  task: Task
  start: number
  end: number
  lineEnd: number
  hasId: boolean
}

const taskLine = /^[-+*][ \t]+\[([ xX])\][ \t]+(.*)$/
const idPattern = /[ \t]*<!--\s*id:([A-Za-z0-9_-]+)\s*-->[ \t]*$/
const tagPattern = /^#([\p{L}\p{N}_-]+)$/u

type Line = { text: string; offset: number; end: number }

function linesOf(text: string): Line[] {
  const lines: Line[] = []
  const pattern = /([^\r\n]*)(?:\r\n|\n|\r|$)/g
  for (const match of text.matchAll(pattern)) {
    if (!match[0]) continue
    const offset = match.index!
    lines.push({ text: match[1], offset, end: offset + match[0].length })
  }
  return lines
}

export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(value + 'T00:00:00Z')
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value
}

function fallbackId(file: string, line: string, occurrence: number): string {
  const raw = createHash('sha256')
    .update(JSON.stringify([file, line, occurrence]))
    .digest('hex')
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-5${raw.slice(13, 16)}-a${raw.slice(17, 20)}-${raw.slice(20, 32)}`
}

function parseMetadata(body: string): Pick<Task, 'title' | 'tags' | 'date'> {
  let title = body.trimEnd()
  const tags: string[] = []
  let date: string | null = null
  while (title) {
    const dateMatch = title.match(/(?:^|[ \t])📅[ \t]+(\d{4}-\d{2}-\d{2})$/u)
    if (!date && dateMatch && isDate(dateMatch[1])) {
      date = dateMatch[1]
      title = title.slice(0, dateMatch.index).trimEnd()
      continue
    }
    const lastWord = title.match(/(?:^|[ \t])(#[^\s]+)$/u)
    const tag = lastWord?.[1].match(tagPattern)
    if (!lastWord || !tag) break
    tags.unshift(tag[1])
    title = title.slice(0, lastWord.index).trimEnd()
  }
  return {
    title: title.replace(/\\#(?=[\p{L}\p{N}_-])/gu, '#').replace(/\\📅/gu, '📅'),
    tags: [...new Set(tags)],
    date,
  }
}

export function parseTasks(
  file: string,
  project: string,
  contents: string,
  usedIds: Set<string>,
): TaskBlock[] {
  const lines = linesOf(contents)
  const tasks: TaskBlock[] = []
  const occurrences = new Map<string, number>()
  let fence: { marker: string; length: number } | undefined
  let frontMatter = false

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    const bom = index === 0 && line.text.startsWith('\uFEFF') ? 1 : 0
    const lineText = line.text.slice(bom)
    if (
      index === 0 &&
      lineText === '---' &&
      lines.slice(1).some((candidate) => /^(---|\.\.\.)\s*$/.test(candidate.text))
    ) {
      frontMatter = true
      continue
    }
    if (frontMatter) {
      if (/^(---|\.\.\.)\s*$/.test(line.text)) frontMatter = false
      continue
    }
    const fenceMatch = lineText.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence.marker &&
        fenceMatch[1].length >= fence.length &&
        !fenceMatch[2].trim()
      )
        fence = undefined
      continue
    }
    if (fenceMatch) {
      fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length }
      continue
    }

    const match = lineText.match(taskLine)
    if (!match) continue
    const comment = match[2].match(idPattern)
    const body = comment ? match[2].slice(0, comment.index) : match[2]
    const metadata = parseMetadata(body)
    if (!metadata.title.trim()) continue
    const count = occurrences.get(lineText) ?? 0
    occurrences.set(lineText, count + 1)
    let id = comment?.[1]
    const hasId = !!id && !usedIds.has(id)
    if (!hasId) {
      let sequence = count
      do {
        id = fallbackId(file, lineText, sequence++)
      } while (usedIds.has(id))
    }
    usedIds.add(id!)

    const notes: string[] = []
    let next = index + 1
    while (next < lines.length) {
      const note = lines[next].text
      if (/^(?: {2,}|\t)/.test(note)) {
        notes.push(note.replace(/^(?: {4}| {2,3}|\t)/, ''))
      } else if (!note && lines[next + 1] && /^(?: {2,}|\t)/.test(lines[next + 1].text)) {
        notes.push('')
      } else {
        break
      }
      next++
    }
    tasks.push({
      task: {
        id: id!,
        ...metadata,
        completed: match[1].toLowerCase() === 'x',
        notes: notes.join('\n'),
        project,
      },
      start: line.offset + bom,
      end: lines[next - 1].end,
      lineEnd: line.end,
      hasId,
    })
    index = next - 1
  }
  return tasks
}

export function preferredNewline(contents: string): string {
  return contents.match(/\r\n|\n|\r/)?.[0] ?? '\n'
}

function serializeLine(task: Task): string {
  const title = task.title
    .replace(/(^|\s)#(?=[\p{L}\p{N}_-])/gu, '$1\\#')
    .replace(/📅(?=\s+\d{4}-\d{2}-\d{2})/gu, '\\📅')
  const metadata = [...task.tags.map((tag) => '#' + tag), ...(task.date ? ['📅 ' + task.date] : [])]
  return `- [${task.completed ? 'x' : ' '}] ${[title, ...metadata].join(' ')} <!-- id:${task.id} -->`
}

function serializeNotes(notes: string, newline: string): string {
  return notes === ''
    ? ''
    : notes
        .split('\n')
        .map((note) => '    ' + note + newline)
        .join('')
}

export function serializeTask(task: Task, newline: string): string {
  return serializeLine(task) + newline + serializeNotes(task.notes, newline)
}

export function updatedBlock(contents: string, block: TaskBlock, task: Task): string {
  const newline = preferredNewline(contents)
  const originalLine = contents.slice(block.start, block.lineEnd)
  const ending = originalLine.match(/(?:\r\n|\n|\r)$/)?.[0] ?? ''
  const notes =
    block.task.notes === task.notes
      ? contents.slice(block.lineEnd, block.end)
      : serializeNotes(task.notes, newline)
  return serializeLine(task) + (ending || (notes ? newline : '')) + notes
}

// Assign an identity to a hand-written task while keeping its text and indentation.
export function identifiedBlock(contents: string, block: TaskBlock): string {
  if (block.hasId) return contents.slice(block.start, block.end)
  const originalLine = contents.slice(block.start, block.lineEnd)
  const ending = originalLine.match(/(?:\r\n|\n|\r)$/)?.[0] ?? ''
  const body = originalLine.slice(0, originalLine.length - ending.length).replace(idPattern, '')
  const trailingSpace = body.match(/[ \t]+$/)?.[0] ?? ''
  const line = body.trimEnd() + ` <!-- id:${block.task.id} -->` + trailingSpace + ending
  return line + contents.slice(block.lineEnd, block.end)
}

export function replaceBlock(contents: string, block: TaskBlock, replacement: string): string {
  return contents.slice(0, block.start) + replacement + contents.slice(block.end)
}

export function insertBlocks(contents: string, offset: number, blocks: string[]): string {
  if (!blocks.length) return contents
  const newline = preferredNewline(contents)
  const prefix = contents.slice(0, offset)
  const suffix = contents.slice(offset)
  let beginning = prefix
  if (prefix && prefix !== '\uFEFF' && !/[\r\n]$/.test(prefix)) beginning += newline
  for (const block of blocks) {
    beginning += block
    if (!/[\r\n]$/.test(beginning)) beginning += newline
  }
  return beginning + suffix
}
