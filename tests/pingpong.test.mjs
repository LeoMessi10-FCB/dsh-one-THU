import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { lib } from './runtime.mjs'
import { pingpong } from './pingpong-fixture.mjs'

async function setup(t) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const day = lib.beijing(1)
  const audit = await pingpong(ctx, day)
  const portal = new lib.Portal({ browser: 'chrome', queryTimeoutMs: 15000 })
  portal.browser = browser
  portal.context = ctx
  const home = await ctx.newPage()
  await home.goto(lib.sites.home)
  portal.tabs.set('home', Promise.resolve(home))
  const board = new lib.Board(new lib.Courses(portal), new lib.Reservations(portal))
  const tools = {}
  lib.register(
    {
      on() {},
      connection: { fetch: { register() {} } },
      tools: {
        register(t) {
          tools[t.name] = t
        },
      },
    },
    board,
  )
  const agent = {}
  const signal = () => AbortSignal.timeout(18000)
  const q = { area: 'sport', action: 'search', keyword: '乒乓球', date: day }
  const run = async (args = q) =>
    JSON.parse(await tools.one_thu_search.execute(args, { agent, signal: signal(), callId: 'offline' }))
  const prepare = (ref, operation = 'sport') =>
    board.prepare(agent, { operation, items: [{ ref }] }, signal())
  const confirm = (plan) => board.confirm(agent, plan.ticket, signal())
  return { run, prepare, confirm, q, audit, ctx, read: () => board.read(agent, q, signal()) }
}
test('one_thu_search survives failed initial read and delayed hover, retains the 16th table and rechecks its session', async (t) => {
  const { run, prepare, confirm, audit, q, read, ctx } = await setup(t)
  const result = await run()
  assert.deepEqual(
    result.rows.map((r) => r.court),
    ['乒2', '乒16'],
  )
  assert.doesNotMatch(JSON.stringify(result), /session-16|court-16|北体网球/)
  const plan = await prepare(result.rows[1].ref)
  assert.match(plan.lines.join(' '), /乒16/)
  assert.match(plan.lines.join(' '), /19:00/)
  audit.taken = true
  assert.equal((await confirm(plan)).completed.length, 0)
  audit.taken = false
  const selected = await run({ ...q, court: '乒16', start: '19:00' })
  assert.equal(selected.total, 1)
  audit.swapped = true
  assert.equal((await confirm(await prepare(selected.rows[0].ref))).completed.length, 0)
  audit.swapped = false
  const all = await read()
  assert.equal(all.grids[0].courts.length, 16)
  const opened = await confirm(await prepare(all.rows.at(-1).ref))
  assert.match(opened.lines[0], /乒16/)
  assert.equal(opened.completed.length, 1)
  const handed = ctx.pages().at(-1)
  assert.equal(
    await handed
      .locator('section')
      .filter({ hasText: '乒16' })
      .locator('button')
      .evaluate((el) => el.getAnimations().length),
    1,
  )
  audit.failNext = true
  const partial = await run()
  assert.match(partial.message, /不完整|部分/)
  assert.deepEqual(
    partial.rows.map((x) => x.court),
    ['乒2'],
  )
  assert.notEqual(handed, ctx.pages().at(-1))
  assert.equal(await handed.locator('section').count(), 16)
  assert.ok(!audit.calls.includes('/never'))
})
test('catalog lists both levels and opens only the selected official service without accepting its terms', async (t) => {
  const { run, prepare, confirm, audit } = await setup(t)
  const list = await run({ area: 'sport', action: 'catalog' })
  assert.deepEqual(
    list.catalog.map((x) => x.venues),
    [['北体网球'], ['北体兵乓球']],
  )
  assert.deepEqual(
    list.rows.map((r) => r.title),
    ['健身中心', '体能训练和康复中心', '训练、辅导课'],
  )
  assert.equal(list.rows[0].title, '健身中心')
  assert.deepEqual(list.rows[0].actions, ['guide'])
  for (const { title } of list.rows) {
    const directory = await run({ area: 'sport', action: 'catalog' })
    const choice = directory.rows.find((r) => r.title === title)
    assert.equal((await confirm(await prepare(choice.ref, 'guide'))).completed.length, 1)
  }
  assert.deepEqual(audit.calls, [])
})
test('authorization failure on the initial read never falls back to the menu', async (t) => {
  const { run, audit } = await setup(t)
  audit.denied = true
  await assert.rejects(run(), /验证/)
  assert.equal(audit.calls.length, 1)
})
test('API tennis courts with simultaneous starts stay distinct through chat pages, past times are excluded', async () => {
  const date = lib.beijing(1)
  const session = {
    beginDate: date,
    beginTime: '19:00',
    endTime: '20:00',
    reserveStatus: { reserveStatus: 'Y' },
  }
  const records = Array.from({ length: 27 }, (_, i) => ({
    uuid: 'hidden-id-' + i,
    siteName: '网' + (i + 1),
    sceneUuid: 'court',
    sessionVo: [session, session],
  }))
  const portal = {
    async json(site, path) {
      if (path.endsWith('/scene/list')) return { code: 0, data: [{ sceneName: '北体网球', uuid: 'court' }] }
      if (path.includes('/scene/detail')) return { code: 0, data: { sceneUseType: 2 } }
      if (path.endsWith('/current/page')) return { code: 0, data: { records, total: records.length } }
      if (path.includes('/lottery/scene')) return { code: 0, data: false }
      return { code: 0, data: [] }
    },
  }
  const tools = {}
  const board = new lib.Board(new lib.Courses(portal), new lib.Reservations(portal))
  lib.register(
    {
      on() {},
      connection: { fetch: { register() {} } },
      tools: {
        register(t) {
          tools[t.name] = t
        },
      },
    },
    board,
  )
  const request = { area: 'sport', action: 'search', date, keyword: '网球', page: 2 }
  const page = JSON.parse(
    await tools.one_thu_search.execute(request, { agent: {}, signal: AbortSignal.timeout(1000) }),
  )
  assert.deepEqual(
    page.rows.map((r) => r.court),
    ['网26', '网27'],
  )
  assert.equal(board.refs.size, 2)
  assert.deepEqual(
    [...board.refs.keys()],
    page.rows.map((row) => row.ref),
  )
  assert.equal(page.total, 27)
  assert.equal(page.summary[0].times[0].courts.length, 27)
  assert.equal(page.pages, 2)
  const panel = await board.read({}, request, AbortSignal.timeout(1000))
  assert.equal(panel.rows.length, 27)
  assert.equal(board.refs.size, 29)
  assert.ok(!JSON.stringify(page).includes('hidden-id-'))
  const past = lib.beijing(-1)
  assert.equal(
    lib.project(
      { ...request, date: past },
      {
        available: [
          {
            sceneName: '网球',
            sceneUuid: 's',
            date: past,
            court: '网1',
            beginTime: '19:00',
            endTime: '20:00',
          },
        ],
      },
    ).options.length,
    0,
  )
})
test('a specific court or start never suggests an unrelated lottery or an ended slot', () => {
  const date = lib.beijing(1)
  const data = {
    available: [],
    lottery: [
      {
        sceneName: '北体',
        plans: [{ lotteryUuid: 'a', title: '整馆抽签', dates: [{ date, unAvailableStatus: 0 }] }],
      },
    ],
  }
  for (const filter of [{ court: '乒3' }, { start: '18:00' }]) {
    const result = lib.project({ area: 'sport', action: 'search', date, ...filter }, data)
    assert.deepEqual(result.options, [])
    assert.match(result.message, /筛选条件/)
  }
})
