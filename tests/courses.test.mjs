import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { lib } from './runtime.mjs'
const { Courses, Portal, Reservations, Board, schoolReader, Campus, encodeSchool, periods, courseList } = lib

test('one offline browser context handles portal, academics, seats, learning and authorized course writes', async (t) => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  await ctx.newPage()
  const portal = new Portal({ queryTimeoutMs: 10000, browser: 'chrome' })
  portal.context = ctx
  portal.browser = browser
  const c = new Courses(portal),
    board = new Board(c, new Reservations(portal))
  portal.onReset = () => board.invalidate()
  const signal = new AbortController().signal
  const owner = {}
  await ctx.route('**/*', async (route) => {
    const u = new URL(route.request().url())
    const html =
      '<html><body><input name="_csrf" value="local-probe"><a href="/logout">退出</a></body></html>'
    if (route.request().isNavigationRequest() && u.hostname === 'student.tsinghua.edu.cn')
      return route.fulfill({
        contentType: 'text/html;charset=utf-8',
        body: '<section><div>C楼-南区预约</div><a href="#" onclick="guide.hidden=false;return false">说明</a></section><p id="guide" hidden>微信小程序</p>',
      })
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: html })
    if (u.pathname.endsWith('onlineAppRedirect'))
      return route.fulfill({
        json: { object: { roamingurl: 'http://zhjw.cic.tsinghua.edu.cn/portal3rd.do' } },
      })
    if (u.pathname === '/jxmh_out.do')
      return route.fulfill({ contentType: 'application/json;charset=UTF-8', body: 'm([])' })
    if (u.hostname === 'student.tsinghua.edu.cn')
      return route.fulfill({
        status: u.pathname === '/forbidden' ? 403 : u.pathname === '/done' ? 204 : 200,
        body: '',
      })
    if (u.pathname === '/user/index/book')
      return route.fulfill({
        contentType: 'text/html',
        body: '<table><tr id="list_23"><td>order</td><td>A</td><td>08:00</td><td>10:00</td><td>未开始</td></tr></table>',
      })
    if (u.hostname === 'learn.tsinghua.edu.cn') {
      assert.equal(u.searchParams.get('_csrf'), 'local-probe')
      return route.fulfill({
        json: u.pathname.endsWith('Semester')
          ? { result: { id: '2026-2027-1' } }
          : { resultList: [{ wlkcid: '1', kcm: '数学' }] },
      })
    }
    return route.abort()
  })
  const login = await board.read(owner, { area: 'course', action: 'login' }, signal)
  assert.equal(login.opened, true)
  await board.read(owner, { area: 'sport', action: 'login' }, signal)
  assert.equal(ctx.pages().length, 2)
  assert.equal((await board.read(owner, { area: 'room', action: 'status' }, signal)).connected, true)
  const campus = new Campus(schoolReader(portal))
  assert.equal((await campus.query({ topic: 'courses' }, signal)).entries[0].title, '数学')
  assert.deepEqual(await schoolReader(portal)('schedule', ['2026-12-01', '2026-12-06'], signal), [])
  await assert.rejects(portal.json('room', '/forbidden', signal), /学生清华/)
  const room = await portal.tabs.get('room')
  assert.equal(await room.locator('#guide').isVisible(), true)
  await assert.rejects(portal.json('room', '/empty', signal, { body: {} }), /回执/)
  assert.equal((await portal.json('room', '/done', signal, { body: {} })).empty, true)
  const ref = (await board.read(owner, { area: 'seat', action: 'mine' }, signal)).rows[0].ref
  const ticket = await board.prepare(owner, { operation: 'cancel', items: [{ ref }] }, signal)
  await assert.rejects(portal.text('course', '//example.com/', signal))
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
  await ctx.route('**/xkBks.*', async (route) => {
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
  assert.equal(r.course.flag, undefined) // Headerless column 12 can also be free text.
  const [mine] = (await c.query({ ...q, action: 'mine' }, signal)).rows
  assert.equal(mine.course.rank, 1)
  const run = (operation, waitlist = false) =>
    c.change(term, r.course, operation, { flag: 'required', rank: 1 }, waitlist, signal)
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
  await portal.close()
  await assert.rejects(board.confirm(owner, ticket.ticket, signal), /过期/)
  assert.equal((await portal.status(signal)).connected, false)
})
test('course time parsing, Chinese encoding, semester mismatch and locked rows', () => {
  assert.equal(encodeSchool('中'), '%D6%D0')
  assert.deepEqual(periods('周二 8:71-10:00 周二 08:31-10:72'), [])
  assert.deepEqual(periods('2-2(单周) 2-2(双周) 周六 12:15-14:00'), [
    { day: 2, begin: 590, end: 735 },
    { day: 6, begin: 735, end: 840 },
  ])
  const term = '2026-2027-1'
  assert.throws(() => courseList('<input name="p_xnxq" value="2025-2026-2">暂无记录', term, true), /其他学期/)
  const html =
    '<tr class="trr2"><td>不可退选</td><td>任选</td><td>优先志愿</td><td>10000999</td><td>数学</td><td>01</td><td>1-3(全周)</td></tr>'
  assert.deepEqual(courseList(html, term, true).rows[0].actions, [])
})

test('catalog notes and departments never decide the registration form', () => {
  const data = (header, content, department = '数学教学中心') => {
    const headings = [
      '开课院系',
      '课程号',
      '课序号',
      '课程名',
      '学分',
      '主讲教师',
      '本科生课容量',
      '本科生课余量',
      '研究生课容量',
      '研究生课余量',
      '上课时间',
      header,
    ]
    const row = [
      department,
      '12345673',
      '3',
      '微积分C(1)',
      '3',
      '教师',
      '60',
      '2',
      '',
      '',
      '1-1(全周)',
      content,
    ]
    const tr = (cls, cells) =>
      '<tr class="' + cls + '">' + cells.map((v) => '<td>' + v + '</td>').join('') + '</tr>'
    return courseList('<table>' + tr('trr1', headings) + tr('trr2', row) + '</table>', '2026-2027-1', false)
      .rows[0]
  }
  const row = data('选课文字说明', '限:双培计划、体育特长、艺术特长学生选课')
  assert.equal(row.course.flag, undefined)
  assert.match(row.detail, /体育特长/)
  assert.match(row.info, /请选择类别/)
  assert.equal(data('选课文字说明', '体育', '体育部').course.flag, undefined)
  assert.equal(data('课程属性', '体育特长学生').course.flag, undefined)
  assert.equal(data('课程类别', '任选', '体育部').course.flag, 'elective')
  assert.equal(data('课程属性', '体育课').course.flag, 'sports')
  assert.equal(data('课程类别', '限选课程').course.flag, 'restricted')
})
test('legacy course calls normalize once and all four forms retain the school wire names', async () => {
  const ref = 'ae8acf6e-e076-49da-a9ec-5f957a1fa38b'
  const semester = '2026-2027-1'
  for (const [old, field] of [
    ['kcm', 'name'],
    ['teacher', 'teacher'],
    ['kch', 'code'],
  ]) {
    const input = { area: 'course', action: 'search', semester, keyword: '课', by: old }
    assert.equal(lib.query.parse(input).by, field)
    assert.equal(lib.query.parse({ ...input, by: field }).by, field)
  }
  for (const [old, category, method, idField] of [
    ['bx', 'required', 'saveBxKc', 'p_bxk_id'],
    ['xx', 'restricted', 'saveXxKc', 'p_xxk_id'],
    ['rx', 'elective', 'saveRxKc', 'p_rx_id'],
    ['ty', 'sports', 'saveTyKc', 'p_rxTy_id'],
  ]) {
    const change = (flag) => lib.mutation.parse({ operation: 'enroll', items: [{ ref, rank: 1, flag }] })
    assert.deepEqual(change(old), change(category))
    const calls = []
    const courses = new Courses({
      async text(site, path, signal, opts) {
        calls.push({ path, form: opts.form })
        return opts.form ? '选课成功' : '<input name="token" value="test">'
      },
    })
    await courses.change(
      semester,
      { code: '12345673', seq: '03' },
      'enroll',
      change(old).items[0],
      false,
      new AbortController().signal,
    )
    assert.ok(calls[0].path.includes('m=' + old + 'Search&tokenPriFlag=' + old + '&'))
    assert.equal(calls[1].form.m, method)
    assert.equal(calls[1].form[idField], semester + ';12345673;03;')
  }
  assert.deepEqual(lib.toolSchema(lib.query).properties.by.enum, ['name', 'teacher', 'code'])
  assert.deepEqual(lib.toolSchema(lib.mutation).properties.items.items.properties.flag.enum, [
    'required',
    'restricted',
    'elective',
    'sports',
  ])
})
