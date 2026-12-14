import { type Course, type Lesson, type Row } from './shared.ts'

const clock = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
const day = (n: number) => '周' + '一二三四五六日'[n - 1]
export function week(rows: Row[]): Lesson[] {
  return rows
    .flatMap((row) => {
      const c = row.course!
      const spans = c.spans.length ? c.spans : [{ day: 8, begin: 0, end: 0 }]
      return spans.map((s) => ({
        order: s.day * 1440 + s.begin,
        day: s.day === 8 ? '待定' : day(s.day),
        hours: s.day === 8 ? '时间待核对' : clock(s.begin) + '–' + clock(s.end),
        title: row.title,
        detail: row.detail,
      }))
    })
    .sort((a, b) => a.order - b.order)
    .map(({ order, ...entry }) => entry)
}

export type Schedule = { semester: string; courses: Course[]; expires: number }
export function clashes(schedule?: Schedule, date?: string, start?: string, end?: string) {
  if (!schedule || schedule.expires <= Date.now() || !date || !start || !end) return ''
  const weekday = new Date(date).getUTCDay() || 7
  const names = schedule.courses
    .filter((c) => c.spans.some((s) => s.day === weekday && clock(s.begin) < end && start < clock(s.end)))
    .map((c) => c.name)
  return names.length
    ? '可能与 ' + schedule.semester + ' 的 ' + names.join('、') + ' 撞课，请核对教学周与调课。'
    : ''
}
