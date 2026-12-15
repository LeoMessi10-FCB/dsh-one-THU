import { build } from 'esbuild'
import { mkdir } from 'node:fs/promises'
await mkdir('.smoke', { recursive: true })
await build({
  stdin: {
    contents: [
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
  outfile: '.smoke/runtime.mjs',
  define: { 'import.meta.url': JSON.stringify(new URL('../dist/index.js', import.meta.url).href) },
})
export const lib = await import('../.smoke/runtime.mjs')
