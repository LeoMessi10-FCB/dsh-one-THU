import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, access, mkdir, writeFile, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { chromium } from 'playwright'
import { lib } from './runtime.mjs'

async function isolated(t) {
  const home = await mkdtemp(resolve('.smoke/profile-'))
  const original = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (original == null) delete process.env.DSH_HOME
    else process.env.DSH_HOME = original
  })
  return home
}
test('only a local opt-in persists a dedicated browser, normal shutdown keeps it and confirmed logout forgets it', async (t) => {
  const home = await isolated(t)
  const directory = join(home, 'plugins-data', 'one-thu', 'web', 'campus-browser')
  const launch = chromium.launchPersistentContext.bind(chromium)
  let starts = 0
  t.mock.method(chromium, 'launchPersistentContext', async (path, options) => {
    assert.equal(path, directory)
    const ctx = await launch(path, { ...options, headless: true, offline: true })
    t.after(async () => {
      await ctx.close().catch(() => {})
    })
    await ctx.route('**/*', (route) =>
      route.fulfill({
        contentType: 'text/html;charset=utf-8',
        body: '<script>if(localStorage.getItem("mock")==="verified") document.write(\'<a href="/logout">退出</a>\')</script>',
      }),
    )
    starts++
    return ctx
  })
  const s = AbortSignal.timeout(30000)
  const create = () => {
    const portal = new lib.Portal({ browser: 'chrome', queryTimeoutMs: 5000 })
    const board = new lib.Board(new lib.Courses(portal), new lib.Reservations(portal))
    let route
    lib.register(
      {
        tools: { register() {} },
        connection: {
          fetch: {
            register(r) {
              route = r
            },
          },
        },
        on() {},
      },
      board,
    )
    const post = async (method, params) =>
      route.fetch(
        new Request('http://localhost' + route.path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-one-thu': 'panel' },
          body: JSON.stringify({ method, params }),
        }),
      )
    return { portal, board, post }
  }
  const a = create()
  assert.equal((await a.portal.status(s)).remembered, undefined)
  assert.equal((await a.post('remember', {})).status, 400)
  await assert.rejects(a.board.read({}, { area: 'course', action: 'login', remember: true }, s))
  assert.equal(starts, 0)
  assert.equal((await (await a.post('remember', { confirmed: true })).json()).remembered, true)
  assert.equal(starts, 1)
  const first = await a.portal.tabs.get('home')
  await first.evaluate(() => localStorage.setItem('mock', 'verified'))
  const b = create()
  await assert.rejects(b.portal.login(s), /正在使用/)
  await assert.rejects(b.portal.logout(), /正在使用/)
  await a.board.close()
  assert.equal((await b.portal.status(s)).remembered, true)
  assert.equal(starts, 1)
  await b.portal.login(s)
  assert.equal(starts, 2)
  assert.equal((await b.portal.status(s)).connected, true)
  assert.equal((await b.post('close', { confirmed: false })).status, 400)
  assert.equal((await b.portal.status(s)).connected, true)
  assert.equal((await b.post('close', { confirmed: true })).status, 200)
  await assert.rejects(access(directory))
  assert.equal((await b.portal.status(s)).remembered, undefined)
})
test('an unrelated directory is never launched or removed as a managed profile', async (t) => {
  const home = await isolated(t)
  const directory = join(home, 'plugins-data', 'one-thu', 'web', 'campus-browser')
  await mkdir(directory, { recursive: true })
  const unrelated = join(directory, 'unrelated')
  await writeFile(unrelated, 'preserve')
  const portal = new lib.Portal({ browser: 'chrome', queryTimeoutMs: 5000 })
  await assert.rejects(portal.login(AbortSignal.timeout(5000), true), /安全访问/)
  await portal.logout()
  assert.equal(await readFile(unrelated, 'utf8'), 'preserve')
})
