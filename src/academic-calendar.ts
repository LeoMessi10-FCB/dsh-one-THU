// Civil dates in Beijing. A teaching week always begins on Monday.
// Manually verified against the university's published week grids on 2026-12-15.
// https://www.tsinghua.edu.cn/xl/2025qiuji.jpg
// https://www.tsinghua.edu.cn/xl/2026chunji.jpg
// https://www.tsinghua.edu.cn/xl/2026qiuji.jpg
// https://www.tsinghua.edu.cn/xl/2027chunji.jpg
export const officialCalendar = 'https://www.tsinghua.edu.cn/zjqh/syxx/qhxl.htm'
export type Term = { semester: string; first: string; last: string; source: '清华校历' | '网络学堂' }
export type Milestone = { title: string; start: string; end: string }
export type SchoolWeek = {
  date: string
  monday: string
  sunday: string
  term?: Term
  week?: number
  weeks?: number
  parity?: '单周' | '双周'
  breakName?: string
}
const dayMs = 86400000
export const shiftDate = (date: string, days: number) =>
  new Date(Date.parse(date) + days * dayMs).toISOString().slice(0, 10)
export function mondayOf(date: string) {
  return shiftDate(date, -((new Date(date).getUTCDay() + 6) % 7))
}
export function termName(term: Term) {
  return term.semester.slice(0, 9) + ' ' + ['秋', '春', '夏'][Number(term.semester.at(-1)) - 1] + '季学期'
}
export const weekCount = (term: Term) =>
  Math.floor((Date.parse(term.last) - Date.parse(term.first)) / (7 * dayMs)) + 1
export const publishedTerms: Term[] = [
  { semester: '2025-2026-1', first: '2025-09-15', last: '2026-01-18', source: '清华校历' },
  { semester: '2025-2026-2', first: '2026-02-23', last: '2026-06-28', source: '清华校历' },
  { semester: '2025-2026-3', first: '2026-06-29', last: '2026-09-13', source: '清华校历' },
  { semester: '2026-2027-1', first: '2026-09-14', last: '2027-01-17', source: '清华校历' },
  { semester: '2026-2027-2', first: '2027-02-22', last: '2027-06-27', source: '清华校历' },
  { semester: '2026-2027-3', first: '2027-06-28', last: '2027-09-12', source: '清华校历' },
]
const event = (title: string, start: string, end = start): Milestone => ({ title, start, end })
// School-wide dates, not individual course cancellations. A student's
// holiday may overlap week one, so only the grid determines week numbers.
export const milestones: Milestone[] = [
  event('本科新生报到', '2025-08-20'),
  event('研究生新生报到', '2025-08-28'),
  event('秋季学期开始上课', '2025-09-15'),
  event('国庆节、中秋节放假', '2025-10-01', '2025-10-08'),
  event('元旦放假调休', '2026-01-01', '2026-01-03'),
  event('本科生寒假', '2026-01-19', '2026-02-23'),
  event('研究生寒假', '2026-01-22', '2026-02-23'),
  event('春季学期开始上课', '2026-02-25'),
  event('春季注册期限（此前完成）', '2026-03-01'),
  event('清明节放假调休', '2026-04-04', '2026-04-06'),
  event('校庆日', '2026-04-26'),
  event('校庆及劳动节放假调休', '2026-04-30', '2026-05-06'),
  event('端午节放假', '2026-06-19'),
  event('本科生毕业典礼', '2026-06-27'),
  event('研究生毕业典礼', '2026-06-28'),
  event('本科生夏季学期及暑假', '2026-06-29', '2026-09-13'),
  event('研究生社会实践', '2026-06-29', '2026-08-09'),
  event('未参加社会实践的研究生暑假', '2026-07-13', '2026-08-09'),
  event('参加社会实践的研究生暑假', '2026-08-10', '2026-09-06'),
  event('本科新生报到', '2026-08-19'),
  event('本科新生开学典礼', '2026-08-20'),
  event('未参加社会实践的研究生注册期限（此前完成）', '2026-08-21'),
  event('本科新生军训及入学教育', '2026-08-21', '2026-09-13'),
  event('研究生新生报到', '2026-08-26'),
  event('研究生新生开学典礼', '2026-08-27'),
  event('研究生新生入学教育', '2026-08-31', '2026-09-13'),
  event('本科生及参加社会实践的研究生注册期限（此前完成）', '2026-09-13'),
  event('秋季学期开始上课', '2026-09-14'),
  event('中秋节放假', '2026-09-25'),
  event('国庆节放假', '2026-10-01', '2026-10-07'),
  event('元旦放假', '2027-01-01'),
  event('本科生寒假', '2027-01-18', '2027-02-21'),
  event('研究生寒假', '2027-01-21', '2027-02-17'),
  event('春季注册期限（此前完成）', '2027-02-21'),
  event('春季学期开始上课', '2027-02-22'),
  event('清明节放假', '2027-04-05'),
  event('校庆日', '2027-04-25'),
  event('校庆及劳动节放假调休', '2027-04-30', '2027-05-05'),
  event('端午节放假', '2027-06-09'),
  event('本科生毕业典礼', '2027-06-26'),
  event('研究生毕业典礼', '2027-06-27'),
  event('本科生夏季学期及暑假', '2027-06-28', '2027-09-12'),
  event('研究生社会实践', '2027-06-28', '2027-08-08'),
  event('未参加社会实践的研究生暑假', '2027-07-05', '2027-08-10'),
  event('参加社会实践的研究生暑假', '2027-08-09', '2027-09-05'),
]
export const eventsBetween = (from: string, to: string) =>
  milestones.filter((item) => item.start <= to && item.end >= from)
// The winter break follows the numbered autumn weeks and ends when the spring grid begins.
export function termEvents(term: Term) {
  const spring =
    term.source === '清华校历' && term.semester.endsWith('-1')
      ? publishedTerms.find((next) => next.first > term.last)
      : undefined
  return eventsBetween(term.first, spring ? shiftDate(spring.first, -1) : term.last)
}
export function schoolWeek(date: string, terms = publishedTerms): SchoolWeek {
  const monday = mondayOf(date)
  const range = { date, monday, sunday: shiftDate(monday, 6) }
  const term = terms.find((term) => date >= term.first && date <= term.last)
  if (!term) {
    const winter = eventsBetween(date, date).some((event) => event.title.endsWith('寒假'))
    return { ...range, breakName: winter ? '寒假' : undefined }
  }
  const week = Math.floor((Date.parse(monday) - Date.parse(term.first)) / (7 * dayMs)) + 1
  return { ...range, term, week, weeks: weekCount(term), parity: week % 2 ? '单周' : '双周' }
}
export function weekLabel(week: SchoolWeek) {
  return week.term ? '第 ' + week.week + ' 周 · ' + week.parity : (week.breakName ?? '暂无周次')
}
export function milestoneDate(item: Milestone) {
  return item.start === item.end ? item.start : item.start + ' 至 ' + item.end
}
// The grid has explicit Monday anchors. Learn can extend its coverage, but
// a registration or last-class date must not shift an existing official grid.
export function combineTerms(additions: Term[] = []) {
  const terms = [...publishedTerms]
  for (const next of additions) {
    if (
      !terms.some(
        (term) => term.semester === next.semester || (term.first <= next.last && next.first <= term.last),
      )
    )
      terms.push(next)
  }
  return terms.sort((a, b) => a.first.localeCompare(b.first))
}
