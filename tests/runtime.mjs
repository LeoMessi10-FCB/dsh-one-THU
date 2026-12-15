import { build } from 'esbuild'
import { mkdir, mkdtemp, unlink } from 'node:fs/promises'
await mkdir('.smoke', { recursive: true })
// Never discover the user's saved campus profile during offline unit tests.
process.env.DSH_HOME = await mkdtemp(new URL('../.smoke/empty-', import.meta.url))
const outfile = '.smoke/runtime-' + process.pid + '.mjs'
await build({
  stdin: {
    contents: [
      'ratings',
      'shared',
      'input',
      'board',
      'index',
      'reservations',
      'courses',
      'campus',
      'week',
      'portal',
      'school',
      'venues',
      'sports-page',
    ]
      .map((n) => "export * from './src/" + n + ".ts'")
      .join('\n'),
    resolveDir: process.cwd(),
  },
  platform: 'node',
  format: 'esm',
  bundle: true,
  packages: 'external',
  outfile,
  define: { 'import.meta.url': JSON.stringify(new URL('../dist/index.js', import.meta.url).href) },
})
export const lib = await import('../' + outfile).finally(() => unlink(outfile))
