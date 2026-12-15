import { spawn, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, dirname, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { once } from 'node:events'
import { chatFixture } from './chat.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const cli = process.env.DSH_BIN || join(dirname(process.execPath), 'node_modules/@deepseek-ai/dsh/lib/bin.js')
const version = JSON.parse(await readFile(join(dirname(cli), '../package.json'), 'utf8')).version
assert.equal(version, pkg.engines.dsh)
await mkdir('.smoke', { recursive: true })
const home = await mkdtemp(resolve('.smoke/dsh-'))
const dir = join(home, 'profiles/web'),
  bundle = join(dir, 'node_modules', pkg.name)
await mkdir(bundle, { recursive: true })
execFileSync('tar', ['-xzf', pkg.name + '-' + pkg.version + '.tgz', '--strip-components=1', '-C', bundle])
await writeFile(
  join(dir, 'package.json'),
  JSON.stringify({
    name: 'dsh-profile-web',
    private: true,
    dependencies: { [pkg.name]: pkg.version },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', pkg.name] } },
  }),
)
await writeFile(
  join(dir, 'probe.mjs'),
  `
export const inject=['tools','appReady']
export function apply(ctx) {
  ctx.effect(()=>ctx.appReady.onReady(async ()=>{
    const names = ctx.tools.schemas().filter(t=>t.name.startsWith('one_thu_')).map(t=>t.name).sort()
    const value = await ctx.tools.get('one_thu_search').execute({area:'course',action:'status'}, {agent:{},signal:AbortSignal.timeout(3000)})
    console.log('CAMPUS_RESULT '+JSON.stringify([names,JSON.parse(value)]))
  }))
}`,
)
const pingpong = process.argv.includes('--pingpong')
const chat = process.argv.includes('--chat')
  ? await chatFixture(bundle, process.argv.includes('--sport'), pingpong)
  : undefined
await writeFile(
  join(dir, 'cordis.patch.yml'),
  `${chat ? '- id: llm-deepseek\n  config: { baseURL: "' + chat.baseURL + '" }\n' : ''}- id: ui-settings-models
  config: { credentialOnboarding: false }
- insert:
    - id: campus-probe
      name: ./probe.mjs
`,
)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/TOKEN|SECRET|PASSWORD|KEY|^DSH_/i.test(k)),
)
if (chat)
  Object.assign(env, {
    DEEPSEEK_BASE_URL: chat.baseURL,
    DEEPSEEK_API_KEY: 'offline-fixture',
    NO_PROXY: '127.0.0.1,localhost',
  })
const child = spawn(
  process.execPath,
  [cli, '--profile', 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'],
  {
    cwd: home,
    env: { ...env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', USERPROFILE: home, HOME: home },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  },
)
let output = '',
  browser,
  page
const redact = (s) => s.replace(/https?:\/\/\S+/g, '[URL]').replace(/[a-zA-Z0-9_-]{34,}/g, '[redacted]')
child.stdout.on('data', (b) => (output += b))
child.stderr.on('data', (b) => (output += b))
try {
  let url
  for (let i = 0; i < 1200; i++) {
    url = output.match(/dsh web: (http:\/\/(?:127\.0\.0\.1|localhost):\d+\S*)/)?.[1]
    if (url || child.exitCode !== null) break
    await delay(100)
  }
  assert.ok(url, 'DSH startup failed')
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1376, height: 840 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(redact(e.message)))
  page.on('console', (m) => {
    if (m.type() === 'error' || /one-thu|slot entry crashed/.test(m.text()))
      errors.push(redact(m.text().slice(0, 250)))
  })
  await page.route('**/*', (r) =>
    new URL(r.request().url()).hostname === '127.0.0.1' || new URL(r.request().url()).hostname === 'localhost'
      ? r.continue()
      : r.abort(),
  )
  page.setDefaultTimeout(10000)
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  try {
    await button('清华校园').waitFor()
    await button('继续')
      .click({ timeout: 4500 })
      .catch(() => {})
    if (chat) await chat.exercise(page)
    await button('清华校园').click()
    await page.locator('.ot-panel').waitFor()
    console.log('Panel initial DOM nodes', await page.locator('.ot-panel *').count())
    if (chat && pingpong) {
      await button('体育场馆').click()
      if (chat.tomorrow) await page.getByRole('button', { name: /明天/ }).first().click()
      await button('场馆目录').click()
      await button('北体兵乓球').click()
      const court = button('北体兵乓球 乒16 19:00–20:30 可约')
      await court.waitFor()
      assert.equal(await button('北体兵乓球 乒1 19:00–20:30 不可选').isEnabled(), false)
      await court.scrollIntoViewIfNeeded()
      await page.locator('.ot-courts').screenshot({ path: '.smoke/courts.png' })
      const filter = page.getByRole('checkbox', { name: '仅看可选' })
      await filter.check()
      assert.equal(await button('北体兵乓球 乒1 19:00–20:30 不可选').count(), 0)
      assert.equal(await court.count(), 1)
      await button('按球台').click()
      await button('本科选课').click()
      assert.equal(await page.locator('.ot-courts').count(), 0)
      await button('体育场馆').click()
      await court.waitFor()
      assert.equal(await filter.isChecked(), true)
      assert.equal(await button('按球台').getAttribute('aria-pressed'), 'true')
      await filter.uncheck()
      await court.click()
      await button('核对详情').click()
      await button('确认前往预约').waitFor()
      assert.match(await page.locator('dialog[open]').innerText(), /乒16/)
      await page.keyboard.press('Escape')
      await button('按时间').click()
      await page.setViewportSize({ width: 390, height: 810 })
      await court.scrollIntoViewIfNeeded()
      await delay(350)
      await page.locator('.ot-courts').screenshot({ path: '.smoke/courts-mobile.png' })
      assert.ok(await page.locator('.ot-panel').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
      await page.setViewportSize({ width: 1376, height: 840 })
      await button('检查连接').click()
      await button('退出').click()
      await button('确认退出').click()
      await button('校园登录').waitFor()
      await button('本科选课').click()
    }
    await page.screenshot({ path: '.smoke/desktop.png' })
    await button('检查连接').click()
    await page.getByText('校园尚未连接，请先点击「校园登录」。', { exact: true }).waitFor()
    await button('微积分').click()
    const deniedQuery = page.waitForResponse(
      (r) => r.url().endsWith('/api/plugins/one-thu/request') && r.request().method() === 'POST',
    )
    await button('查课').click()
    await page.getByRole('alert').filter({ hasText: '请先点击' }).waitFor()
    assert.equal((await deniedQuery).status(), 400)
    for (const tab of ['体育场馆', '研讨间', '自习座位', '活动室']) {
      await button(tab).click()
      await page.getByRole('heading', { name: tab, exact: true }).waitFor()
    }
    assert.equal(await page.getByRole('button', { name: '校园登录', exact: true }).count(), 1)
    assert.doesNotMatch(await page.locator('.ot-panel').innerText(), /终端|npm run|导入本人/)
    const snapshot = output.match(/CAMPUS_RESULT (.+)/)
    assert.ok(snapshot, 'No tool probe')
    assert.deepEqual(JSON.parse(snapshot[1]), [
      ['one_thu_action', 'one_thu_campus', 'one_thu_search'],
      { connected: false, message: '校园尚未连接，请先点击「校园登录」。' },
    ])
    await button('体育场馆').click()
    await page.screenshot({ path: '.smoke/sport.png' })
    // Only the following UI exercise uses synthetic data. Never forward a write.
    await button('本科选课').click()
    const calls = []
    let signedIn = false,
      savedProfile = false,
      background = false
    let card = 12
    const sportCalls = []
    await page.route('**/api/plugins/one-thu/request', (r) => {
      const { method, params } = r.request().postDataJSON()
      if (method === 'remember') {
        assert.deepEqual(params, { confirmed: true })
        signedIn = true
        return r.fulfill({ json: { opened: true, remembered: true, message: '已打开校园窗口。' } })
      }
      if (method === 'background') {
        assert.deepEqual(params, { confirmed: true })
        background = true
      }
      if (method === 'query' && params.action === 'login') {
        background = savedProfile && !signedIn
        signedIn ||= savedProfile
      }
      if (method === 'background' || (method === 'query' && ['status', 'login'].includes(params.action)))
        return r.fulfill({
          json: { opened: signedIn, connected: signedIn, remembered: signedIn || savedProfile, background },
        })
      if (params.area === 'sport') {
        sportCalls.push(params.action)
        if (params.action === 'mine')
          return r.fulfill({
            json: {
              rows: [{ ref: 'order', title: '网页订单', actions: [] }],
              message: '请在学校页面核对取消。',
            },
          })
        if (params.action === 'lotteries')
          return r.fulfill({
            json: { rows: [{ ref: 'draw', title: '抽签示例', actions: [], info: '待出签' }] },
          })
        assert.equal(params.keyword, '羽毛球')
        return r.fulfill({
          json: {
            rows: [
              {
                ref: 'court',
                title: '甲馆羽毛球',
                detail: params.date + ' · 08:00 – 09:00',
                actions: ['sport'],
              },
            ],
          },
        })
      }
      if (params.operation === 'sport') {
        assert.deepEqual(params.items, [{ ref: 'court' }])
        sportCalls.push('preview')
        return r.fulfill({
          json: { ticket: 'sports-ticket', preview: '前往预约', lines: ['甲馆羽毛球 · 08:00 – 09:00'] },
        })
      }
      if (params.ticket === 'sports-ticket') {
        sportCalls.push(method)
        return r.fulfill({ json: { lines: ['已核对测试场地，请本人选场。'] } })
      }
      if (method === 'close') {
        signedIn = false
        assert.equal(params.confirmed, true)
        return r.fulfill({ json: { message: '已退出校园登录。' } })
      }
      if (method === 'campus') {
        if (!signedIn)
          return r.fulfill({
            status: 400,
            json: { error: '请先点击「校园登录」，在学校统一认证窗口完成验证。', loginRequired: true },
          })
        if (params.topic === 'electricity') {
          if (background) {
            background = false
            return r.fulfill({ status: 400, json: { error: '宿舍电费需要本人验证。' } })
          }
          return r.fulfill({
            json: {
              entries: [{ kind: '宿舍电费', time: '', title: '剩余 42.5 度', detail: '上次抄表记录' }],
              notes: [],
            },
          })
        }
        if (params.topic === 'rain' && !background)
          return r.fulfill({
            json: {
              entries: [
                {
                  kind: '作业',
                  title: '已批改样本',
                  time: '',
                  detail: '雨课堂 · 数学 · 已批改',
                  pending: false,
                },
                {
                  kind: '作业',
                  title: '待核对样本',
                  time: '',
                  detail: '雨课堂试卷 · 数学 · 部分完成',
                  pending: true,
                },
              ],
              notes: [],
            },
          })
        if (params.topic === 'rain' || params.topic === 'oj') {
          background = false
          return r.fulfill({
            status: 400,
            json: { error: params.topic === 'rain' ? '雨课堂需要扫码验证。' : 'OJ 需要身份验证。' },
          })
        }
        if (params.topic === 'card') {
          const balance = card
          card = 35
          return r.fulfill({
            json: {
              entries: [{ kind: '校园卡', title: balance + ' 元', time: '', detail: '正常' }],
              notes: [],
              balance,
            },
          })
        }
        return r.fulfill({
          json: {
            entries: [
              { kind: '课程', title: '微积分', time: '周一 08:00', detail: '六教 · 示例教室' },
              { kind: '日程', title: '小组讨论', time: '周一 15:00', detail: '图书馆研讨间' },
              {
                kind: '作业',
                title: '程序设计 · 第四次作业',
                pending: true,
                time: '周二 23:59',
                detail: '网络学堂',
              },
            ],
            notes: ['离线示例数据'],
          },
        })
      }
      if (params.action === 'ratings') {
        assert.equal(params.courseCode, '12345673')
        assert.equal(params.keyword, '微积分')
        assert.equal(params.section, '01')
        return r.fulfill({
          json: {
            ratings: {
              name: '微积分',
              code: params.courseCode,
              section: params.section,
              semester: params.semester,
              notes: [],
              official: [
                { teacher: '示例教师', mean: 6.5, count: 2, highPercent: 100, counts: [0, 0, 0, 0, 0, 1, 1] },
              ],
              community: [
                {
                  department: '示例院系',
                  mean: 4.5,
                  count: 2,
                  teacher: '示例教师',
                  communityId: '722',
                },
              ],
            },
          },
        })
      }
      if (params.action === 'timetable')
        return r.fulfill({
          json: { schedule: [{ day: '周一', hours: '08:00–09:35', title: '微积分', detail: '测试数据' }] },
        })
      calls.push([method, params])
      const row = {
        title: '微积分',
        ref: 'fixture',
        detail: '12345673 / 01 · 示例教师',
        info: '余量 6 / 30',
        course: { code: '12345673', seq: '01', teacher: '示例教师', credits: 3, spans: [] },
        actions: ['enroll'],
      }
      return r.fulfill({
        json:
          method === 'query'
            ? { rows: [row] }
            : method === 'preview'
              ? { ticket: 'fixture-ticket', lines: ['微积分 · 第一志愿'], preview: '提交选课' }
              : { lines: ['模拟提交完成'] },
      })
    })
    await button('学习日程').click()
    const rainBox = page.getByRole('checkbox', { name: '雨课堂', exact: true })
    const ojBox = page.getByRole('checkbox', { name: 'OJ', exact: true })
    await rainBox.check()
    await ojBox.check()
    await button('查询七日日程').click()
    const oldPrompt = page.getByRole('alert').filter({ hasText: '请先点击「校园登录」' })
    await oldPrompt.waitFor()
    const save = page.getByRole('checkbox', { name: '在本机保留登录' })
    assert.equal(await save.isChecked(), false)
    await save.check()
    await page.getByText(/仅限个人设备/).waitFor()
    await button('校园登录').click()
    await page.getByText('已启用本机保留登录').waitFor()
    await button('检查连接').click()
    await page.getByText('门户已连接', { exact: true }).waitFor()
    await button('转入后台').click()
    await page.getByText(/保存填写的内容/).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(background, false)
    await button('转入后台').click()
    await button('确认转入后台').click()
    await page.getByText('后台已连接', { exact: true }).waitFor()
    assert.equal(await button('转入后台').count(), 0)
    await oldPrompt.waitFor({ state: 'hidden' })
    assert.ok(await rainBox.isChecked())
    assert.ok(await ojBox.isChecked())
    await button('本科选课').click()
    await button('校园窗口').click()
    await page.getByText('门户已连接', { exact: true }).waitFor()
    assert.equal(background, false)
    await button('查课').click()
    await button('查看评分').click()
    const ratings = page.locator('dialog[open] .ot-scores')
    await ratings.waitFor()
    assert.match(await ratings.innerText(), /6.50 \/ 7/)
    assert.match(await ratings.innerText(), /4.50 \/ 5/)
    assert.equal(await ratings.locator('meter').count(), 7)
    assert.match(await ratings.innerText(), /课序号 01/)
    assert.match(await ratings.innerText(), /社区条目 #722/)
    await page.setViewportSize({ width: 390, height: 810 })
    await delay(350)
    assert.ok(await ratings.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await page.locator('dialog[open]').screenshot({ path: '.smoke/ratings-mobile.png' })
    await button('关闭评分').click()
    await page.setViewportSize({ width: 1376, height: 840 })
    await button('加入清单').click()
    assert.equal(await button('核对并选课').isEnabled(), false)
    await page.getByRole('combobox', { name: '课程类别' }).selectOption('required')
    await button('核对并选课').click()
    await button('核对详情').click()
    await button('确认提交选课').waitFor()
    assert.deepEqual(
      calls.map((c) => c[0]),
      ['query', 'preview'],
    )
    await page.keyboard.press('Escape')
    await button('核对并选课').click()
    await button('核对详情').click()
    await button('确认提交选课').click()
    await page.getByText('模拟提交完成', { exact: true }).waitFor()
    assert.deepEqual(
      calls.map((c) => c[0]),
      ['query', 'preview', 'discard', 'preview', 'confirm'],
    )
    assert.deepEqual(calls.at(-1)[1], { ticket: 'fixture-ticket' })
    await button('周课表').click()
    await page.getByText('08:00–09:35').waitFor()
    await button('学习日程').click()
    await button('查询七日日程').click()
    for (const mode of ['极简', '完整', '实用']) {
      await button(mode).click()
      await page.getByText('程序设计 · 第四次作业').waitFor()
      await page.getByText('七天内待交或待核对 1 项').waitFor()
    }
    await page.screenshot({ path: '.smoke/agenda.png' })
    for (const service of ['雨课堂', 'OJ 作业']) {
      await button('转入后台').click()
      await button('确认转入后台').click()
      await page.getByText('后台已连接', { exact: true }).waitFor()
      await button(service).click()
      await page
        .getByRole('alert')
        .filter({ hasText: service === '雨课堂' ? '扫码验证' : 'OJ 需要身份验证' })
        .waitFor()
      await page.getByText('门户已连接', { exact: true }).waitFor()
      assert.equal(background, false)
      if (service === '雨课堂') {
        await button('查询雨课堂').click()
        const done = page.getByRole('article').filter({ hasText: '已批改样本' })
        await done.getByText('雨课堂 · 数学 · 已批改', { exact: true }).waitFor()
        assert.equal(await done.locator('.ot-due').count(), 0)
        await page.getByRole('article').filter({ hasText: '待核对样本' }).locator('.ot-due').waitFor()
      }
    }
    await button('校园生活').click()
    await button('查询校园卡').click()
    await page.getByText(/校园卡余额偏低/).waitFor()
    await button('刷新').click()
    await page.getByText('35 元').waitFor()
    assert.equal(await page.getByText(/校园卡余额偏低/).count(), 0)
    await button('转入后台').click()
    await button('确认转入后台').click()
    await page.getByText('后台已连接', { exact: true }).waitFor()
    await button('宿舍电费').click()
    await page.getByRole('alert').filter({ hasText: '宿舍电费需要本人验证' }).waitFor()
    await page.getByText('门户已连接', { exact: true }).waitFor()
    await button('查询宿舍电费').click()
    await page.getByText('剩余 42.5 度').waitFor()
    await button('体育场馆').click()
    await button('羽毛球').click()
    await page.getByRole('button', { name: /明天/ }).first().click()
    const selected = await page.getByLabel('预约日期').first().inputValue()
    await button('查询空闲').click()
    await page.getByText(selected + ' · 08:00 – 09:00').waitFor()
    await button('前往预约').click()
    await button('核对详情').click()
    await button('确认前往预约').waitFor()
    await page.keyboard.press('Escape')
    await button('前往预约').click()
    await button('核对详情').click()
    await button('确认前往预约').click()
    await page.getByText('已核对测试场地，请本人选场。').waitFor()
    await button('查看最新记录').click()
    await page.getByText('网页订单').waitFor()
    assert.equal(await page.getByRole('button', { name: '取消预约' }).count(), 0)
    await button('抽签记录').click()
    await page.getByText('待出签').waitFor()
    assert.deepEqual(sportCalls, ['search', 'preview', 'discard', 'preview', 'confirm', 'mine', 'lotteries'])
    await button('查空闲').click()
    await page.emulateMedia({ colorScheme: 'dark' })
    await delay(450)
    await page.screenshot({ path: '.smoke/dark.png' })
    await page.emulateMedia({ colorScheme: 'light' })
    await page.setViewportSize({ width: 390, height: 810 })
    await delay(500)
    await page.screenshot({ path: '.smoke/mobile.png' })
    await page.locator('.ot-panel').waitFor()
    assert.ok(await page.locator('.ot-panel').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await button('退出').click()
    await page.getByText(/删除本机保存的校园浏览器资料/).waitFor()
    await page.keyboard.press('Escape')
    assert.equal(signedIn, true)
    await button('退出').click()
    await button('确认退出').click()
    await page.getByText('已退出校园登录。', { exact: true }).waitFor()
    await button('校园登录').waitFor()
    assert.equal(await page.getByText('35 元').count(), 0)
    // Simulate a cold restart with only a saved profile. Status must stay passive.
    savedProfile = true
    background = false
    await button('检查连接').click()
    await button('恢复登录').waitFor()
    assert.equal(signedIn, false)
    await button('恢复登录').click()
    await page.getByText('后台已连接', { exact: true }).waitFor()
    assert.equal(background, true)
    await button('校园窗口').click()
    await page.getByText('门户已连接', { exact: true }).waitFor()
    assert.equal(background, false)
    assert.ok(!errors.some((m) => /one-thu|slot entry crashed/i.test(m)))
    console.log(
      'DSH ' +
        version +
        ' packed web profile OK, tools, 7 tabs, agenda, card alert, owner Fetch and simulated confirmation verified',
    )
  } finally {
    const unexpected = errors.filter((m) => !m.includes('400 (Bad Request)'))
    if (unexpected.length) console.log('Client diagnostics:', unexpected.slice(-5))
  }
} catch (e) {
  console.error(redact(output).slice(-2300))
  if (page) {
    console.log(redact((await page.locator('body').innerText()).slice(0, 500)))
    await page.screenshot({ path: '.smoke/failure.png' })
  }
  console.error(redact(String(e)).slice(0, 500))
  process.exitCode = 1
} finally {
  await chat?.close()
  await browser?.close()
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit')
    child.kill()
    await done
  }
}
