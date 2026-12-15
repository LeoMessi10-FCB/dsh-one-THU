import { VenueAccess } from './venues.ts'
import type { Portal } from './portal.ts'
import { z } from 'zod'
import type { CourtTarget } from './sports-page.ts'
import {
  beijing,
  compareCourt,
  sportServices,
  type SportGrid,
  type SportService,
  type Op,
  type Row,
  type Result,
} from './shared.ts'
import { recordsSchema as list, check, day, hm, type Query, type Change } from './input.ts'

const compareVenue = new Intl.Collator('zh-CN').compare
const safeId = z
  .union([z.string(), z.number().int()])
  .transform(String)
  .pipe(z.string().regex(/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,95}$/))
const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^(?!-)[^\u0000-\u001f\u202a-\u202e\u2066-\u2069]+$/)
const time = z
  .string()
  .transform((v) => (v.length === 8 && v.endsWith(':00') ? v.slice(0, 5) : v))
  .pipe(hm)
// Read only the projected fields. Avoid cloning every untrusted field on each
// court/time pair. Check plain records here and validate values before use.
const slots = z.array(
  z.custom<Record<string, unknown>>(
    (value) =>
      value != null &&
      typeof value === 'object' &&
      (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null),
  ),
)
function parseRepeated(schema: z.ZodType<string>) {
  const values = new Map<unknown, string>()
  return (raw: unknown) => {
    const known = values.get(raw)
    if (known !== undefined) return known
    const parsed = schema.parse(raw)
    values.set(raw, parsed)
    return parsed
  }
}
const dateTime = (v: unknown) => {
  if (!v) return ''
  const date = new Date(/^\d{13}$/.test(String(v)) ? Number(v) : Date.parse(String(v)))
  return isNaN(+date) ? '' : new Date(+date + 28800000).toISOString().slice(0, 16).replace('T', ' ')
}
const windows = (start: unknown, end: unknown) => dateTime(start) + ' – ' + dateTime(end)
// The sports service returns Beijing wall time, sometimes as a legacy label.
// Never apply the machine's timezone to timestamps without an offset.
function sportsOrderTime(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const text = value.trim()
    return text !== '[object Object]' && label.safeParse(text).success ? text : undefined
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { startTime, endTime } = value as Record<string, unknown>
  const stamp = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(raw)
    if (!match || !day.safeParse(match[1]).success) return
    return match[1] + ' ' + match[2] + ':' + match[3] + (match[4] && match[4] !== '00' ? ':' + match[4] : '')
  }
  const start = stamp(startTime),
    end = stamp(endTime)
  if (!start || !end || start >= end) return undefined
  return start + ' – ' + (start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end)
}
export type Option = {
  row: Row
  service?: SportService
  target?: CourtTarget
  id: string
  min?: number
  max?: number
  sysKind?: number
  instance?: string
  segment?: string
  from?: string
  to?: string
}
export type Search = Omit<Result, 'rows'> & { options?: Option[] }

function entry(
  id: unknown,
  title: unknown,
  detail: string,
  info: string,
  actions: Op[],
  extra: Partial<Row> = {},
): Option {
  return {
    id: safeId.parse(id),
    row: { ref: '', title: label.parse(title), detail, info, actions, ...extra },
  }
}

/** Only project known public fields. Never pass a raw response or user profile through to DSH. */
export function project(request: Query, data: any): Search {
  const options: Option[] = []
  let message: string | undefined
  const grids = new Map<string, SportGrid>()
  if (request.area === 'sport' && (request.action === 'catalog' || Array.isArray(data.groups))) {
    const catalog = list
      .parse(data.groups)
      .map((group) => ({ category: label.parse(group.category), venues: z.array(label).parse(group.venues) }))
    for (const service of Object.keys(sportServices) as SportService[]) {
      if (!data.entries?.includes(service)) continue
      const detail = {
        gym: '预约团课、付费团课',
        recovery: '体能训练与康复项目',
        training: '训练项目与辅导课报名',
      }[service]
      options.push({
        ...entry(service, sportServices[service], detail, '须知及报名由本人在校方页面办理', ['guide']),
        service,
      })
    }
    return {
      options,
      catalog,
      message: data.partial
        ? '部分场馆菜单未加载，请刷新目录。'
        : !catalog.length && !options.length
          ? '校方当前没有显示该入口。'
          : undefined,
    }
  }
  if (request.action === 'lotteries') {
    for (const draw of list.parse(data.mine)) {
      const info = draw.lotteryDraw
        ? draw.winLottery
          ? '已中签 · 缴费期限 ' + draw.paymentTime
          : '未中签'
        : '待出签'
      options.push(
        entry(
          draw.instanceUuid,
          draw.title,
          [draw.venue, draw.lotteryTime + ' 出签'].filter(Boolean).join(' · '),
          info,
          [],
        ),
      )
    }
  } else if (request.action === 'mine' || request.action === 'drafts') {
    if (request.area === 'sport') {
      for (const order of list.parse(data.webOnly ? data.orders : data)) {
        const detail = sportsOrderTime(order.resvTime)
        options.push(
          entry(
            order.resvUuid,
            order.sceneName || '体育场馆',
            detail ?? '预约时间待核对',
            '订单 ' + order.resvUuid + ' · 状态 ' + (order.resvStatusName ?? order.resvStatus ?? '待核对'),
            data.webOnly || order.webOnly || !detail ? [] : ['cancel'],
          ),
        )
      }
      if (options.length === 50) message = '只显示最近 50 条记录。'
      if (data.webOnly || data.some((item: any) => item.webOnly))
        message = '已读取学校页面的预约记录。取消操作请在该页面核对并完成。'
    } else if (request.area === 'space') {
      for (const order of list.parse(data.orders)) {
        const room = order.resvDevInfoList?.[0] ?? order
        const states = [
          '预约成功',
          '未开始',
          '已开始',
          '未支付',
          '已违约',
          '已支付',
          '已签到',
          '已结束',
          '待审核',
          '未通过',
          '审核通过',
          '暂离',
        ]
        options.push(
          entry(
            order.uuid ?? order.resvId,
            room.devName || room.roomName || order.kindName || '研讨间',
            windows(order.resvBeginTime, order.resvEndTime),
            [order.resvId, states.filter((_, i) => order.resvStatus & (1 << i)).join('、')]
              .filter(Boolean)
              .join(' · '),
            ['cancel'],
          ),
        )
      }
      if (data.total > options.length)
        message = '共 ' + data.total + ' 条，仅显示最近 ' + options.length + ' 条。'
    } else if (request.area === 'seat') {
      for (const booking of list.parse(data.bookings))
        options.push(
          entry(
            booking.id,
            booking.space,
            booking.start + ' – ' + booking.end,
            booking.status + ' · ' + booking.no,
            ['cancel'],
          ),
        )
    } else {
      for (const application of list.parse(data.items)) {
        const slot = application.records?.[0]
        const status = String(application.stage)
        const draft = request.action === 'drafts' && status === 'draft'
        options.push(
          entry(
            application.id,
            application.subject || '活动室申请',
            slot ? windows(slot.start, slot.end) : String(application.created),
            (draft ? '草稿' : status === 'pending' ? '申请中' : '已拒绝') + ' · ' + application.id,
            draft ? ['remove'] : status === 'pending' ? ['revoke'] : [],
          ),
        )
      }
      if (request.action === 'mine') message = '活动室接口列出申请中和被拒绝的记录。'
    }
  } else if (request.area === 'sport') {
    const parseTime = parseRepeated(time),
      parseLabel = parseRepeated(label),
      parseId = parseRepeated(safeId)
    const seen = new Map<string, string | undefined>()
    const identities = new Map<string, string>()
    // All rows refer to a single Beijing day. Comparing canonical HH:mm
    // also handles future and past dates without parsing each boundary.
    const now = new Date(Date.now() + 28800000).toISOString().slice(0, 16)
    for (const slot of slots.parse(data.available)) {
      if (slot.date !== request.date) continue
      const start = parseTime(slot.beginTime),
        end = parseTime(slot.endTime)
      const title = parseLabel(slot.sceneName)
      const court = slot.court == null ? undefined : parseLabel(slot.court)
      const mode = slot.mode ? parseLabel(slot.mode) : ''
      if ((request.court && court !== request.court) || (request.start && request.start !== start)) continue
      const id = parseId(slot.sceneUuid)
      const target: CourtTarget = {
        court,
        mode,
        siteId: slot.siteId == null ? undefined : parseId(slot.siteId),
        sessionId: slot.sessionId == null ? undefined : safeId.parse(slot.sessionId),
      }
      if (court) {
        // Validated labels and IDs exclude NUL, so compound keys cannot overlap.
        const group = title + '\0' + mode
        const grid: SportGrid = grids.get(group) ?? { title, mode, courts: [], periods: [] }
        const key = group + '\0' + court
        const identity = id + '\0' + (target.siteId ?? '')
        const previous = identities.get(key)
        check(!previous || previous === identity, '同名场地无法唯一识别，请在校方页面核对。')
        if (!previous) {
          identities.set(key, identity)
          grid.courts.push(court)
        }
        const period = start + '–' + end
        if (!grid.periods.includes(period)) grid.periods.push(period)
        grids.set(group, grid)
      }
      if (slot.blocked || start >= end || request.date + 'T' + end <= now) continue
      const key = [id, mode, court, start, end].join('\0')
      if (seen.has(key)) {
        check(seen.get(key) === target.sessionId, '同一场地时段对应多条场次，请在校方页面核对。')
        continue
      }
      seen.set(key, target.sessionId)
      const started = request.date + 'T' + start <= now
      const info = [
        mode,
        started ? '已开始，请在官网核对能否入场' : '',
        court ? '官网选场' : '具体场地和费用以校方页面为准',
      ]
        .filter(Boolean)
        .join(' · ')
      options.push({
        id,
        target,
        row: {
          ref: '',
          title,
          start,
          end,
          court,
          mode,
          started,
          info,
          actions: ['sport'],
          detail: request.date + ' · ' + start + ' – ' + end + (court ? ' · ' + court : ''),
        },
      })
    }
    options.sort(
      (a, b) =>
        Number(a.row.started) - Number(b.row.started) ||
        (a.row.start === b.row.start ? 0 : a.row.start! < b.row.start! ? -1 : 1) ||
        (a.row.title === b.row.title ? 0 : compareVenue(a.row.title, b.row.title)) ||
        compareCourt(a.row.court ?? '', b.row.court ?? ''),
    )
    for (const lottery of request.court || request.start ? [] : list.parse(data.lottery ?? []))
      for (const plan of list.parse(lottery.plans)) {
        if (list.parse(plan.dates).some((d) => d.date === request.date && d.unAvailableStatus === 0)) {
          options.push(
            entry(
              plan.lotteryUuid,
              plan.title,
              request.date + ' · ' + lottery.sceneName,
              '抽签 · ' + (plan.venue || plan.ident || ''),
              ['lottery'],
            ),
          )
          options.at(-1)!.instance = plan.instance
        }
      }
    if (data.errors?.length) {
      const missing = [...new Set<string>(data.errors)]
        .filter((name) => label.safeParse(name).success)
        .slice(0, 4)
      message =
        (missing.length ? missing.join('、') + ' 未能完整加载。' : '部分场馆查询失败。') + '结果可能不完整。'
    } else if (!options.length && !data.partial)
      message =
        request.court || request.start
          ? '未查到匹配该场号和时间的可选场次，请检查筛选条件。'
          : '所查日期暂无可预约时段。'
    if (data.webOnly) message = (message ?? '') + '仅列校方页面的普通时段，抽签请查看「抽签记录」。'
  } else if (request.area === 'seat') {
    for (const lib of list.parse(data.libraries))
      for (const floor of list.parse(lib.floors))
        for (const seat of list.parse(floor.sections)) {
          const active = seat.valid && seat.segment && seat.available > 0
          options.push(
            entry(
              seat.id,
              seat.name,
              lib.name + ' · ' + floor.name + ' · ' + request.date,
              seat.valid && seat.segment ? '空座 ' + seat.available + ' / ' + seat.total : '暂不可在线预约',
              active ? ['open'] : [],
            ),
          )
          Object.assign(options.at(-1)!, { segment: seat.segment, from: seat.from, to: seat.to })
        }
  } else {
    for (const room of list.parse(data.rooms)) {
      const space = request.area === 'space'
      const slots = space
        ? z
            .array(z.string())
            .parse(room.available)
            .map((v) => v.split('–'))
        : z.array(z.array(z.string())).parse(room.free[request.date!] ?? [])
      const title = label.parse(space ? room.devName : room.name)
      if (!space && request.keyword && ![title, room.location].join(' ').includes(request.keyword)) continue
      const roomType = space ? label.parse(room.kindName) : ''
      const detail = space
        ? roomType + ' · ' + room.minUser + '–' + room.maxUser + ' 人'
        : (room.location || '') + ' · ' + room.capacity + ' 人'
      for (const pair of slots) {
        const start = hm.parse(pair[0]),
          end = pair[1] === '24:00' ? '23:59' : hm.parse(pair[1])
        if (start >= end) continue
        const id = safeId.parse(space ? room.devId : room.id)
        options.push({
          id,
          min: room.minUser,
          max: space ? room.maxUser : room.capacity,
          sysKind: room.sysKind,
          row: {
            ref: '',
            title,
            detail,
            info: request.date + ' · ' + start + ' – ' + end,
            actions: ['reserve'],
            start,
            end,
          },
        })
      }
    }
  }
  if (data.partial)
    message =
      (message ?? '') +
      (request.action === 'search'
        ? request.area === 'sport'
          ? '部分场馆或场地未加载，结果可能不完整。请按具体场馆重查。'
          : '结果仅展示部分匹配项，请输入更具体的名称。'
        : '当前仅显示一页记录，请在学校页面查看其余记录。')
  if (request.area === 'space' && data.failed)
    message = data.failed + ' 类房间未返回可核对的时段，已显示其他类型的结果。'
  return { options, message, ...(grids.size ? { grids: [...grids.values()] } : {}) }
}

export class Reservations {
  private access: VenueAccess
  constructor(portal: Portal) {
    this.access = new VenueAccess(portal)
  }
  async query(request: Query, signal: AbortSignal): Promise<Search> {
    check(request.area !== 'course', '请选择场馆。')
    if (request.action === 'search') {
      const date = day.parse(request.date)
      check(date >= beijing(), '不能查询过去的日期。')
      if (request.area === 'seat') check(date <= beijing(1), '自习座位仅支持今天和明天。')
    }
    return project(request, await this.access.read(request, signal))
  }
  async change(
    request: Query,
    option: Option,
    change: Change,
    commit: boolean,
    signal: AbortSignal,
  ): Promise<string> {
    if (commit && change.operation === 'reserve') {
      const fresh = await this.query(request, signal)
      const match = fresh.options?.find(
        (live) =>
          live.id === option.id &&
          live.row.title === option.row.title &&
          live.row.detail === option.row.detail &&
          live.row.start! <= change.start! &&
          live.row.end! >= change.end!,
      )
      check(match, '房间或时段已变化，请重新查询。')
      option = match
    }
    return this.access.change(request, option, change, commit, signal)
  }
}
