import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import iconv from 'iconv-lite'
import { lib } from './runtime.mjs'

// Synthetic examples specify the intended contract independently of the field rules.
// They are not a statement of which pages a particular campus account can access.
const examples = {
  教学计划完成情况: '课组名称 已修学分',
  课程替代: '原课程号 替代课程名称',
  缓考申请: '课程名称 缓考状态',
  开放交流时间: '交流主题 交流时间',
  文素学分: '申请项目 认定学分',
  文素论文: '论文题目 评阅状态',
  预约到书: '书名 保留截止日期',
  教学楼研讨间预约: '教室 空闲时段',
  胜因院22号预约: '空间名称 预约时间',
  会议室预定: '会议室名称 时间段',
  小班辅导: '辅导科目 辅导时间',
  工作坊: '工作坊名称 举办时间',
  咨询预约: '咨询领域 咨询时间',
  阳光长跑: '跑步时间 是否有效',
  体质测试: '测试项目 测试时间',
  马杯体育竞赛系统: '赛事名称 比赛日期',
  交费信息: '缴费项目 实缴金额',
  收费标准: '收费项目 收费标准',
  助学金查询: '助学金名称 发放状态',
  奖励资助申请: '奖项名称 审核状态',
  国际本科生奖学金: '奖学金名称 审核状态',
  亲友来访人员报备: '来访日期 报备状态',
  临时来访报备: '访问日期 审核结果',
  网上报修: '维修类型 报修状态',
  住宿服务: '住宿学期 入住状态',
  调宿申请: '调宿类型 申请状态',
  餐饮服务: '食堂名称 营业时间',
  门诊排班: '科室 出诊时间',
  转专业申请: '拟转入专业 当前环节',
  免试推研: '申请院系 办理状态',
  二学位辅修申请: '第二学位专业 审核结果',
  申请辅修学位: '辅修学位 申请状态',
  毕业及学位申请: '毕业学期 当前节点',
  本科生申请休学: '休学学期 审批结果',
  学生申诉: '申诉类型 处理状态',
  在读证明进度: '证明类型 办理进度',
  成绩单申请进度: '成绩单类型 处理状态',
  公派境外修读课程认定: '境外课程名称 认定结果',
  算力平台: '队列名称 剩余机时',
  实验室安全管理: '培训名称 是否通过',
  仪器共享服务平台: '仪器名称 所属单位',
  境外短期研修信息: '研修项目 报名截止时间',
  海外项目: '交流项目 审核状态',
  就业手续办理: '手续类型 办理状态',
  离校办理: '离校环节 是否办理',
  查询档案去向: '寄送日期 转递状态',
}
const signal = () => AbortSignal.timeout(15000)
const tab = (name) =>
  '<div role="tab" aria-selected="true">' + (lib.pageRules[name].tabs[0] ?? name) + '</div>'
const table = (...rows) =>
  '<table>' +
  rows.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') +
  '</table>'
async function chrome(t) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true })
  t.after(() => browser.close())
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  await ctx.route('**/*', (r) => r.fulfill({ contentType: 'text/html;charset=utf-8', body: '<html></html>' }))
  const page = await ctx.newPage()
  await page.goto('https://example.tsinghua.edu.cn/')
  return page
}
test('Chrome checks a subject and evidence for each campus view, with no identity fields', async (t) => {
  const names = Object.keys(examples).sort()
  assert.equal(names.length, 46)
  assert.deepEqual(lib.recordNames.filter(lib.usesServicePage).sort(), names)
  const page = await chrome(t)
  for (const name of names) {
    if (name === '预约到书') await page.goto('https://discover.lib.tsinghua.edu.cn/')
    const [first, last] = examples[name].split(' ')
    await page.setContent(
      '<h1>' +
        name +
        '</h1>' +
        tab(name) +
        table(['姓名', '证件号码', '申请时间', '状态'], ['private', 'private', '2026-12-16', '通过']) +
        table([first, '电话', '地址', last], ['示例一', 'private', 'private', '示例二']),
    )
    const result = await lib.visibleSheet(page, name, signal(), 100)
    assert.deepEqual(result.columns, [first, last], name)
    assert.deepEqual(result.rows, [['示例一', '示例二']], name)
    assert.equal(result.incompleteSources, undefined, name)
    if (name === '预约到书') await page.goto('https://example.tsinghua.edu.cn/')
  }
})
test('Chrome handles merged rows, nested cards, actual pagination, empty markers and control boundaries', async (t) => {
  const page = await chrome(t)
  const read = async (name, html, timeout = 100) => {
    await page.setContent('<h2>' + name + '</h2>' + tab(name) + html)
    return lib.visibleSheet(page, name, signal(), timeout)
  }
  const report = await read(
    '教学计划完成情况',
    '<table><tr><th>课组</th><th hidden>私密</th><th>课程名称</th><th>已修学分</th><th>学年学期</th></tr>' +
      '<tr><td rowspan="2">基础</td><td hidden>private</td><td>数学</td><td>4</td><td>2026-2027-1</td></tr>' +
      '<tr><td hidden>private</td><td>语文</td><td>2</td><td>2026-2027-1</td></tr></table>',
  )
  assert.deepEqual(report.rows, [
    ['基础', '数学', '4', '2026-2027-1'],
    ['基础', '语文', '2', '2026-2027-1'],
  ])
  const card = await read(
    '网上报修',
    '<div class="record-card"><dl><dt>报修时间：</dt><dd>2026-12-16 14:00</dd><dt>工单状态</dt><dd>已受理</dd><dt>地址</dt><dd>private</dd></dl></div><button aria-label="下一页">更多</button>',
  )
  assert.deepEqual(card.rows, [['2026-12-16 14:00', '已受理']])
  assert.deepEqual(card.incompleteSources, ['网上报修'])
  const names = ['维修类型', '工单状态']
  const empty = table(names, ['暂无记录'])
  const verified = await read('网上报修', empty, 1300)
  assert.equal(verified.rows.length, 0)
  for (const bad of [
    table(names, ['电灯', ''], ['', '已完成']),
    table(names, ['电灯', '<input value="private">']),
    table(names, ['138 0000 0000', '已完成']),
    '<div aria-busy="true">' + empty + '</div>',
    '<form>' + table(names, ['电灯', '已完成']) + '</form>',
    '<dl><dt>维修类型</dt><dd>电灯</dd></dl><dl><dt>工单状态</dt><dd>已完成</dd></dl>',
    '<div class="record-card"><dl><dt>维修类型</dt><dd>电灯</dd></dl><dl><dt>工单状态</dt><dd>已完成</dd></dl></div>',
  ])
    await assert.rejects(read('网上报修', bad), /未显示可核对/)
  await assert.rejects(
    read('在读证明进度', table(['申请时间', '状态'], ['2026-12-15', '已通过'])),
    /未显示可核对/,
  )
  await assert.rejects(read('交费信息', table(['收费项目', '收费标准'], ['学费', '20'])), /未显示可核对/)
  await assert.rejects(read('课程替代', table(['原课程', '学期'], ['数学', '秋'])), /未显示可核对/)
  await page.setContent(
    '<form><button type="submit" role="tab" onclick="document.title=\'unexpected\'">我的报修</button></form>' +
      table(names, ['电灯', '完成']),
  )
  await lib.visibleSheet(page, '网上报修', signal(), 100)
  assert.notEqual(await page.title(), 'unexpected')
})
test('campus-specific markers distinguish verified empty, header only, forms, and a closed application', async (t) => {
  const page = await chrome(t)
  const read = async (name, html, timeout = 1150) => {
    await page.setContent('<title>示例</title>' + tab(name) + html)
    return lib.visibleSheet(page, name, signal(), timeout)
  }
  await page.goto('https://zhjw.cic.tsinghua.edu.cn/student')
  const credits =
    '<table><thead><tr><th>序号</th><th>申请状态</th><th>申请日期</th><th>申请相关讲座</th></tr></thead><tbody class="yui-dt-message"><tr><td class="yui-dt-empty" colspan="4">空</td></tr></tbody><tbody class="yui-dt-data"></tbody></table>'
  assert.deepEqual((await read('文素学分', credits)).rows, [])
  await assert.rejects(read('文素学分', credits.replace('yui-dt-empty', 'yui-dt-loading'), 100), /已识别表头/)
  const run =
    '<form>' +
    table(
      ['学年学期', '学号', '姓名', '运动次数', '长跑距离', '得分'],
      ['2026-2027-1', 'private', 'private', '7', '21000', 'private'],
    ) +
    '</form>'
  assert.deepEqual((await read('阳光长跑', run)).rows, [['2026-2027-1', '7', '21000']])
  await assert.rejects(
    read('文素论文', '<form>' + table(['标题'], ['序号', '论文题目', '论文状态']) + '</form>', 100),
    /已识别表头/,
  )
  await assert.rejects(read('申请辅修学位', table(['暂未开放。'])), lib.ServiceClosed)
  await assert.rejects(read('毕业及学位申请', table(['尚未开始或已结束'])), lib.ServiceClosed)
  await page.setContent(
    '<title>境外短期研修</title>' + tab('境外短期研修信息') + '<form>' + table(['没有记录！']) + '</form>',
  )
  assert.equal((await lib.visibleSheet(page, '境外短期研修信息', signal(), 1300)).rows.length, 0)
  const schedule = table(['院系', '教师', '时间', '主题', '预约'])
  await page.setContent(
    '<title>开放交流</title><form><a href="#" onclick="event.preventDefault();document.querySelector(\'table\').insertRow().innerHTML=\'<td>系</td><td>示例</td><td>周一</td><td>讨论</td><td>申请</td>\'">查询</a></form>' +
      schedule,
  )
  assert.equal((await lib.visibleSheet(page, '开放交流时间', signal(), 1250)).rows.length, 1)
  await page.goto('https://thos.tsinghua.edu.cn/')
  await assert.rejects(read('课程替代', '<h2>课程替代申请表</h2>', 130), /未填写或提交/)
  await assert.rejects(read('申请辅修学位', table(['暂未开放。']), 100), lib.UnverifiedList)
  const recognition = table(['序号', '认定清华课程号', '认定清华课程名', '认定清华学分', '操作'], ['无数据'])
  const emptyForm = await read('公派境外修读课程认定', recognition)
  assert.equal(emptyForm.rows.length, 0)
  assert.deepEqual(emptyForm.incompleteSources, ['公派境外修读课程认定'])
  await page.goto('https://tutor.learning.tsinghua.edu.cn/')
  const course = table(
    ['序号', '老师', '科目', '可选时间', '操作'],
    ['1', 'private', '数学', '周五联系 13800000000', '预约'],
  )
  const booked = table(
    ['序号', '老师', '科目', '已约班级', '操作'],
    ['2', 'private', '语文', 'private', '查看'],
  )
  const tutorial = await read('小班辅导', course + booked)
  assert.deepEqual(tutorial.rows, [
    ['数学', '可选时间', ''],
    ['语文', '已约班级', ''],
  ])
  assert.deepEqual(tutorial.incompleteSources, ['小班辅导'])
})
test('records selects by visit date before paging and never substitutes application time', async (t) => {
  const page = await chrome(t)
  const keyword = '亲友来访人员报备'
  const target = lib.pageTarget(keyword)
  const row = ['来访日期', '人数', '报备状态', '申请时间']
  let data = [
    ['2026-12-17', '2', '已通过', '2026-12-16'],
    ['待定', '1', '审核中', '2026-12-16'],
    ...Array.from({ length: 13 }, () => ['2026年12月16日', '1', '已通过', '2026-12-15']),
  ]
  await page.context().route('**/*', (r) => {
    const url = new URL(r.request().url())
    const html = (body) => r.fulfill({ contentType: 'text/html;charset=utf-8', body })
    if (url.pathname.endsWith('/common/index'))
      return html(
        '<ul class="nav-tabs"><li><a href="/f/info/portal_fg/student/yyfwxxindex">应用导航</a></li></ul>',
      )
    if (url.pathname.endsWith('/yyfwxxindex'))
      return html(
        '<li class="alllist"><dt class="title">' +
          target.category +
          '</dt><dd><a target="_blank" href="/visits"><span>' +
          target.name +
          '</span></a></dd></li>',
      )
    return html(tab(keyword) + table(row, ...data))
  })
  const portal = new lib.Portal({ browser: 'chrome', queryTimeoutMs: 5000 })
  portal.tab = async () => page
  let held = 0
  portal.hold = () => {
    held++
    return () => held--
  }
  const board = { sessionSignal: (s) => s, courses: { portal } }
  const query = { topic: 'records', keyword, date: '2026-12-16' }
  const result = await lib.queryRecords(board, { ...query, page: 2 }, signal())
  assert.equal(result.matches, 13)
  assert.equal(result.rows.length, 1)
  assert.deepEqual(result.incompleteSources, [keyword])
  assert.equal(result.rows[0][0], '2026年12月16日')
  data = [
    ['待定', '2', '待定', '2026-12-16'],
    ['2026-02-30', '2', '已通过', '2026-12-16'],
  ]
  await assert.rejects(lib.queryRecords(board, query, signal()), /去掉 date/)
  assert.equal(held, 0)
  assert.equal(page.context().pages().length, 1)
})
const queryPublic = (keyword, options = {}) =>
  lib.queryRecords({ sessionSignal: (s) => s }, { topic: 'records', keyword, ...options }, signal())
test('five public views use anonymous fixed requests, with private detail blocks excluded', async (t) => {
  const pages = {
    'Housing___Dining.htm':
      '<table><tr><td><p>Test 示例餐厅</p></td><td><p>1st floor:<br>7:00-9:00<br>11:00-13:00</p></td></tr></table>',
    'lectures/index':
      '<div id="tab_appoint"><table><thead><tr><th>科目</th><th>时间</th><th>地点</th></tr></thead><tbody><tr><td>示例数学</td><td>2026年12月16日 9:00 - 2026年12月16日 11:00</td><td>一教</td><td>private</td></tr><tr><td colspan="5"><table><tr><td>private</td></tr></table></td></tr></tbody></table></div>',
    'topics/index':
      '<div class="conBody"><div class="topic_tag"><h3>主题</h3><p>简介</p></div><div class="topic_tag" hidden><h3>private</h3><p>private</p></div></div>',
    'ynzj.htm':
      '<div class="zjnry"><div class="left"><div class="con"><p>特长：示例专长</p><p>门诊时间：见公众号通知</p></div></div></div>',
    'wyzj.htm': '<html>服务繁忙</html>',
    'ms=goDevelopEquip': iconv.encode(
      '<ul class="list_num"><li class="active"><a class="list"><span>示例类别</span><span>2台</span></a></li></ul><div id="middle"><div class="equip"><p><strong>示例仪器</strong></p>地点:实验楼</div><div class="equip"><p><strong>二号仪器</strong></p>地点:</div></div>',
      'gbk',
    ),
  }
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    assert.equal(init.headers, undefined)
    assert.equal(new URL(url).protocol, 'https:')
    assert.ok(new URL(url).hostname.endsWith('.tsinghua.edu.cn'))
    const key = Object.keys(pages).find((k) => url.endsWith(k))
    assert.ok(key)
    seen.push(key)
    return new Response(pages[key])
  })
  const food = await queryPublic('餐饮服务', { filter: '示例' })
  assert.equal((await queryPublic('餐饮服务', { filter: '示例 8:05' })).matches, 1)
  assert.equal((await queryPublic('餐饮服务', { filter: '09:00' })).matches, 0)
  assert.equal((await queryPublic('餐饮服务', { filter: '１１：００' })).matches, 1)
  await assert.rejects(queryPublic('餐饮服务', { filter: '25:00' }), /有效时间/)
  assert.deepEqual(food.rows, [['示例餐厅', '1层', '07:00–09:00、11:00–13:00']])
  const tutorial = await queryPublic('小班辅导', { date: '2026-12-16' })
  assert.deepEqual(tutorial.rows, [['示例数学', '2026-12-16 09:00', '2026-12-16 11:00', '一教']])
  assert.equal(tutorial.incompleteSources, undefined)
  assert.deepEqual((await queryPublic('小班辅导', { date: '2026-12-17' })).rows, [])
  const workshop = await queryPublic('工作坊')
  assert.deepEqual(workshop.rows, [['主题', '简介']])
  const hospital = await queryPublic('门诊排班')
  assert.deepEqual(hospital.incompleteSources, ['门诊排班'])
  assert.deepEqual(hospital.rows, [['院内专家', '示例专长', '见公众号通知', '']])
  assert.match(hospital.note, /外院专家/)
  const equipment = await queryPublic('仪器共享服务平台')
  assert.deepEqual(equipment.rows, [
    ['示例类别', '示例仪器', '实验楼'],
    ['示例类别', '二号仪器', ''],
  ])
  assert.match(equipment.note, /1 台未列地点/)
  assert.equal(new Set(seen).size, 6)
  pages['lectures/index'] = pages['lectures/index'].replace('11:00', '11:00 已取消')
  await assert.rejects(queryPublic('小班辅导'), /未显示可核实/)
  pages['Housing___Dining.htm'] = '<form>' + pages['Housing___Dining.htm'] + '</form>'
  await assert.rejects(queryPublic('餐饮服务'), /未显示可核实/)
})
test('sync is explicit, authorized only for dual-source queries, and never silently changes source', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', () => {
    calls++
    throw Error('unexpected network')
  })
  const board = {
    sessionSignal: (s) => s,
    courses: {
      portal: {
        hold() {
          throw Error('校内验证')
        },
      },
    },
  }
  await assert.rejects(
    lib.queryRecords(board, { topic: 'records', keyword: '餐饮服务', sync: true }, signal()),
    /校内验证/,
  )
  assert.throws(() => lib.validateRecord({ keyword: '学分进度', sync: true }), /sync/)
  assert.throws(
    () => lib.validateRecord({ keyword: '考试安排', semester: '2026-2027-1', date: '2027-01-09' }),
    /二选一/,
  )
  assert.throws(() => lib.validateRecord({ keyword: '餐饮服务', date: '2026-12-16' }), /date/)
  assert.equal(calls, 0)
})

test('public snapshots keep the original time, isolate filters, expire and invalidate on failed refresh', async (t) => {
  let now = Date.UTC(2026, 11, 17), reads = 0, fail = false
  t.mock.method(Date, 'now', () => now)
  t.mock.method(globalThis, 'fetch', async () => {
    reads++
    return new Response(fail ? 'unavailable' :
      '<table><tr><td><p>Test 示例餐厅</p></td><td><p>1st floor:<br>7:00-9:00</p></td></tr></table>')
  })
  const board = { sessionSignal: (s) => s }
  const read = (options = {}) =>
    lib.queryRecords(board, { topic: 'records', keyword: '餐饮服务', ...options }, signal())
  const first = await read({ filter: '11:00' })
  assert.equal(first.matches, 0)
  now += 59999
  const hit = await read()
  assert.equal(hit.matches, 1)
  assert.equal(hit.observedAt, first.observedAt)
  assert.match(hit.note, /公开缓存/)
  assert.doesNotMatch(hit.note, /11:00/)
  assert.equal(reads, 1)
  now++
  assert.notEqual((await read()).observedAt, first.observedAt)
  assert.equal(reads, 2)
  assert.doesNotMatch((await read({ refresh: true })).note, /公开缓存/)
  assert.equal(reads, 3)
  fail = true
  await assert.rejects(read({ refresh: true }), /未显示可核实/)
  fail = false
  await read()
  assert.equal(reads, 5)
  await assert.rejects(read({ refresh: true, sync: true }), /refresh/)
  assert.throws(() => lib.validateRecord({ keyword: '全部成绩', refresh: true }), /refresh/)
})
