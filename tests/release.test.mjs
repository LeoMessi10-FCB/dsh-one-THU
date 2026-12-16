import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')

test('every release lists the same DSH versions in the README and changelog, with current versions locked', () => {
  const pkg = JSON.parse(read('package.json'))
  const lock = JSON.parse(read('package-lock.json'))
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages[''].version, pkg.version)
  assert.equal(lock.packages[''].engines.dsh, pkg.engines.dsh)

  const changelog = read('docs/CHANGELOG.md')
  const readme = read('README.md')
  const sections = changelog.split(/^## (?=\d+\.\d+\.\d+)/m).slice(1)
  const versions = new Map()
  for (const section of sections) {
    const version = section.split(/\s/, 1)[0]
    const hosts = section.match(/^支持的 DSH 版本为 (.+)。$/m)?.[1]
    assert.ok(hosts, 'Missing DSH versions for ' + version)
    assert.ok(!versions.has(version), 'Duplicate release ' + version)
    assert.ok(readme.includes('| `' + version + '` | ' + hosts + ' |'), 'Check README for ' + version)
    versions.set(version, hosts)
  }
  const current = pkg.engines.dsh.split('||').map((host) => '`' + host.trim() + '`').join('、')
  assert.equal(versions.get(pkg.version), current)
})
