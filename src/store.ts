import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Command, Draft, Snapshot, Task } from './types'
import {
  identifiedBlock,
  insertBlocks,
  isDate,
  parseTasks,
  preferredNewline,
  replaceBlock,
  serializeTask,
  updatedBlock,
  type TaskBlock,
} from './markdown'
import {
  ARCHIVE,
  TRASH,
  commit,
  diffFiles,
  filename,
  loadFiles,
  projectName,
  projectOf,
  revisionOf,
  withLock,
  type Change,
  type Files,
} from './disk'

const INBOX = 'Inbox'
const inboxFile = filename(INBOX)

type LocatedBlock = TaskBlock & { file: string }

function locateTasks(files: Files): LocatedBlock[] {
  const blocks: LocatedBlock[] = []
  const usedIds = new Set<string>()
  const entries = [...files.entries()].sort(([a], [b]) => {
    if (a === inboxFile) return -1
    if (b === inboxFile) return 1
    const bucketRank = (file: string) => (isActive(file) ? 0 : isArchived(file) ? 1 : 2)
    return bucketRank(a) - bucketRank(b) || a.localeCompare(b)
  })
  for (const [file, contents] of entries) {
    for (const block of parseTasks(file, projectOf(file), contents, usedIds)) {
      blocks.push({ ...block, file })
    }
  }
  return blocks
}

function isActive(file: string): boolean {
  return !file.includes('/')
}

function isArchived(file: string): boolean {
  return file.startsWith(ARCHIVE + '/')
}

function isTrash(file: string): boolean {
  return file.startsWith(TRASH + '/')
}

function sortedNames(names: string[]): string[] {
  return names.sort((a, b) => a.localeCompare(b))
}

function snapshotOf(files: Files): Snapshot {
  const blocks = locateTasks(files)
  const projects = [...files.keys()]
    .filter(isActive)
    .map(projectOf)
    .filter((name) => name !== INBOX)
  const archived = [...files.keys()].filter(isArchived).map(projectOf)
  return {
    projects: [INBOX, ...sortedNames(projects)],
    archived: sortedNames(archived),
    tasks: blocks.filter((block) => isActive(block.file)).map((block) => block.task),
    trash: blocks.filter((block) => isTrash(block.file)).map((block) => block.task),
    revision: revisionOf(files),
  }
}

function materializedFiles(files: Files): Files {
  const normalized = new Map(files)
  // Replace from the bottom so assigning one ID leaves the preceding offsets intact.
  for (const block of locateTasks(files).reverse()) {
    if (block.hasId) continue
    const text = normalized.get(block.file)!
    normalized.set(block.file, replaceBlock(text, block, identifiedBlock(text, block)))
  }
  return normalized
}

function findTask(files: Files, id: string, inTrash = false): LocatedBlock {
  if (typeof id !== 'string' || !id) throw new Error('Task ID must be provided.')
  const located = locateTasks(files).find(
    (block) => block.task.id === id && (inTrash ? isTrash(block.file) : isActive(block.file)),
  )
  if (!located) throw new Error('Task could not be found. Please reload and retry.')
  return located
}

function sameProject(a: string, b: string): boolean {
  return a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase()
}

function assertAvailable(files: Files, name: string) {
  const reserved = [INBOX, ...[...files.keys()].map(projectOf)]
  if (reserved.some((existing) => sameProject(existing, name))) {
    throw new Error(`A project named "${name}" already exists.`)
  }
}

function activeFile(files: Files, project: unknown): string {
  const name = projectName(project)
  const file = filename(name)
  if (name !== INBOX && !files.has(file)) throw new Error(`Project "${name}" could not be found.`)
  return file
}

function completeTask(fields: unknown, base: Task): Task {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('Invalid task.')
  const patch = fields as Partial<Draft>
  const title = patch.title === undefined ? base.title : patch.title
  const notes = patch.notes === undefined ? base.notes : patch.notes
  const tags = patch.tags === undefined ? base.tags : patch.tags
  const date = patch.date === undefined ? base.date : patch.date
  const completed = patch.completed === undefined ? base.completed : patch.completed
  const project = patch.project === undefined ? base.project : patch.project
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    /[\r\n\u0000]/.test(title) ||
    /<!--\s*id:/i.test(title)
  ) {
    throw new Error('A task needs a title on a single line.')
  }
  if (typeof notes !== 'string' || notes.includes('\u0000')) throw new Error('Invalid task notes.')
  if (
    !Array.isArray(tags) ||
    tags.some((tag) => typeof tag !== 'string' || !/^[\p{L}\p{N}_-]+$/u.test(tag))
  )
    throw new Error('Invalid tag.')
  if (date !== null && (typeof date !== 'string' || !isDate(date)))
    throw new Error('Date must be YYYY-MM-DD.')
  if (typeof completed !== 'boolean') throw new Error('Invalid completion state.')
  return {
    id: base.id,
    title: title.trim(),
    notes: notes.replace(/\r\n|\r/g, '\n'),
    tags: [...new Set(tags)],
    date,
    completed,
    project: projectName(project),
  }
}

function createTasks(files: Files, drafts: Draft[], anchor?: string, before = false) {
  if (!Array.isArray(drafts) || drafts.length === 0 || typeof before !== 'boolean')
    throw new Error('Provide at least one task.')
  const anchored = anchor === undefined ? undefined : findTask(files, anchor)
  const grouped = new Map<string, string[]>()
  for (const draft of drafts) {
    const blank: Task = {
      id: randomUUID(),
      title: '',
      notes: '',
      tags: [],
      date: null,
      completed: false,
      project: anchored?.task.project ?? INBOX,
    }
    const task = completeTask(draft, blank)
    const file = activeFile(files, task.project)
    if (anchored && file !== anchored.file)
      throw new Error('A task must be in the same project as its anchor.')
    if (!grouped.has(file)) grouped.set(file, [])
    grouped.get(file)!.push(serializeTask(task, preferredNewline(files.get(file) ?? '')))
  }

  for (const [file, blocks] of grouped) {
    const text = files.get(file) ?? ''
    const offset = anchored ? (before ? anchored.start : anchored.end) : text.length
    files.set(file, insertBlocks(text, offset, blocks))
  }
}

function updateTask(files: Files, id: string, patch: Partial<Draft>) {
  const block = findTask(files, id)
  const text = files.get(block.file)!
  const task = completeTask(patch, block.task)
  const destination = activeFile(files, task.project)
  if (
    task.title === block.task.title &&
    task.notes === block.task.notes &&
    task.date === block.task.date &&
    task.completed === block.task.completed &&
    task.project === block.task.project &&
    JSON.stringify(task.tags) === JSON.stringify(block.task.tags)
  )
    return
  const rendered = updatedBlock(text, block, task)
  if (destination === block.file) {
    files.set(block.file, replaceBlock(text, block, rendered))
  } else {
    const target = files.get(destination) ?? ''
    files.set(destination, insertBlocks(target, target.length, [rendered]))
    files.set(block.file, replaceBlock(text, block, ''))
  }
}

function transferTask(files: Files, id: string, restore: boolean) {
  const block = findTask(files, id, restore)
  const text = files.get(block.file)!
  const archivedFile = filename(block.task.project, ARCHIVE)
  const target = restore
    ? files.has(archivedFile)
      ? archivedFile
      : filename(block.task.project)
    : filename(block.task.project, TRASH)
  const targetText = files.get(target) ?? ''
  files.set(target, insertBlocks(targetText, targetText.length, [identifiedBlock(text, block)]))
  const remainder = replaceBlock(text, block, '')
  if (restore && !remainder) files.delete(block.file)
  else files.set(block.file, remainder)
}

function createProject(files: Files, value: unknown) {
  const name = projectName(value)
  const file = filename(name)
  if (files.has(file)) return
  if (name !== INBOX) assertAvailable(files, name)
  files.set(file, '')
}

function archiveProject(files: Files, value: unknown, unarchive: boolean) {
  const name = projectName(value)
  if (name === INBOX) throw new Error('Inbox cannot be archived.')
  const source = filename(name, unarchive ? ARCHIVE : '')
  const target = filename(name, unarchive ? '' : ARCHIVE)
  if (!files.has(source)) throw new Error(`Project "${name}" could not be found.`)
  if (files.has(target)) throw new Error(`A project named "${name}" already exists.`)
  files.set(target, files.get(source)!)
  files.delete(source)
}

function renameProject(files: Files, oldValue: unknown, newValue: unknown) {
  const name = projectName(oldValue)
  const target = projectName(newValue)
  if (name === INBOX || sameProject(target, INBOX)) throw new Error('Inbox cannot be renamed.')
  const exists = files.has(filename(name)) || files.has(filename(name, ARCHIVE))
  if (!exists) throw new Error(`Project "${name}" could not be found.`)
  if (target === name) return
  assertAvailable(files, target)
  for (const bucket of ['', ARCHIVE, TRASH]) {
    const source = filename(name, bucket)
    const destination = filename(target, bucket)
    if (files.has(source)) {
      files.set(destination, files.get(source)!)
      files.delete(source)
    }
  }
}

function apply(files: Files, command: Command) {
  switch (command.type) {
    case 'create':
      return createTasks(files, command.tasks, command.anchor, command.before)
    case 'update':
      return updateTask(files, command.id, command.patch)
    case 'delete':
      return transferTask(files, command.id, false)
    case 'restore':
      return transferTask(files, command.id, true)
    case 'project':
      return createProject(files, command.name)
    case 'archive':
      return archiveProject(files, command.name, false)
    case 'unarchive':
      return archiveProject(files, command.name, true)
    case 'rename':
      return renameProject(files, command.name, command.to)
    default:
      throw new Error('Unknown task command.')
  }
}

function verifyHistory(files: Files, changes: Change[]) {
  for (const change of changes) {
    if (files.get(change.name) !== change.before) {
      throw new Error(
        'Cannot undo or redo because a Markdown file has changed. Your latest edits were preserved.',
      )
    }
  }
}

export class Store {
  private folder: string
  private undo: Change[][] = []
  private redo: Change[][] = []

  constructor(folder: string) {
    this.folder = path.resolve(folder)
  }

  async read(): Promise<Snapshot> {
    return withLock(this.folder, async (root) => snapshotOf(await loadFiles(root)))
  }

  async run(command: Command, revision?: string): Promise<Snapshot> {
    return withLock(this.folder, async (root, verifyLock) => {
      if (!command || typeof command !== 'object') throw new Error('Invalid task command.')
      const before = await loadFiles(root)
      if (revision !== undefined && revision !== revisionOf(before)) {
        throw new Error('Tasks changed outside this view. Please reload and retry.')
      }

      if (command.type === 'undo' || command.type === 'redo') {
        const source = command.type === 'undo' ? this.undo : this.redo
        const target = command.type === 'undo' ? this.redo : this.undo
        const history = source.at(-1)
        if (!history) return snapshotOf(before)
        const changes =
          command.type === 'undo'
            ? history.map((change) => ({
                name: change.name,
                before: change.after,
                after: change.before,
              }))
            : history
        verifyHistory(before, changes)
        await commit(root, before, changes, verifyLock)
        source.pop()
        target.push(history)
        return snapshotOf(await loadFiles(root))
      }

      const normalized = materializedFiles(before)
      const working = new Map(normalized)
      apply(working, command)
      // A file acquires stable IDs when the user first writes to it.
      const after = new Map(before)
      for (const change of diffFiles(normalized, working)) {
        if (change.after === undefined) after.delete(change.name)
        else after.set(change.name, change.after)
      }
      const changes = diffFiles(before, after)
      if (changes.length) {
        await commit(root, before, changes, verifyLock)
        this.undo.push(changes)
        this.redo = []
        return snapshotOf(await loadFiles(root))
      }
      return snapshotOf(after)
    })
  }
}
