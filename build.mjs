import { build } from 'esbuild'
import { build as viteBuild } from 'vite'
await viteBuild({ base: './', build: { outDir: 'dist/ui' } })
await build({
  entryPoints: { main: 'src/main.ts', preload: 'src/preload.ts', server: 'src/server.ts' },
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  outdir: 'dist',
  outExtension: { '.js': '.cjs' },
  logLevel: 'info',
})
