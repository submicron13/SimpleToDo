module.exports = {
  packagerConfig: {
    asar: true,
    icon: 'assets/icon',
    appBundleId: 'local.simpletodo.desktop',
    prune: false,
    ignore: (p) => !!p && (!/^\/(dist($|\/)|package\.json$)/.test(p) || p === '/dist/server.cjs'),
    extraResource: ['dist/server.cjs'],
  },
  hooks: {
    async postPackage(_config, { platform, outputPaths }) {
      // Replace Electron's invalidated signature with a local ad hoc signature.
      if (platform !== 'darwin') return
      for (const dir of outputPaths) {
        const app = require('node:path').join(dir, 'SimpleToDo.app')
        const { execFileSync } = require('node:child_process')
        execFileSync('codesign', ['--force', '--deep', '--sign', '-', app])
        execFileSync('codesign', ['--verify', '--deep', '--strict', app])
      }
    },
  },
  makers: [
    { name: '@electron-forge/maker-zip', platforms: ['darwin', 'win32', 'linux'] },
    { name: '@electron-forge/maker-squirrel', config: { name: 'SimpleToDo' } },
    {
      name: '@electron-forge/maker-deb',
      config: {
        options: {
          bin: 'SimpleToDo',
          maintainer: 'SimpleToDo Team',
          icon: 'assets/icon.png',
          categories: ['Office'],
        },
      },
    },
  ],
}
