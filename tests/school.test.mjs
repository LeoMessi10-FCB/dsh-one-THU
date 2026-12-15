import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const { Campus, schoolReader, schoolSchedule, buildings, roomTable, cardSummary } = lib
const signal = new AbortController().signal
const campusWith = (portal) => new Campus(schoolReader(portal))

test('the school timetable reads only JSON and the expected callback, preserving personal events', () => {
  const [event] = schoolSchedule(
    'm([{"FL":"个人日程","NR":"<b>小组讨论</b>","NQ":"20261216","KSSJ":"10：20：00","JSSJ":"11:00"}]);',
  )
  assert.equal(event.courseName, '小组讨论')
  assert.equal(event.category, '个人日程')
  assert.equal(event.date, '2026-12-16')
  assert.equal(event.startTime, '10:20')
  assert.throws(() => schoolSchedule('m([]);window.bad()'))
  assert.throws(() => schoolSchedule('<form>重新登录</form>'))
})
test('the classroom grid requires a known week and a full set of periods', async () => {
  const data = buildings('<a href="?classroom=%C1%F9%BD%CC&amp;weeknumber=3">六教</a>')
  assert.equal(data[0].searchName, '六教')
  const html =
    '<select id=weeknumber><option selected value=3>3</option></select><table id=scrollContent><tr><td>6A101</td><td class="occupied"></td><td>排课</td>' +
    '<td> </td>'.repeat(40) +
    '</tr></table>'
  assert.throws(() => roomTable(html.replace('<td>排课</td>', '')))
  const campus = campusWith({
    async text(site, path) {
      assert.equal(site, 'academic')
      assert.match(path, /classroom=%C1%F9%BD%CC/)
      return html
    },
  })
  const q = { topic: 'classrooms', building: '六教', week: 3, weekday: 1 }
  const result = await campus.query(q, signal)
  assert.equal(result.entries[0].detail, '第 3、4、5、6 大节空闲')
  await assert.rejects(campus.query({ ...q, week: 4 }, signal), /教学周/)
})
test('school timetable honors the assigned week and the last period separator', () => {
  const page =
    '<select id="weeknumber"><option value="13">第13周</option><option value="14">第14周</option></select>' +
    '<script>weeknumber.value = "14";</script><table id="scrollContent"><tr><td>六教6A001 : </td>' +
    '<td></td>'.repeat(5) +
    '<td class="colBound"></td>' +
    '<td></td>'.repeat(5) +
    '<td class="onteaching colBound"></td>' +
    '<td></td>'.repeat(30) +
    '</tr></table>'
  const r = roomTable(page)
  assert.equal(r.currentWeekNumber, 14)
  assert.equal(r.classroomStates[0].name, '六教6A001')
  assert.equal(r.classroomStates[0].status[5], 5)
  assert.equal(r.classroomStates[0].status[11], 0)
  assert.throws(() => roomTable(page.replace('= "14"', '= "19"')), /教学周/)
})
test('course files, announcements and homework are read from the same course with a bounded projection', async () => {
  const campus = campusWith({
    async json(site, path, s, options) {
      assert.equal(site, 'learn')
      assert.equal(options.csrf, true)
      if (path.includes('kjxxbByWlkcid'))
        return { resultList: [{ bt: '<b>讲义</b>', scsj: '2026-12-15T12:30:00Z', url: 'private' }] }
      const form = JSON.parse(options.form.aoData)
      assert.deepEqual(form[0], { name: 'wlkcid', value: 'class1' })
      return {
        object: {
          aaData: path.endsWith('Wgq')
            ? [{ bt: '调课', sfqd: 1, text: 'private' }]
            : path.endsWith('Wj')
              ? [{ bt: '练习', xszyid: 'abc', jzsjStr: '2026/12/16 16:00' }]
              : [],
        },
      }
    },
  })
  const ask = async (topic) => (await campus.query({ topic, courseId: 'class1' }, signal)).entries[0]
  const file = await ask('files')
  assert.equal(file.time, '2026-12-15 20:30')
  assert.equal(file.title, '讲义')
  assert.doesNotMatch(JSON.stringify(file), /private/)
  assert.match((await ask('notices')).detail, /重要/)
  const work = await ask('homework')
  assert.equal(work.pending, true)
  assert.equal(work.time, '2026-12-16 16:00')
})
test('optional course systems are queried only when selected and explicit submitted status is respected', async () => {
  const seen = []
  const campus = campusWith({
    async text() {
      return '[]'
    },
    async json(site, path) {
      if (site === 'learn') return path.endsWith('Semester') ? { result: '2026-2027-1' } : { resultList: [] }
      seen.push(site)
      if (site === 'rain')
        return path.includes('/courses/')
          ? { data: { list: [{ classroom_id: 1, name: '代数' }] } }
          : {
              data: {
                activities: [
                  { type: 19, title: '单元测试', content: { score_d: '2026-12-16 20:00', submitted: true } },
                ],
              },
            }
      if (path.endsWith('/list')) return { courses: [{ _id: 'cs', title: '编程' }] }
      if (path.endsWith('/rank')) return { courseRank: { contests: [{ _id: 'a', title: '二分' }] } }
      return { context: { schedule: { endAt: '2026-12-16T08:00:00Z' } } }
    },
  })
  const q = { topic: 'agenda', date: '2026-12-15' }
  await campus.query(q, signal)
  assert.deepEqual(seen, [])
  const result = await campus.query({ ...q, rain: true, oj: true }, signal)
  assert.deepEqual(seen, ['rain', 'rain', 'oj', 'oj', 'oj'])
  assert.equal(result.entries.length, 1)
  assert.equal(result.entries[0].title, '二分')
  assert.equal(result.entries[0].time, '2026-12-16 16:00')
})
test('card reader does not turn missing, non-numeric or malformed balances into zero', () => {
  assert.equal(cardSummary('校园卡余额：¥12.35 元').balance, 12.35)
  assert.equal(cardSummary('余额 0元').balance, 0)
  for (const txt of ['卡号 12345 金额 30', '余额 暂不可用', '校园卡余额：1.234元', '余额提醒 20元'])
    assert.throws(() => cardSummary(txt))
})
test('sign-out interrupts a pending result and fresh queries can run in the next session', async () => {
  const c = new Campus(async () => ({ balance: 5 }))
  const pending = c.query({ topic: 'card' }, signal)
  c.invalidate()
  await assert.rejects(pending)
  assert.equal((await c.query({ topic: 'card' }, signal)).balance, 5)
})
