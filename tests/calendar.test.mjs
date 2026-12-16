import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const signal = new AbortController().signal
const offline = new lib.Campus(() => assert.fail('public calendar accessed a campus account'))
const calendar = (params = {}) => offline.query({ topic: 'calendar', ...params }, signal)
test('public calendar finds the official week across New Year, winter break and next semester', async () => {
  const { calendar: week, entries } = await calendar({ date: '2026-12-15' })
  assert.equal(week.term.semester, '2026-2027-1')
  assert.equal(week.week, 14)
  assert.equal(week.weeks, 18)
  assert.equal(week.parity, '双周')
  assert.equal(week.monday, '2026-12-14')
  assert.equal(week.sunday, '2026-12-20')
  assert.deepEqual(
    entries.map((item) => item.title),
    ['元旦放假', '本科生寒假', '研究生寒假'],
  )
  const cross = await calendar({ date: '2027-01-01' })
  assert.deepEqual(
    [cross.calendar.monday, cross.calendar.sunday, cross.calendar.week],
    ['2026-12-28', '2027-01-03', 16],
  )
  const end = await calendar({ date: '2027-01-17' })
  assert.equal(end.calendar.week, 18)
  const winter = await calendar({ date: '2027-01-22' })
  assert.equal(winter.calendar.week, undefined)
  assert.equal(winter.calendar.breakName, '寒假')
  assert.ok(winter.entries.some((e) => e.title === '研究生寒假' && e.time === '2027-01-21 至 2027-02-17'))
  const spring = await calendar({ date: '2027-02-22' })
  assert.equal(spring.calendar.week, 1)
  assert.equal(spring.calendar.term.semester, '2026-2027-2')
  const older = await calendar({ date: '2026-02-23' })
  assert.equal(older.calendar.week, 1)
  assert.ok(older.entries.some((item) => item.title.includes('开始上课') && item.time === '2026-02-25'))
})
test('semester overview, week selection and holiday spans preserve original dates and summer numbering', async () => {
  const semester = '2026-2027-2'
  const all = await calendar({ semester })
  assert.ok(all.entries.some((item) => item.title.includes('研究生毕业典礼')))
  const fall = await calendar({ semester: '2026-2027-1' })
  assert.ok(fall.entries.some((item) => item.title === '本科生寒假'))
  for (const week of [10, 11]) {
    const data = await calendar({ semester, week })
    assert.equal(data.calendar.week, week)
    assert.ok(data.entries.some((item) => item.time === '2027-04-30 至 2027-05-05'))
  }
  const summer = await calendar({ date: '2027-06-28' })
  assert.equal(summer.calendar.term.semester, '2026-2027-3')
  assert.equal(summer.calendar.week, 1)
  assert.equal(summer.calendar.weeks, 11)
  assert.equal((await calendar({ date: '2027-09-12' })).calendar.week, 11)
  const later = await calendar({ date: '2028-02-29' })
  assert.equal(later.calendar.term, undefined)
  assert.match(later.notes.join(''), /暂无该日期/)
  assert.deepEqual(later.entries, [])
  for (const invalid of [
    { week: 12, semester: '2026-2027-3' },
    { week: 19, semester },
    { semester: '2026-2032-2' },
    { semester: '2099-2100-1' },
    { date: '2026-02-29' },
    { date: '2026-12-15', week: 1 },
    { date: '2027-01-08', semester },
    { rain: true },
    { courseId: 'ABC' },
    { week: 0 },
  ])
    await assert.rejects(calendar(invalid))
  await assert.rejects(offline.query({ topic: 'card', sync: true }, signal))
})
test('calendar sync reads only Learn semester metadata, handles timestamps and never replaces the official week grid', async () => {
  const paths = []
  const read = lib.schoolReader({
    async json(site, path, signal, opts) {
      paths.push(path)
      assert.equal(site, 'learn')
      assert.equal(opts.csrf, true)
      return {
        result: { id: '2026-2027-1', kssj: '2026-08-19', jssj: '2027-01-20', raw: 'secret' },
        resultList: [
          { id: '2027-2028-1', kssj: '2027-09-18', jssj: '2028-01-23' },
          { id: '2027-2028-1', kssj: '2027-09-20', jssj: '2028-01-23' },
          { id: '2027-2028-2', kssj: Date.parse('2028-02-22T16:00:00Z'), jssj: '2028-06-25' },
          { id: '2026-2027-3', kssj: 'bad', jssj: 'bad' },
          { id: '2028-2029-1', kssj: '2028-09-14invalid', jssj: '2029-01-03' },
          { id: '2028-2029-1', kssj: '2028-09-14', jssj: '2028-01-03' },
        ],
      }
    },
  })
  const campus = new lib.Campus(read)
  const synced = await campus.query({ topic: 'calendar', date: '2027-09-20', sync: true }, signal)
  assert.deepEqual(paths, ['/b/kc/zhjw_v_code_xnxq/getCurrentAndNextSemester'])
  assert.equal(synced.calendar.term.source, '网络学堂')
  assert.equal(synced.calendar.week, 1)
  assert.equal(synced.terms.length, 3)
  assert.equal(synced.terms[2].first, '2028-02-21')
  assert.doesNotMatch(JSON.stringify(synced), /secret|kssj|csrf/)
  const known = await campus.query({ topic: 'calendar', date: '2026-12-15', sync: true }, signal)
  assert.equal(known.calendar.week, 14)
  assert.equal(known.calendar.term.source, '清华校历')
})
test('agenda annotates the exact seven days without extra requests or suppressing class on a holiday', async () => {
  const calls = []
  const campus = new lib.Campus(async (op) => {
    calls.push(op)
    if (op === 'schedule') return [{ category: '课程', date: '2027-01-01', courseName: '校方返回的课程' }]
    if (op === 'courses') return { rows: [] }
    assert.fail(op)
  })
  const result = await campus.query({ topic: 'agenda', date: '2026-12-31' }, signal)
  assert.deepEqual(calls, ['schedule', 'courses'])
  assert.equal(result.calendar.week, 16)
  assert.match(result.notes.join(''), /元旦放假/)
  assert.equal(result.entries[0].title, '校方返回的课程')
  assert.doesNotMatch(result.notes.join(''), /寒假/)
})
test('DSH calendar tool and panel return the same public week with no login or private schedule read', async () => {
  let tool, route
  lib.register(
    {
      effect() {},
      tools: {
        register(t) {
          if (t.name === 'one_thu_campus') tool = t
        },
      },
      connection: {
        fetch: {
          register(r) {
            route = r
          },
        },
      },
    },
    {},
    offline,
  )
  assert.ok(tool.parameters.properties.topic.enum.includes('calendar'))
  const params = { topic: 'calendar', date: '2026-12-15' }
  const result = JSON.parse(await tool.execute(params, { agent: {}, signal }))
  const panel = await route.fetch(
    new Request('http://localhost' + route.path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-one-thu': 'panel' },
      body: JSON.stringify({ method: 'campus', params }),
    }),
  )
  assert.equal(panel.status, 200)
  assert.deepEqual(result.calendar, (await panel.json()).calendar)
  assert.equal(result.calendar.week, 14)
  assert.equal(result.total, 3)
})
