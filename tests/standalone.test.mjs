import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { lib } from './runtime.mjs'

test('build has two self-contained entry files and no subprocess adapters', async () => {
  const pkg = JSON.parse(await readFile('package.json', 'utf8'))
  const host = await readFile('dist/index.js', 'utf8')
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['cheerio', 'iconv-lite', 'playwright', 'zod'])
  assert.deepEqual(pkg.optionalDependencies, { koffi: '3.5.0' })
  assert.deepEqual((await readdir('dist')).sort(), ['client.js', 'index.js'])
  assert.doesNotMatch(host, /CredEnumerate|CredWrite|CredDelete/)
  assert.doesNotMatch(await readFile('dist/client.js', 'utf8'), /CredReadW|advapi32|koffi/)
  assert.doesNotMatch(host, /child_process|execFile|import\(["']file:|storageState\(/)
})
test('every system uses the same sign-in prompt and no credential import', async () => {
  const p = new lib.Portal({ browser: 'auto', queryTimeoutMs: 6000 })
  const b = new lib.Board(new lib.Courses(p), new lib.Reservations(p))
  const campus = new lib.Campus(lib.schoolReader(p))
  const s = new AbortController().signal
  for (const area of ['course', 'room', 'space', 'sport', 'seat']) {
    assert.equal((await b.read({}, { area, action: 'status' }, s)).connected, false)
    await assert.rejects(b.read({}, { area, action: 'mine', semester: '2026-2027-1' }, s), /校园登录/)
  }
  for (const topic of [
    'courses',
    'news',
    'network',
    'card',
    'rain',
    'oj',
    'agenda',
    'electricity',
    'buildings',
  ]) {
    await assert.rejects(campus.query({ topic }, s), /校园登录/)
  }
  await assert.rejects(b.read({}, { area: 'course', action: 'login', password: 'abc' }, s))
  await b.close()
})
