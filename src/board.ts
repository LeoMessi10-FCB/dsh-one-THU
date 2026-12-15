import { randomUUID } from 'node:crypto'
import { type Courses } from './courses.ts'
import { type Reservations, type Option } from './reservations.ts'
import {
  flags,
  operations,
  overlaps,
  rankName,
  titles,
  type Area,
  type Row,
  type Result,
  type SportGrid,
} from './shared.ts'
import { check, mutation, query, message, type Change, type Query } from './input.ts'

import { RatingsReader } from './ratings.ts'
import { week, clashes, type Schedule } from './week.ts'

type Owner = object
type Target = { owner: Owner; q: Query; option: Option; expires: number }
type Plan = { targets: Target[]; change: Change; expires: number; warnings: string[] }
const match = (a: Row, b: Row) =>
  a.course!.code === b.course!.code && Number(a.course!.seq) === Number(b.course!.seq)
const clean = (s: string) => s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 260)

// Only mint capabilities for rows actually delivered to the caller. The chat
// summary still covers all courts, without keeping the other targets alive.
function chatPage(options: Option[], { grids, ...rest }: Result, q: Query, schedule?: Schedule) {
  const page = q.page ?? 1
  const summary = grids?.map((g) => courtSummary(g, options, q.date, schedule))
  const date = q.date
  if (q.summaryOnly) {
    // Keep draws / timed entry alongside the courts, without creating action targets.
    const others = options.filter((o) => !o.row.court)
    const additional = others.slice(0, 25).map(({ row }) => ({
      title: row.title,
      detail: row.detail,
      info: row.info,
      started: row.started || undefined,
      warning: clashes(schedule, date, row.start, row.end) || undefined,
    }))
    return {
      result: {
        ...rest,
        date,
        total: options.length,
        summary,
        additional: additional.length ? additional : undefined,
        hint: others.length > additional.length ? '其他项目仅列前25条，请缩小范围。' : undefined,
      },
      visible: [],
    }
  }
  const total = options.length
  const offset = grids ? (page - 1) * 25 : 0
  const result = {
    ...rest,
    total,
    ...(grids ? { date, page, pages: Math.ceil(total / 25), summary } : {}),
    hint:
      total <= 25
        ? undefined
        : grids
          ? '每页 25 条，按 page 翻页或用 court 和 start 查询具体场次。'
          : '只显示前 25 条，请缩小关键词或在面板查看完整结果。',
  }
  return { result, visible: options.slice(offset, offset + 25) }
}

function courtSummary(grid: SportGrid, options: Option[], date?: string, schedule?: Schedule) {
  const periods = new Map<string, { period: string; started?: boolean; warning?: string; courts: string[] }>()
  for (const { row } of options) {
    if (!row.court || row.title !== grid.title || row.mode !== grid.mode) continue
    const period = row.start + '–' + row.end
    const time = periods.get(period) ?? {
      period,
      started: row.started || undefined,
      warning: clashes(schedule, date, row.start, row.end) || undefined,
      courts: [],
    }
    time.courts.push(row.court)
    periods.set(period, time)
  }
  return {
    venue: grid.title,
    mode: grid.mode || undefined,
    courtCount: grid.courts.length,
    times: [...periods.values()].sort((a, b) => a.period.localeCompare(b.period)),
  }
}

export class Board {
  private ratings = new RatingsReader()
  private readonly refs = new Map<string, Target>()
  private readonly waiting = new Map<string, Plan>()
  private readonly busy = new Set<Area>()
  private schedules = new WeakMap<Owner, Schedule>()
  private readonly abort = new AbortController()
  constructor(
    readonly courses: Courses,
    private venues: Reservations,
  ) {}
  private session = new AbortController()
  invalidate() {
    this.ratings = new RatingsReader()
    this.session.abort()
    this.session = new AbortController()
    this.refs.clear()
    this.waiting.clear()
    this.schedules = new WeakMap()
  }
  async close() {
    this.abort.abort()
    this.refs.clear()
    this.waiting.clear()
    await this.courses.close()
  }
  private purge(area?: Area) {
    if (area === 'course') this.schedules = new WeakMap()
    for (const [key, t] of this.refs) if (t.expires <= Date.now() || t.q.area === area) this.refs.delete(key)
    for (const [key, p] of this.waiting)
      if (p.expires <= Date.now() || p.targets[0].q.area === area) this.waiting.delete(key)
  }
  private async locked<T>(area: Area, signal: AbortSignal, fn: (s: AbortSignal) => Promise<T>) {
    this.purge()
    const s = AbortSignal.any([signal, this.abort.signal, this.session.signal])
    s.throwIfAborted()
    check(!this.busy.has(area), '该系统有操作进行中，请等待完成。')
    const release = this.courses.portal?.hold?.()
    this.busy.add(area)
    try {
      return await fn(s)
    } finally {
      release?.()
      this.busy.delete(area)
    }
  }
  async read(
    owner: Owner,
    input: unknown,
    signal: AbortSignal,
    view: 'panel' | 'chat' = 'panel',
  ): Promise<Result> {
    const q = query.parse(input)
    check((!q.courseCode && !q.section) || q.action === 'ratings', 'courseCode 与 section 仅适用于课程评分。')
    check(q.action !== 'ratings' || q.area === 'course', '仅课程支持评分查询。')
    check(q.action !== 'catalog' || q.area === 'sport', '仅体育场馆支持场馆目录。')
    check(
      (!q.court && !q.start) || (q.area === 'sport' && q.action === 'search'),
      '球台和开始时间仅适用于体育场馆查询。',
    )
    check(q.action !== 'timetable' || q.area === 'course', '仅课程支持周课表。')
    check(q.action !== 'lotteries' || q.area === 'sport', '仅体育场馆支持抽签。')
    check(q.action !== 'drafts' || q.area === 'room', '仅活动室支持草稿。')
    if (q.summaryOnly) {
      check(
        q.area === 'sport' && q.action === 'search' && (q.page ?? 1) === 1,
        'summaryOnly仅用于体育空闲汇总，请省略page。',
      )
    }
    if (q.action === 'login') {
      const s = AbortSignal.any([signal, this.abort.signal])
      s.throwIfAborted()
      return this.courses.portal.login(s)
    }
    // Status only inspects the portal. It does not operate a course or venue tab.
    if (q.action === 'status') {
      this.purge()
      const s = AbortSignal.any([signal, this.abort.signal, this.session.signal])
      s.throwIfAborted()
      const status = await this.courses.portal.status(s)
      s.throwIfAborted()
      return status
    }
    return this.locked(q.area, signal, async (s) => {
      if (q.action === 'ratings') return this.ratings.query(this.courses, q, s, owner)
      let options: Option[] | undefined, rest: Result
      if (q.area === 'course') {
        const { rows, ...result } = await this.courses.query(
          q.action === 'timetable' ? { ...q, action: 'mine' } : q,
          s,
        )
        if (rows && (q.action === 'timetable' || q.action === 'mine')) {
          s.throwIfAborted()
          this.schedules.set(owner, {
            semester: q.semester!,
            courses: rows.map((r) => r.course!),
            expires: Date.now() + 1800000,
          })
          if (q.action === 'timetable')
            return {
              ...result,
              schedule: week(rows),
              message:
                rows.length +
                ' 门已选课 · ' +
                rows.reduce((n, r) => n + r.course!.credits, 0) +
                ' 学分。按常规周排列，仅供核对，未扣除单双周、假期和调课。',
            }
        }
        if (rows && q.semester) this.ratings.remember(owner, q.semester, rows)
        options = rows?.map((row) => ({ row, id: row.course!.code + '-' + row.course!.seq }))
        rest = result
      } else {
        const { options: found, ...result } = await this.venues.query(q, s)
        options = found
        rest = result
      }
      s.throwIfAborted()
      if (!options) return rest
      const { result, visible } =
        view === 'chat'
          ? chatPage(options, rest, q, this.schedules.get(owner))
          : { result: rest, visible: options }
      if (view === 'chat' && q.summaryOnly) return result
      const expires = Date.now() + 30 * 60000
      const rows = visible.map((o) => {
        const ref = randomUUID(),
          row = { ...o.row, ref }
        if (row.actions.length) this.refs.set(ref, { owner, q, option: { ...o, row: { ...row } }, expires })
        if (q.area !== 'course' && q.action === 'search' && !(view === 'chat' && row.court)) {
          const warning = clashes(this.schedules.get(owner), q.date, row.start, row.end)
          if (warning) row.info += ' · ' + warning
        }
        return row
      })
      while (this.refs.size > 5000) this.refs.delete(this.refs.keys().next().value!)
      return { ...result, rows }
    })
  }

  private async verifyCourses(targets: Target[], c: Change, s: AbortSignal) {
    const semester = targets[0].q.semester!
    const { rows: mine } = await this.courses.query({ area: 'course', action: 'mine', semester }, s)
    check(mine, '无法读取已选课程。')
    const seen = new Set<string>(),
      conflicts: string[] = []
    const present = [...mine]
    for (const [
      i,
      {
        option: { row },
        q,
      },
    ] of targets.entries()) {
      const course = row.course!,
        item = c.items[i]
      check(q.semester === semester && course, '不可混合学期。')
      if (c.operation === 'enroll') {
        check(item.flag && item.rank, '请逐门指定课程类别和志愿。')
        check(
          !seen.has(course.code) && !mine.some((y) => y.course!.code === course.code),
          '同一课号重复或已有选课，请核对 ' + course.code,
        )
        const rankCount =
          c.items.slice(0, i + 1).filter((x) => x.flag === item.flag && x.rank === item.rank).length +
          mine.filter((y) => y.course!.flag === item.flag && y.course!.zy === item.rank).length
        if (item.rank < 3 && rankCount > (item.rank === 1 || item.flag === 'ty' ? 1 : 2))
          conflicts.push(flags[item.flag] + rankName(item.rank) + ' 数量可能超限，请核对。')
        seen.add(course.code)
        for (const y of present)
          if (overlaps(course, y.course!))
            conflicts.push(clean(row.title) + ' 与 ' + clean(y.title) + ' 可能冲突')
        if (!course.spans.length) conflicts.push(clean(row.title) + ' 的上课时间需手动核对')
        present.push(row)
      } else {
        const live = mine.find((y) => match(row, y))
        check(
          live?.actions.includes(c.operation) &&
            live.title === row.title &&
            live.info === row.info &&
            live.detail === row.detail,
          '已选状态已变化，请重新查询。',
        )
        if (c.operation === 'rank') check(item.rank && item.rank !== course.zy, '请选择不同的普通志愿。')
      }
    }
    return conflicts
  }

  async prepare(owner: Owner, input: unknown, signal: AbortSignal) {
    this.purge()
    const change = mutation.parse(input)
    const { operation: op, items } = change
    check(items.length === 1 || op === 'enroll', '除选课外每次只能处理一条记录。')
    const targets = items.map(({ ref, flag, rank }) => {
      const t = this.refs.get(ref)
      check(t && t.owner === owner, '目标不存在或已过期，请在当前会话重新查询。')
      check(t.option.row.actions.includes(op), '此记录不支持该操作。')
      check(
        (!flag || op === 'enroll') && (!rank || op === 'rank' || op === 'enroll'),
        '类别或志愿与操作不匹配。',
      )
      return t
    })
    const { q, option } = targets[0]
    const allowed = [
      'operation',
      'items',
      ...(op === 'enroll'
        ? ['waitlist']
        : op === 'reserve'
          ? [
              'start',
              'end',
              ...(q.area === 'space'
                ? ['members']
                : ['subject', 'usage', 'organizer', 'type', 'participants']),
            ]
          : []),
    ]
    check(
      Object.keys(change).every((k) => allowed.includes(k)),
      '操作包含不适用的参数。',
    )
    return this.locked(q.area, signal, async (s) => {
      const preview = [operations[op], titles[q.area], q.semester].filter(Boolean).join(' · ')
      const lines = targets.map(({ option: o }, i) => {
        const { flag, rank } = items[i]
        return [
          clean(o.row.title),
          clean(o.row.detail),
          clean(o.row.info),
          o.row.course || op === 'sport' || op === 'guide' ? '' : '编号 ' + clean(o.id),
          flag ? flags[flag] : '',
          rank ? '目标 ' + rankName(rank) : '',
        ]
          .filter(Boolean)
          .join(' / ')
      })
      const warnings = q.area === 'course' ? await this.verifyCourses(targets, change, s) : []
      if (q.area === 'course') {
        lines.push(...warnings)
        if (op === 'enroll')
          lines.push(
            change.waitlist ? '满员时允许自动候补。' : '不自动加入候补。',
            '按清单顺序提交，遇到异常即停止，已成功的课程保留。',
          )
        if (op === 'drop') lines.push('退选后可能无法恢复名额。')
      } else {
        if (op === 'sport' || op === 'reserve') {
          const warning = clashes(
            this.schedules.get(owner),
            q.date,
            change.start ?? option.row.start,
            change.end ?? option.row.end,
          )
          if (warning) lines.push('所选时段 · ' + warning)
        }
        if (op === 'reserve') {
          lines.push('预约 ' + q.date + ' ' + change.start + ' – ' + change.end)
          lines.push(
            q.area === 'space'
              ? '本人及其他成员 ' + (change.members?.join('、') || '无')
              : [
                  change.subject,
                  change.type,
                  change.organizer,
                  change.participants + ' 人',
                  change.usage,
                ].join(' / '),
          )
        }
        if (op === 'cancel') lines.push('取消可能无法撤销，并可能影响预约额度。')
        if (op === 'remove' || op === 'revoke') lines.push('删除草稿后将无法恢复。')
        const note = await this.venues.change(q, option, change, false, s)
        if (note) lines.push(note)
      }
      s.throwIfAborted()
      check(this.waiting.size < 50, '待确认操作过多，请稍后再试。')
      const ticket = randomUUID()
      this.assertCurrent(targets)
      this.waiting.set(ticket, {
        targets,
        change,
        expires: Math.min(Date.now() + 120000, ...targets.map((t) => t.expires)),
        warnings,
      })
      return { ticket, preview, lines }
    })
  }
  discard(owner: Owner, ticket: string) {
    if (this.waiting.get(ticket)?.targets[0].owner === owner) this.waiting.delete(ticket)
  }
  private assertCurrent(targets: Target[]) {
    const now = Date.now()
    check(
      targets.every((t) => t.expires > now && this.refs.get(t.option.row.ref) === t),
      '查询结果已过期，请重新查询。',
    )
  }
  async confirm(owner: Owner, ticket: string, signal: AbortSignal): Promise<Result> {
    this.purge()
    const plan = this.waiting.get(ticket)
    check(plan && plan.targets[0].owner === owner, '确认单已使用或过期，请重新预览。')
    this.waiting.delete(ticket)
    const { targets, change: c } = plan,
      { q, option } = targets[0]
    this.assertCurrent(targets)
    return this.locked(q.area, signal, async (s) => {
      if (q.area === 'course') {
        const warnings = await this.verifyCourses(targets, c, s)
        check(
          warnings.every((w) => plan.warnings.includes(w)),
          '新增选课冲突或志愿限制，请重新预览。',
        )
      }
      if (['cancel', 'remove', 'revoke'].includes(c.operation)) {
        const current = await this.venues.query(q, s)
        check(
          current.options?.some(
            (o) =>
              o.id === option.id &&
              o.row.title === option.row.title &&
              o.row.detail === option.row.detail &&
              o.row.info === option.row.info &&
              o.row.actions.includes(c.operation),
          ),
          '找不到相同记录，请重新查询。',
        )
      }
      this.assertCurrent(targets)
      check(plan.expires > Date.now(), '确认超时，请重新预览。')
      s.throwIfAborted()
      this.purge(q.area)
      const completed: string[] = [],
        lines: string[] = []
      for (const [i, t] of targets.entries()) {
        const { row } = t.option
        if (plan.expires <= Date.now())
          return {
            completed,
            lines: [...lines, '确认单已过期，剩余操作未执行。'],
            message: '确认超时，请重新核对。',
          }
        try {
          s.throwIfAborted()
          const note =
            q.area === 'course'
              ? await this.courses.change(q.semester!, row.course!, c.operation, c.items[i], !!c.waitlist, s)
              : await this.venues.change(q, option, c, true, s)
          lines.push(row.title + ' · ' + note)
          completed.push(row.ref)
        } catch (e) {
          lines.push(row.title + ' · ' + message(e))
          if (c.operation === 'sport' || c.operation === 'open' || c.operation === 'guide') {
            return { completed, lines, message: '未能核对学校页面，未提交预约。请重新查询。' }
          }
          if (i + 1 < targets.length) lines.push('其余 ' + (targets.length - i - 1) + ' 项未执行。')
          return { completed, lines, uncertain: true, message: '操作已停止，请先核对学校记录，未自动重试。' }
        }
      }
      return { completed, lines, message: lines.join('；') }
    })
  }
}
