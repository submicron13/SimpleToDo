import sharp from 'sharp'
import pngToIco from 'png-to-ico'
import { writeFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
const png = (size, path) => sharp('assets/icon.svg').resize(size).png().toFile(path)
await png(512, 'assets/icon.png')
if (process.platform === 'darwin') {
  const dir = 'assets/icon.iconset'
  await mkdir(dir, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    await png(size, dir + '/icon_' + size + 'x' + size + '.png')
    await png(size * 2, dir + '/icon_' + size + 'x' + size + '@2x.png')
  }
  execFileSync('iconutil', ['-c', 'icns', dir])
}
if (process.platform === 'win32' || process.argv.includes('--windows')) {
  const files = []
  for (const size of [16, 32, 48, 64, 128, 256]) {
    const name = 'assets/icon-' + size + '.png'
    await png(size, name)
    files.push(name)
  }
  await writeFile('assets/icon.ico', await pngToIco(files))
}
