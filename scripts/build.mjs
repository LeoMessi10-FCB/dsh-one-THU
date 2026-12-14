import { build } from 'esbuild'
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const { name } = JSON.parse(await readFile('package.json', 'utf8'))
const out = 'dist/adapters'
await mkdir(out + '/lib', { recursive: true })
const reserve = 'vendor/thu-auto-reserve/'
const school = 'vendor/nextthuxk/'
const files = [
  'venue-helper.js',
  'seat-helper.js',
  'space-helper.js',
  'wechat-room-api.py',
  'lib/session.js',
  'lib/crypto.js',
  'lib/beijing.js',
  'lib/dpapi.ps1',
  'lib/crypto.py',
]
for (const file of files) {
  const source = reserve + file
  if (file === 'lib/session.js') {
    // This plugin never opens the legacy persistent profile. Leave any existing directory alone.
    const original = await readFile(source, 'utf8')
    const text = original.replace(
      /function removeLegacyProfile\(profile\) \{[\s\S]*?\n\}/,
      'function removeLegacyProfile() {}',
    )
    if (text === original || text.includes('rmSync(')) throw new Error('Review upstream session migration')
    await writeFile(out + '/' + file, text)
  } else if (file === 'venue-helper.js' || file === 'space-helper.js') {
    // The upstream CLI exits immediately, which can truncate large JSON responses over a pipe.
    const original = await readFile(source, 'utf8')
    const text = original.replace(
      'process.exit(result.code);',
      "process.stdout.write('', () => process.exit(result.code));",
    )
    if (text === original) throw new Error('Review upstream JSON output')
    // Retain read retries only. A timeout on a write may hide a successful transaction.
    const safe = text.replace(
      /apiCallWithRetry(?=\(\w+, token, 'POST', '\/api\/(?:lottery\/plan\/instance|reserve\/(?:cancelReserve|addReserve))')/g,
      'apiCall',
    )
    if (file === 'venue-helper.js' && safe === text) throw new Error('Review upstream mutation calls')
    await writeFile(out + '/' + file, safe)
  } else await copyFile(source, out + '/' + file)
}
await copyFile(reserve + 'LICENSE', out + '/LICENSE')
await writeFile(out + '/package.json', '{"type":"commonjs"}\n')
// Load only the browser data layer into an isolated same-origin page. No extension UI or update checks.
const sources = await Promise.all(
  ['config', 'gbk', 'data', 'state'].map((f) => readFile(school + f + '.js', 'utf8')),
)
const periods = (await readFile(school + 'periods.js', 'utf8')).match(
  /const PV_BEGIN =[\s\S]*?NX\.SLOT_RANGE = \[[\s\S]*?\n\];/,
)
if (!periods) throw new Error('NextTHUxk period table changed')
await writeFile(out + '/courses.js', ['var browser = {};', ...sources, periods[0]].join('\n;\n'))
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  bundle: true,
  packages: 'external',
})
await build({
  entryPoints: ['src/client.tsx'],
  outfile: 'dist/client.js',
  platform: 'browser',
  target: 'es2022',
  bundle: true,
  format: 'cjs',
  external: ['react'],
  loader: { '.css': 'text' },
  banner: {
    js:
      'window.__ModuleLoader__.load({id:' +
      JSON.stringify(name) +
      ',factory(require){const module={exports:{}};',
  },
  footer: { js: 'return module.exports;}});' },
})
