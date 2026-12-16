import { build } from 'esbuild'
import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const { name } = JSON.parse(await readFile('package.json', 'utf8'))
await mkdir('dist', { recursive: true })
// Keep identifiers for diagnostics and the packaged DSH integration tests.
const options = { bundle: true, minifySyntax: true, minifyWhitespace: true }
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  ...options,
  packages: 'external',
})
await build({
  entryPoints: ['src/client.tsx'],
  outfile: 'dist/client.js',
  platform: 'browser',
  target: 'es2022',
  ...options,
  format: 'cjs',
  external: ['react'],
  loader: { '.css': 'text', '.svg': 'dataurl' },
  banner: {
    js:
      'window.__ModuleLoader__.load({id:' +
      JSON.stringify(name) +
      ',factory(require){const module={exports:{}};',
  },
  footer: { js: 'return module.exports;}});' },
})
