import { createHash } from 'node:crypto'
import { mkdtemp, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const repository = 'submicron13/SimpleToDo'
const endpoint = 'https://api.github.com/repos/' + repository + '/releases/latest'
const versionPattern = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/
const release = z.object({
  tag_name: z.string().startsWith('v'),
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(
    z.object({ name: z.string(), digest: z.string().nullable().optional(), size: z.number() }),
  ),
})
export type Package = { version: string; name: string; digest: string; size: number }

function versionParts(version: string) {
  if (!versionPattern.test(version)) throw Error('Invalid stable version')
  return version.split('.').map(Number)
}

export function selectPackage(
  data: unknown,
  current: string,
  platform: string,
  arch: string,
): Package | null {
  const metadata = release.parse(data)
  const version = metadata.tag_name.slice(1)
  const local = versionParts(current)
  const remote = versionParts(version)
  const difference = remote.findIndex((part, i) => part !== local[i])
  if (difference === -1 || remote[difference] < local[difference]) return null
  const name = 'SimpleToDo-' + platform + '-' + arch + '-' + version + '.zip'
  const asset = metadata.assets.find((a) => a.name === name)
  if (!asset) throw Error('No package for this platform')
  if (
    !asset.digest ||
    !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > 512 * 1024 * 1024
  )
    throw Error('Missing or invalid package integrity metadata')
  return { version, name, digest: asset.digest, size: asset.size }
}

export async function checkLatest(current: string, request = fetch) {
  const response = await request(endpoint, { signal: AbortSignal.timeout(15000), redirect: 'error' })
  if (response.status === 404) return 'unpublished'
  if (!response.ok) throw Error('GitHub unavailable')
  return selectPackage(await response.json(), current, process.platform, process.arch)
}

// Download only the package selected by the main process. Never run downloaded code.
export async function downloadVerified(pkg: Package, downloads: string, request = fetch) {
  const url = 'https://github.com/' + repository + '/releases/download/v' + pkg.version + '/' + pkg.name
  const response = await request(url, { signal: AbortSignal.timeout(600000) })
  if (!response.ok || !response.body) throw Error('Download failed')
  const dir = await mkdtemp(join(downloads, 'SimpleToDo-'))
  const temp = join(dir, 'download.part')
  const dest = join(dir, pkg.name)
  try {
    const hash = createHash('sha256')
    let size = 0
    const file = await open(temp, 'wx', 0o600)
    try {
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > pkg.size) throw Error('Oversize download')
        hash.update(chunk)
        await file.writeFile(chunk)
      }
      await file.sync()
    } finally {
      await file.close()
    }
    if (size !== pkg.size || 'sha256:' + hash.digest('hex') !== pkg.digest)
      throw Error('Package verification failed')
    await rename(temp, dest)
    return dest
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}
