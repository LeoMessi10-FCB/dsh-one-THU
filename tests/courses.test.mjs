import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { lib } from './runtime.mjs'
const { Courses, installPage } = lib

test('offline Chrome runs the packed NextTHUxk data layer and only authorized POSTs', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const c = new Courses({ queryTimeoutMs: 10000 })
  const signal = new AbortController().signal
  await installPage(page)
  c.page = page
  const term = '2026-2027-1'
  const row = (cells) =>
    '<table><tr class="trr2">' + cells.map((v) => '<td>' + v + '</td>').join('') + '</tr></table>'
  const course = row([
    '计算机系',
    '12345673',
    '01',
    '程序设计',
    '3',
    '陈老师',
    '60',
    '24',
    '',
    '',
    '1-1(全周)',
    '必修',
  ])
  const selected = row([
    '<input name="p_del_id" value="2026-2027-1;12345673;01;">',
    '必修',
    '第一志愿',
    '12345673',
    '程序设计',
    '01',
    '1-1(全周)',
    '陈老师',
    '3',
  ])
  const posts = []
  let queue = false,
    expired = false,
    changed = false
  await page.route('**/xkBks.*', async (route) => {
    const r = route.request(),
      u = new URL(r.url())
    let body = '<form><input name="token" value="synthetic"></form>'
    if (r.method() === 'POST') {
      const form = new URLSearchParams(r.postData())
      const m = form.get('m')
      posts.push(Object.fromEntries(form))
      if (m === 'changeZY') {
        changed = true
        body = '<script>showMsg("志愿调整成功")</script>'
      } else if (m === 'deleteYxk') body = '<script>showMsg("退选成功")</script>'
      else if (m === 'saveBksKcDl') body = '<script>showMsg("加入队列成功")</script>'
      else if (queue) body += '是否排队 saveBksKcDl'
      else body = '<script>showMsg("选课成功")</script>'
    } else if (u.searchParams.get('m') === 'kkxxSearch') body += course
    else if (u.searchParams.get('m') === 'yxSearchTab')
      body += changed ? selected.replace('第一志愿', '第二志愿') : selected
    if (expired) body = '<title>电子身份服务系统</title>'
    await route.fulfill({ contentType: 'text/html; charset=utf-8', body })
  })
  const q = { area: 'course', action: 'search', semester: term, keyword: '程序设计' }
  const [r] = (await c.query(q, signal)).rows
  assert.equal(r.title, '程序设计')
  assert.equal(r.course.spans[0].day, 1)
  assert.equal(r.course.remaining, 24)
  const [mine] = (await c.query({ ...q, action: 'mine' }, signal)).rows
  assert.equal(mine.course.zy, 1)
  const run = (operation, waitlist = false) =>
    c.change(term, r.course, operation, { flag: 'bx', rank: 1 }, waitlist, signal)
  assert.equal(await run('enroll'), '选课成功')
  assert.equal(posts[0].p_bxk_id, term + ';12345673;01;')
  assert.equal(posts[0].p_bxk_xkzy, '1')
  assert.equal(await c.change(term, mine.course, 'rank', { rank: 2 }, false, signal), '志愿已调整')
  assert.equal(posts[1].jhzy_zy, '2')
  assert.equal(await run('drop'), '已退选')
  queue = true
  await assert.rejects(run('enroll'), /未授权/)
  assert.equal(await run('enroll', true), '已加入候补')
  assert.deepEqual(
    posts.map((x) => x.m),
    ['saveBxKc', 'changeZY', 'deleteYxk', 'saveBxKc', 'saveBxKc', 'saveBksKcDl'],
  )
  expired = true
  await assert.rejects(c.query(q, signal))
  await assert.rejects(c.query({ ...q, action: 'mine' }, signal))
})
