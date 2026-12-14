import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Build the user's independent OneTHU CLI locally. Never copy it into the DSH bundle.
const root = fileURLToPath(new URL('..', import.meta.url))
const source = resolve(root, process.argv[2] || 'references/OneTHU-main')
const dir = join(root, '.local', 'onethu')
const dependencies = { esbuild: '0.27.7' }
for (const name of ['cli', 'sdk', 'core', 'info-lib']) {
  const original = join(source, 'packages', name)
  const dest = join(dir, 'packages', name)
  const pkg = JSON.parse(await readFile(join(original, 'package.json'), 'utf8'))
  if (pkg.name !== '@onethu/' + name) throw Error('Unexpected project ' + name)
  for (const [id, version] of Object.entries(pkg.dependencies || {})) {
    if (!id.startsWith('@onethu/')) dependencies[id] = version
  }
  await mkdir(dest, { recursive: true })
  const files = [
    'src',
    'package.json',
    ...(name === 'cli' ? ['bin', 'LICENSE', 'scripts'] : name === 'sdk' ? ['scripts', 'LICENSE'] : []),
  ]
  for (const file of files) await cp(join(original, file), join(dest, file), { recursive: true })
}
for (const f of ['LICENSE', 'LICENSES/THIRD-PARTY.md']) await cp(join(source, f), join(dir, f))
await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, dependencies }, null, 2))
const opts = { cwd: dir, stdio: 'inherit', windowsHide: true }
execFileSync(
  process.execPath,
  [process.env.npm_execpath, 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'],
  opts,
)
execFileSync(process.execPath, ['packages/cli/scripts/build.mjs'], opts)
execFileSync(process.execPath, ['packages/cli/bin/onethu.mjs', '--help'], { ...opts, stdio: 'ignore' })
console.log('OneTHU CLI prepared in .local/onethu')
