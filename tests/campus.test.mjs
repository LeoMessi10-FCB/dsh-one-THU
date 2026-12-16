import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const { Campus, Board, Notice } = lib
const signal = new AbortController().signal
const date = '2026-12-14'
test('a weekly selection view informs booking previews, never crosses owners', async () => {
  const courses = [
    {
      title: '数学',
      detail: '示例教师',
      course: { name: '数学', credits: 3, spans: [{ day: 1, begin: 480, end: 575 }] },
    },
    { title: '待定', detail: '未知', course: { name: '待定', credits: 1, spans: [] } },
  ]
  const b = new Board(
    { query: async () => ({ rows: courses }) },
    {
      query: async () => ({
        options: [
          {
            row: {
              title: 'A',
              detail: date,
              info: '开放',
              start: '08:00',
              end: '12:00',
              actions: ['reserve'],
            },
            id: '1',
          },
        ],
      }),
      change: async () => '',
    },
  )
  const user = {}
  const r = await b.read(user, { area: 'course', action: 'timetable', semester: '2026-2027-1' }, signal)
  assert.deepEqual(
    r.schedule.map((l) => l.hours),
    ['08:00–09:35', '时间待核对'],
  )
  const q = { area: 'space', action: 'search', date }
  assert.doesNotMatch((await b.read({}, q, signal)).rows[0].info, /撞课/)
  const row = (await b.read(user, q, signal)).rows[0]
  assert.match(row.info, /数学 撞课/)
  const preview = async (start) =>
    (
      await b.prepare(user, { operation: 'reserve', start, end: '10:00', items: [{ ref: row.ref }] }, signal)
    ).lines.join()
  assert.doesNotMatch(await preview('09:35'), /撞课/)
  assert.match(await preview('09:34'), /撞课/)
})
test('seven day agenda combines independent sources, handles partial responses and strips private fields', async () => {
  const responses = {
    schedule: [
      { courseName: '体育', date, startTime: '10:00', raw: 'private' },
      { category: '个人日历', courseName: '讨论', date, startTime: '09:00', note: 'private' },
    ],
    courses: {
      rows: [
        { id: 'a', name: '数学' },
        { id: 'b', summary: { pendingHomework: 0 } },
      ],
    },
    pending: {
      rows: [
        { title: '已交', submitted: true, deadline: date },
        { title: '作业', deadline: date + ' 21:00', submitted: false, content: 'private' },
        { title: '下周', deadline: '2026-12-21' },
      ],
    },
    oj: { partial: true, rows: [{ title: '竞赛', deadline: date + ' 22:00' }] },
  }
  const calls = []
  const c = new Campus(async (op, args) => {
    calls.push([op, args])
    if (!responses[op]) throw new Notice('暂不可用')
    return responses[op]
  })
  const result = await c.query({ topic: 'agenda', date, oj: true, rain: true }, signal)
  assert.deepEqual(calls[0], ['schedule', [date, '2026-12-20']])
  assert.deepEqual(
    calls.filter(([op]) => op === 'pending'),
    [['pending', ['a']]],
  )
  assert.deepEqual(
    result.entries.map((e) => e.title),
    ['讨论', '体育', '作业', '竞赛'],
  )
  assert.match(result.notes.join(), /雨课堂未完整加载/)
  assert.match(result.notes.join(), /部分作业/)
  assert.doesNotMatch(JSON.stringify(result), /private/)
})
test('agenda bounds the seven-day window and preserves valid rows alongside an invalid date', async () => {
  const rows = ['2026-12-13', date, '2026-12-20', '2026-12-21'].map((day) => ({ date: day, courseName: day }))
  const campus = new Campus(async (op) => (op === 'schedule' ? rows : { rows: [] }))
  const query = () => campus.query({ topic: 'agenda', date }, signal)
  const valid = await query()
  assert.deepEqual(
    valid.entries.map((e) => e.title),
    [date, '2026-12-20'],
  )
  assert.ok(!valid.scheduleIncomplete)
  rows.push({ date: '2026-02-30', courseName: '无效日期' })
  const incomplete = await query()
  assert.deepEqual(incomplete.entries, valid.entries)
  assert.equal(incomplete.scheduleIncomplete, true)
  assert.deepEqual(incomplete.incompleteSources, ['课程'])
  assert.match(incomplete.notes.join(), /日期缺失或无效/)
})
test('card balance recovery, classroom day index, explicit query allowlist and field projection', async () => {
  let balance = 9
  const status = new Array(42).fill(0)
  status[7] = 5
  const c = new Campus(
    async (op) =>
      ({
        card: { balance, cardId: 'private', departmentName: 'private' },
        classrooms: {
          currentWeekNumber: 2,
          datesOfCurrentWeek: Array(7).fill(date),
          classroomStates: [{ name: 'A', status }],
        },
        network: { accountBalance: '30 元', username: 'private' },
        electricity: { remainder: 0 },
        files: { rows: [{ title: '讲义', resource: 'private' }] },
        notices: { rows: [{ title: '通知', content: 'private' }] },
        news: [{ name: '新闻', url: 'private' }],
      })[op],
  )
  const ask = (topic, params = {}) => c.query({ topic, ...params }, signal)
  assert.equal((await ask('card')).low, true)
  balance = 20
  assert.equal((await ask('card')).low, false)
  assert.equal((await ask('card', { threshold: 30 })).low, true)
  const find = (weekday) => ask('classrooms', { building: '六教', week: 2, weekday, period: 2 })
  assert.equal((await find(1)).entries.length, 0)
  assert.equal((await find(2)).entries.length, 1)
  for (const topic of ['card', 'network', 'electricity', 'files', 'notices', 'news']) {
    const result = await ask(topic, { courseId: 'A' })
    assert.equal(result.entries.length, 1)
    assert.doesNotMatch(JSON.stringify(result), /private/)
  }
  for (const arg of [
    { topic: 'venue.cancel' },
    { topic: 'courses', confirm: true },
    { topic: 'homework' },
    { topic: 'files', courseId: '--yes' },
  ])
    await assert.rejects(c.query(arg, signal))
})
test('agenda limits concurrency to two, preserves source order on ties and reports a failed course', async () => {
  let active = 0,
    peak = 0
  const courses = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: '课' + id }))
  const campus = new Campus(async (op, [id]) => {
    if (op === 'courses') return { rows: courses }
    if (op === 'schedule') return []
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, id === 'a' ? 25 : 1))
    active--
    if (id === 'c') throw new Notice('作业服务不可用')
    return { rows: [{ title: id, deadline: date }] }
  })
  const result = await campus.query({ topic: 'agenda', date }, signal)
  assert.equal(active, 0)
  assert.equal(peak, 2)
  assert.deepEqual(
    result.entries.map((x) => x.title),
    ['a', 'b', 'd', 'e'],
  )
  assert.match(result.notes.join(), /课c.*作业服务不可用/)
})
test('cancelled agenda drains active reads before the next query and starts no further courses', async () => {
  const stop = new AbortController()
  const calls = []
  const campus = new Campus(async (op, [id]) => {
    if (op === 'courses') return { rows: ['a', 'b', 'c'].map((id) => ({ id, name: id })) }
    if (op === 'schedule') return []
    calls.push(id)
    if (id === 'b') stop.abort()
    await new Promise((resolve) => setTimeout(resolve, 10))
    calls.push('done-' + id)
    return { rows: [] }
  })
  await assert.rejects(campus.query({ topic: 'agenda', date }, stop.signal), { name: 'AbortError' })
  assert.deepEqual(calls.sort(), ['a', 'b', 'done-a', 'done-b'])
})
