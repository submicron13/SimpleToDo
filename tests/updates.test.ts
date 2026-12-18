import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkLatest, downloadVerified, selectPackage } from '../src/updates'

const bytes = 'sample ZIP'
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const assets = ['darwin-arm64', 'win32-x64', 'linux-x64'].map((target) => ({
  name: 'SimpleToDo-' + target + '-0.10.0.zip',
  size: bytes.length,
  digest,
}))
const release = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets }
test('select only a newer stable release for the current operating system and CPU', () => {
  for (const [i, [platform, arch]] of [
    ['darwin', 'arm64'],
    ['win32', 'x64'],
    ['linux', 'x64'],
  ].entries()) {
    assert.equal(selectPackage(release, '0.9.1', platform, arch)?.name, assets[i].name)
  }
  assert.equal(selectPackage(release, '0.10.0', 'darwin', 'arm64'), null)
  assert.equal(selectPackage(release, '1.0.0', 'darwin', 'arm64'), null)
  assert.throws(() => selectPackage(release, '0.2.0', 'linux', 'arm64'))
  for (const patch of [
    { draft: true },
    { prerelease: true },
    { tag_name: 'v0.10.0-beta' },
    { tag_name: 'v../../evil' },
    { assets: [{ ...assets[0], digest: null }] },
  ]) {
    assert.throws(() => selectPackage({ ...release, ...patch }, '0.2.0', 'darwin', 'arm64'))
  }
})
test('handle no releases separately from GitHub rate limits and offline errors', async () => {
  assert.equal(
    await checkLatest('0.2.0', async () => new Response(null, { status: 404 })),
    'unpublished',
  )
  await assert.rejects(checkLatest('0.2.0', async () => new Response(null, { status: 403 })))
  await assert.rejects(
    checkLatest('0.2.0', async () => {
      throw Error('offline')
    }),
  )
})
test('download from project releases and reveal only verified files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'todo-download-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const pkg = selectPackage(release, '0.2.0', 'darwin', 'arm64')!
  for (const corrupt of ['short', bytes + '!', bytes.toUpperCase()]) {
    await assert.rejects(downloadVerified(pkg, dir, async () => new Response(corrupt)))
    assert.deepEqual(await readdir(dir), [])
  }
  const dest = await downloadVerified(pkg, dir, async (url) => {
    assert.equal(url, 'https://github.com/submicron13/SimpleToDo/releases/download/v0.10.0/' + pkg.name)
    return new Response(bytes)
  })
  assert.equal(await readFile(dest, 'utf8'), bytes)
})
