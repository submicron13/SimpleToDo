import * as fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import lockfile from 'proper-lockfile'

export const ARCHIVE = '.archive'
export const TRASH = '.trash'
const buckets = ['', ARCHIVE, TRASH]

export type Files = Map<string, string>
export type Change = { name: string; before: string | undefined; after: string | undefined }

// A trailing dot was never valid in a project name. Use it before .md to
// distinguish escaped stems from existing names that literally contain %3E.
function projectStem(name: string) {
  if (!/[<>]/.test(name)) return name
  return name.replace(/[%<>]/g, encodeURIComponent) + '.'
}

export function projectName(name: unknown): string {
  if (
    typeof name !== 'string' ||
    !name ||
    !name.trim() ||
    name !== name.trim() ||
    name.startsWith('.') ||
    name.endsWith('.') ||
    /[\\/:"|?*\u0000-\u001f\u007f]/u.test(name) ||
    /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu.test(name) ||
    Buffer.byteLength(projectStem(name)) > 240
  ) {
    throw new Error(
      'Invalid project name. Use a shorter name without path separators, reserved filenames, or leading or trailing dots.',
    )
  }
  return name
}

export function filename(project: string, bucket = ''): string {
  const file = projectStem(projectName(project)) + '.md'
  return bucket ? `${bucket}/${file}` : file
}

export function projectOf(name: string): string {
  const stem = path.basename(name).slice(0, -3)
  if (!stem.endsWith('.')) return stem
  return stem.slice(0, -1).replace(/%(?:25|3C|3E)/g, decodeURIComponent)
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function directoryExists(root: string, bucket: string): Promise<boolean> {
  try {
    const target = path.join(root, bucket)
    const stat = await fs.lstat(target)
    if (!stat.isDirectory() || stat.isSymbolicLink() || (await fs.realpath(target)) !== target) {
      throw new Error(`Unsafe folder: ${bucket || root}`)
    }
    return true
  } catch (error) {
    if (isMissing(error)) return false
    throw error
  }
}

function parts(name: string): { bucket: string; file: string } {
  const project = projectOf(name)
  const bucket = path.dirname(name) === '.' ? '' : path.dirname(name)
  if (!buckets.includes(bucket) || filename(project, bucket) !== name) {
    throw new Error('Unsafe file path.')
  }
  return { bucket, file: path.basename(name) }
}

async function readFile(
  root: string,
  name: string,
): Promise<{ contents: string; mode: number } | undefined> {
  const { bucket, file } = parts(name)
  if (!(await directoryExists(root, '')) || !(await directoryExists(root, bucket))) return undefined
  const target = path.join(root, bucket, file)
  try {
    const stat = await fs.lstat(target)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Unsafe Markdown file: ${name}`)
    const handle = await fs.open(target, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const opened = await handle.stat()
      if (!opened.isFile() || opened.ino !== stat.ino || opened.dev !== stat.dev) {
        throw new Error(`Markdown file changed during read: ${name}`)
      }
      const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      return { contents: decoder.decode(await handle.readFile()), mode: opened.mode & 0o777 }
    } finally {
      await handle.close()
    }
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

export async function loadFiles(root: string): Promise<Files> {
  const files: Files = new Map()
  for (const bucket of buckets) {
    if (!(await directoryExists(root, bucket))) continue
    const entries = await fs.readdir(path.join(root, bucket), { withFileTypes: true })
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || !entry.name.endsWith('.md') || !entry.isFile()) continue
      const name = bucket ? `${bucket}/${entry.name}` : entry.name
      try {
        if (filename(projectOf(name), bucket) !== name) continue
      } catch {
        continue
      }
      const result = await readFile(root, name)
      if (!result) throw new Error('Markdown files changed during read. Please retry.')
      files.set(name, result.contents)
    }
  }
  return files
}

export function revisionOf(files: Files): string {
  const hash = createHash('sha256')
  for (const [name, contents] of [...files.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    hash.update(JSON.stringify([name, contents]))
  }
  return hash.digest('hex')
}

export function diffFiles(before: Files, after: Files): Change[] {
  return [...new Set([...before.keys(), ...after.keys()])].flatMap((name) => {
    const original = before.get(name)
    const updated = after.get(name)
    return original === updated ? [] : [{ name, before: original, after: updated }]
  })
}

export async function withLock<T>(
  folder: string,
  action: (root: string, verifyLock: () => void) => Promise<T>,
): Promise<T> {
  await fs.mkdir(folder, { recursive: true })
  const root = await fs.realpath(folder)
  let compromised: Error | undefined
  const release = await lockfile.lock(root, {
    lockfilePath: path.join(root, '.simpletodo.lock'),
    realpath: false,
    retries: { retries: 40, minTimeout: 25, maxTimeout: 250 },
    onCompromised: (error) => {
      compromised = error
    },
  })
  try {
    return await action(root, () => {
      if (compromised) throw compromised
    })
  } finally {
    await release()
  }
}

async function stage(root: string, name: string, contents: string, mode: number): Promise<string> {
  const { bucket } = parts(name)
  if (!(await directoryExists(root, ''))) throw new Error('Task folder is unavailable.')
  if (!(await directoryExists(root, bucket))) {
    if (!bucket) throw new Error('Task folder is unavailable.')
    await fs.mkdir(path.join(root, bucket))
  }
  if (!(await directoryExists(root, bucket))) throw new Error('Task folder is unavailable.')
  const temp = path.join(root, bucket, `.simpletodo-${randomUUID()}.tmp`)
  const handle = await fs.open(temp, 'wx', mode)
  try {
    await handle.writeFile(contents, 'utf8')
    await handle.chmod(mode)
    await handle.sync()
  } catch (error) {
    await handle.close()
    await fs.unlink(temp).catch(() => undefined)
    throw error
  }
  await handle.close()
  return temp
}

async function verify(root: string, name: string, contents: string | undefined) {
  const actual = await readFile(root, name)
  if (actual?.contents !== contents)
    throw new Error(`Markdown changed outside Simple To Do: ${name}. Please reload and retry.`)
  return actual
}

function growth(change: Change): number {
  return (change.after?.length ?? 0) - (change.before?.length ?? 0)
}

export async function commit(
  root: string,
  before: Files,
  changes: Change[],
  verifyLock: () => void,
): Promise<void> {
  const staged = new Map<string, string>()
  const modes = new Map<string, number>()
  const applied: Change[] = []

  try {
    for (const change of changes) {
      const original = await verify(root, change.name, change.before)
      const mode = original?.mode ?? 0o600
      modes.set(change.name, mode)
      if (change.after !== undefined)
        staged.set(change.name, await stage(root, change.name, change.after, mode))
    }
    if (revisionOf(await loadFiles(root)) !== revisionOf(before)) {
      throw new Error('Markdown changed outside Simple To Do. Please reload and retry.')
    }
    // Moved content reaches the destination before its source is removed.
    for (const change of [...changes].sort((a, b) => growth(b) - growth(a))) {
      verifyLock()
      await verify(root, change.name, change.before)
      const destination = path.join(root, change.name)
      const temp = staged.get(change.name)
      if (temp) await fs.rename(temp, destination)
      else await fs.unlink(destination)
      applied.push(change)
    }
  } catch (error) {
    const failures: string[] = []
    for (const change of applied.reverse()) {
      try {
        verifyLock()
        await verify(root, change.name, change.after)
        const destination = path.join(root, change.name)
        if (change.before === undefined) {
          await fs.unlink(destination)
        } else {
          const temp = await stage(root, change.name, change.before, modes.get(change.name)!)
          staged.set('rollback:' + change.name, temp)
          await verify(root, change.name, change.after)
          await fs.rename(temp, destination)
        }
      } catch {
        failures.push(change.name)
      }
    }
    if (failures.length) {
      throw new Error(
        `Write interrupted and could not safely restore ${failures.join(', ')}. Inspect these Markdown files before retrying.`,
        { cause: error },
      )
    }
    throw error
  } finally {
    await Promise.all([...staged.values()].map((temp) => fs.unlink(temp).catch(() => undefined)))
  }
}
