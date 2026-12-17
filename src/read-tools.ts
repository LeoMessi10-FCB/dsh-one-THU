import { z } from 'zod'
import type { Board } from './board.ts'
import { campusQuery } from './campus.ts'
import { beijing, libraries, semester, type CampusResult } from './shared.ts'
import {
  checkInput,
  day,
  clockSchema,
  libraryId,
  message,
  InputError,
  query,
  LoginRequired,
} from './input.ts'

// Keep the public tools small. The combined request is read-only and never issues refs.
export const campusTool = campusQuery.extend({
  topic: z.enum([...campusQuery.shape.topic.options, 'plan', 'services', 'records']),
  filter: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{C}<>]+$/u)
    .optional()
    .describe('records筛选词，馆藏检索必填，餐饮服务可填12:15'),
  keyword: z.string().trim().min(1).max(64).optional(),
  refresh: z.boolean().optional().describe('records公开资料强制刷新，默认缓存60秒'),
  sync: z
    .boolean()
    .optional()
    .describe('services读本人门户目录，calendar补查学期，records从公开查询切到校内列表'),
  page: campusQuery.shape.page.describe('news/services/records从1起'),
  libraries: z.array(libraryId).min(1).max(6).optional().describe('plan分馆，如["北馆","西馆"]'),
  sport: query.shape.keyword.describe('plan运动或场馆，如北体乒乓球'),
})
const recordInput = campusTool
  .pick({
    keyword: true,
    filter: true,
    page: true,
    semester: true,
    date: true,
    courseId: true,
    sync: true,
    refresh: true,
  })
  .extend({ topic: z.literal('records') })
const directoryInput = z.strictObject({
  topic: z.literal('services'),
  keyword: campusTool.shape.keyword,
  sync: campusTool.shape.sync,
  page: campusTool.shape.page,
})
const planInput = z.strictObject({
  topic: z.literal('plan'),
  date: day,
  libraries: campusTool.shape.libraries.unwrap(),
  sport: query.shape.keyword.unwrap(),
  rain: campusQuery.shape.rain,
  oj: campusQuery.shape.oj,
})
const planExample = () =>
  '{"topic":"plan","date":"' + beijing(1) + '","libraries":["北馆","西馆"],"sport":"北体乒乓球"}'
export function readLabel(input: unknown, study: boolean) {
  const arg = input as Record<string, unknown> | null
  return study
    ? 'one_thu_campus ' + (campusTool.shape.topic.safeParse(arg?.topic).data ?? 'topic')
    : 'one_thu_search ' +
        (query.shape.area.safeParse(arg?.area).data ?? 'area') +
        '/' +
        (query.shape.action.safeParse(arg?.action).data ?? 'action')
}
function parse<S extends z.ZodRawShape>(schema: z.ZodObject<S>, value: unknown, example: string) {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  // Errors may include arbitrary keys or values. Only name fields published in this schema.
  const fields = result.error.issues
    .map((i) => i.path[0])
    .filter((k) => typeof k === 'string' && Object.hasOwn(schema.shape, k))
  throw new InputError(
    '请核对' +
      (fields.length ? '字段 ' + [...new Set(fields)].join('、') : '参数，删除不适用字段') +
      '。示例 ' +
      example,
  )
}
export function searchInput(input: unknown) {
  const area = query.shape.area.safeParse((input as { area?: unknown } | null)?.area).data
  const date = beijing(1)
  const action = query.shape.action.safeParse((input as { action?: unknown } | null)?.action).data
  const example =
    area === 'course'
      ? JSON.stringify({
          area: 'course',
          action: action ?? 'timetable',
          semester: semester(),
          ...(action === 'search' || action === 'ratings' ? { keyword: '微积分' } : {}),
        })
      : area === 'space'
        ? JSON.stringify({
            area,
            action: 'search',
            date,
            people: 2,
            start: '14:00',
            end: '17:00',
            durationMinutes: 60,
          })
        : area === 'sport'
          ? JSON.stringify({ area, action: 'search', date, keyword: '乒乓球' })
          : area === 'room'
            ? JSON.stringify({ area, action: 'search', date })
            : JSON.stringify({ area: 'seat', action: 'search', date, library: '北馆' })
  const q = parse(query, input, example)
  const missing: string[] = []
  if (q.area === 'course' && ['mine', 'timetable', 'search'].includes(q.action) && !q.semester)
    missing.push('semester')
  if (q.action === 'search') {
    if (q.area !== 'course' && !q.date) missing.push('date')
    if (q.area === 'seat' && !q.library) missing.push('library')
    if ((q.area === 'sport' || q.area === 'course') && !q.keyword) missing.push('keyword')
  }
  if (q.area === 'space' && q.action === 'search') {
    if (q.start && !q.end) missing.push('end')
    if (q.end && !q.start) missing.push('start')
  }
  checkInput(
    !missing.length,
    '缺少 ' +
      missing.join('、') +
      '。示例 ' +
      example +
      (q.area === 'course' ? '。按日期查课表用 one_thu_campus agenda。' : ''),
  )
  return q
}
export function studyInput(input: unknown) {
  const topic = (input as { topic?: unknown } | null)?.topic
  if (topic === 'plan') return parse(planInput, input, planExample())
  if (topic === 'records') {
    const data = parse(recordInput, input, '{"topic":"records","keyword":"未完成课组"}')
    checkInput(data.keyword || Object.keys(data).length === 1, '请用 keyword 选择一项查询，如学分进度。')
    return data
  }
  if (topic === 'services') return parse(directoryInput, input, '{"topic":"services","keyword":"考试安排"}')
  const detail = topic === 'homework' || topic === 'notices' || topic === 'files'
  const example = detail
    ? JSON.stringify({ topic, courseId: 'COURSE_ID' })
    : '{"topic":"agenda","date":"' + beijing() + '"}'
  const q = parse(campusQuery, input, example)
  checkInput(!detail || q.courseId, '缺少 courseId，请先查询 courses。示例 ' + example)
  return q
}

export function readMessage(e: unknown) {
  return e instanceof z.ZodError ? '学校返回结构异常，未能核对数据。' : message(e)
}
export async function dayPlan(
  q: z.infer<typeof planInput>,
  board: Board,
  owner: object,
  parent: AbortSignal,
  agenda: (input: unknown, signal: AbortSignal) => Promise<CampusResult>,
) {
  const signal = board.sessionSignal(parent)
  const { date, rain, oj } = q
  const failures: string[] = []
  const elapsedMs: Record<string, number> = {}
  async function part<T>(key: string, load: () => Promise<T>) {
    const start = performance.now()
    signal.throwIfAborted()
    try {
      const data = await load()
      signal.throwIfAborted()
      return data
    } catch (e) {
      signal.throwIfAborted()
      if (e instanceof LoginRequired) throw e
      failures.push(key + ' · ' + readMessage(e))
    } finally {
      elapsedMs[key] = Math.round(performance.now() - start)
    }
  }
  const data = await part('agenda', () => agenda({ topic: 'agenda', date, rain, oj }, signal))
  const incomplete = new Set(data?.incompleteSources)
  if (data?.scheduleIncomplete) failures.push('agenda · 教务日程未完整加载，详见 agenda.notes。')
  const agendaItems =
    data?.entries.filter(
      (e) => e.kind === '作业' || e.time.startsWith(date) || !day.safeParse(e.time.slice(0, 10)).success,
    ) ?? []
  const blocks = agendaItems
    .filter((e) => e.kind !== '作业')
    .map((e) => ({ start: e.time.slice(11, 16), end: e.endTime }))
  const verified =
    !!data &&
    !data.scheduleIncomplete &&
    blocks.every(
      (b) =>
        clockSchema.safeParse(b.start).success && clockSchema.safeParse(b.end).success && b.start < b.end!,
    )
  // The agenda establishes the session. Separate tabs may overlap, but seat
  // libraries renew a shared page. Drain both branches before releasing the plan.
  async function readSeats() {
    const seats = []
    for (const library of new Set(q.libraries)) {
      const name = libraries[Number(library) as keyof typeof libraries]
      const snapshot = await part('seat/' + library, () =>
        board.read(owner, { area: 'seat', action: 'search', date, library }, signal, 'snapshot'),
      )
      if (!snapshot) continue
      if (snapshot.incompleteSources?.length) incomplete.add(name)
      const rows = (snapshot.rows ?? [])
        .filter((r) => r.snapshot)
        .sort((a, b) => b.snapshot!.available - a.snapshot!.available)
      seats.push({
        library: name,
        observedAt: snapshot.observedAt,
        areas: rows.slice(0, 5).map((r) => ({
          floor: r.floor,
          name: r.title,
          ...r.snapshot,
        })),
        note:
          [
            snapshot.incompleteSources?.length ? snapshot.message : '',
            !rows.length ? '未查到可核对的统计。' : rows.length > 5 ? '仅列已核实余量最高的五个区域。' : '',
          ]
            .filter(Boolean)
            .join('') || undefined,
      })
    }
    return seats
  }
  const [seatResult, sportResult] = await Promise.allSettled([
    readSeats(),
    part('sport/search', () =>
      board.read(
        owner,
        { area: 'sport', action: 'search', date, keyword: q.sport, summaryOnly: true },
        signal,
        'snapshot',
      ),
    ),
  ])
  signal.throwIfAborted()
  if (seatResult.status === 'rejected') throw seatResult.reason
  if (sportResult.status === 'rejected') throw sportResult.reason
  const seats = seatResult.value
  const sport = sportResult.value
  for (const source of sport?.incompleteSources ?? []) incomplete.add(source)
  if (verified) {
    for (const group of sport?.summary ?? [])
      for (const slot of group.times) {
        const [start, end] = slot.period.split('–')
        slot.scheduleConflict = blocks.some((block) => block.start < end && start < block.end!)
      }
  }
  const occupied = verified ? blocks.map((b) => b.start + '–' + b.end) : undefined
  return {
    date,
    agenda: {
      entries: agendaItems.slice(0, 60),
      notes: data?.notes,
      occupied,
      warning: !verified
        ? '当日课表或时间不全，不可判定无冲突。'
        : agendaItems.length > 60
          ? '日程仅列前60条。'
          : undefined,
    },
    seats,
    seatRule: '正文和时间表均写查询时显示的快照，目标时刻实际余座待确认。不可断言全天有座。',
    sport,
    rule: '排除 scheduleConflict 或 started 为真的场次。保留整场，运动计划另列。仅查询，未预约。',
    failures,
    incompleteSources: incomplete.size ? [...incomplete] : undefined,
    elapsedMs,
  }
}
