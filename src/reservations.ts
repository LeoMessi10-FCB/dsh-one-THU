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
const dateTime = (v: unknown) => {
  if (!v) return ''
  const d = new Date(/^\d{13}$/.test(String(v)) ? Number(v) : Date.parse(String(v)))
  return isNaN(+d) ? '' : new Date(+d + 28800000).toISOString().slice(0, 16).replace('T', ' ')
}
const windows = (start: unknown, end: unknown) => dateTime(start) + ' – ' + dateTime(end)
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
export function project(q: Query, data: any): Search {
  const options: Option[] = []
  let message: string | undefined
  const grids = new Map<string, SportGrid>()
  if (q.area === 'sport' && (q.action === 'catalog' || Array.isArray(data.groups))) {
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
  if (q.action === 'lotteries') {
    for (const o of list.parse(data.mine)) {
      const info = o.lotteryDraw ? (o.winLottery ? '已中签 · 缴费期限 ' + o.paymentTime : '未中签') : '待出签'
      options.push(
        entry(
          o.instanceUuid,
          o.title,
          [o.venue, o.lotteryTime + ' 出签'].filter(Boolean).join(' · '),
          info,
          [],
        ),
      )
    }
  } else if (q.action === 'mine' || q.action === 'drafts') {
    if (q.area === 'sport') {
      for (const o of list.parse(data.webOnly ? data.orders : data))
        options.push(
          entry(
            o.resvUuid,
            o.sceneName || '体育场馆',
            String(o.resvTime ?? ''),
            '订单 ' + o.resvUuid + ' · 状态 ' + (o.resvStatusName ?? o.resvStatus ?? '待核对'),
            data.webOnly || o.webOnly ? [] : ['cancel'],
          ),
        )
      if (options.length === 50) message = '只显示最近 50 条记录。'
      if (data.webOnly || data.some((item: any) => item.webOnly))
        message = '已读取学校页面的预约记录。取消操作请在该页面核对并完成。'
    } else if (q.area === 'space') {
      for (const o of list.parse(data.orders)) {
        const room = o.resvDevInfoList?.[0] ?? o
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
            o.uuid ?? o.resvId,
            room.devName || room.roomName || o.kindName || '研讨间',
            windows(o.resvBeginTime, o.resvEndTime),
            [o.resvId, states.filter((_, i) => o.resvStatus & (1 << i)).join('、')]
              .filter(Boolean)
              .join(' · '),
            ['cancel'],
          ),
        )
      }
      if (data.total > options.length)
        message = '共 ' + data.total + ' 条，仅显示最近 ' + options.length + ' 条。'
    } else if (q.area === 'seat') {
      for (const b of list.parse(data.bookings))
        options.push(entry(b.id, b.space, b.start + ' – ' + b.end, b.status + ' · ' + b.no, ['cancel']))
    } else {
      for (const o of list.parse(data.items)) {
        const slot = o.records?.[0]
        const status = String(o.stage)
        const draft = q.action === 'drafts' && status === 'draft'
        options.push(
          entry(
            o.id,
            o.subject || '活动室申请',
            slot ? windows(slot.start, slot.end) : String(o.created),
            (draft ? '草稿' : status === 'pending' ? '申请中' : '已拒绝') + ' · ' + o.id,
            draft ? ['remove'] : status === 'pending' ? ['revoke'] : [],
          ),
        )
      }
      if (q.action === 'mine') message = '活动室接口列出申请中和被拒绝的记录。'
    }
  } else if (q.area === 'sport') {
    const seen = new Set<string>()
    const identities = new Map<string, string>()
    // All rows refer to a single Beijing day. Comparing canonical HH:mm
    // also handles future and past dates without parsing each boundary.
    const now = new Date(Date.now() + 28800000).toISOString().slice(0, 16)
    for (const s of list.parse(data.available)) {
      if (s.date !== q.date) continue
      const start = time.parse(s.beginTime),
        end = time.parse(s.endTime)
      const title = label.parse(s.sceneName)
      const court = s.court == null ? undefined : label.parse(s.court)
      const mode = s.mode ? label.parse(s.mode) : ''
      if ((q.court && court !== q.court) || (q.start && q.start !== start)) continue
      const target: CourtTarget = {
        court,
        mode,
        siteId: s.siteId == null ? undefined : safeId.parse(s.siteId),
        sessionId: s.sessionId == null ? undefined : safeId.parse(s.sessionId),
      }
      if (court) {
        const group = JSON.stringify([title, mode])
        const grid: SportGrid = grids.get(group) ?? { title, mode, courts: [], periods: [] }
        const key = JSON.stringify([group, court])
        const identity = JSON.stringify([s.sceneUuid, target.siteId])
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
      if (s.blocked || start >= end || q.date + 'T' + end <= now) continue
      const key = JSON.stringify([s.sceneUuid, mode, court, start, end])
      if (seen.has(key)) continue
      seen.add(key)
      const started = q.date + 'T' + start <= now
      const info = [
        mode,
        started ? '已开始，请在官网核对能否入场' : '',
        court ? '官网选场' : '具体场地和费用以校方页面为准',
      ]
        .filter(Boolean)
        .join(' · ')
      options.push({
        ...entry(
          s.sceneUuid,
          title,
          q.date + ' · ' + start + ' – ' + end + (court ? ' · ' + court : ''),
          info,
          ['sport'],
          { start, end, court, mode, started },
        ),
        target,
      })
    }
    options.sort(
      (a, b) =>
        Number(a.row.started) - Number(b.row.started) ||
        (a.row.start === b.row.start ? 0 : a.row.start! < b.row.start! ? -1 : 1) ||
        (a.row.title === b.row.title ? 0 : compareVenue(a.row.title, b.row.title)) ||
        compareCourt(a.row.court ?? '', b.row.court ?? ''),
    )
    for (const l of q.court || q.start ? [] : list.parse(data.lottery ?? []))
      for (const p of list.parse(l.plans)) {
        if (list.parse(p.dates).some((d) => d.date === q.date && d.unAvailableStatus === 0)) {
          options.push(
            entry(
              p.lotteryUuid,
              p.title,
              q.date + ' · ' + l.sceneName,
              '抽签 · ' + (p.venue || p.ident || ''),
              ['lottery'],
            ),
          )
          options.at(-1)!.instance = p.instance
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
        q.court || q.start ? '未查到匹配该场号和时间的可选场次，请检查筛选条件。' : '所查日期暂无可预约时段。'
    if (data.webOnly) message = (message ?? '') + '仅列校方页面的普通时段，抽签请查看「抽签记录」。'
  } else if (q.area === 'seat') {
    for (const lib of list.parse(data.libraries))
      for (const f of list.parse(lib.floors))
        for (const s of list.parse(f.sections)) {
          const active = s.valid && s.segment && s.available > 0
          options.push(
            entry(
              s.id,
              s.name,
              lib.name + ' · ' + f.name + ' · ' + q.date,
              s.valid && s.segment ? '空座 ' + s.available + ' / ' + s.total : '暂不可在线预约',
              active ? ['open'] : [],
            ),
          )
          Object.assign(options.at(-1)!, { segment: s.segment, from: s.from, to: s.to })
        }
  } else {
    for (const r of list.parse(data.rooms)) {
      const space = q.area === 'space'
      const slots = space
        ? z
            .array(z.string())
            .parse(r.available)
            .map((v) => v.split('–'))
        : z.array(z.array(z.string())).parse(r.free[q.date!] ?? [])
      const title = label.parse(space ? r.devName : r.name)
      if (!space && q.keyword && ![title, r.location].join(' ').includes(q.keyword)) continue
      const roomType = space ? label.parse(r.kindName) : ''
      const detail = space
        ? roomType + ' · ' + r.minUser + '–' + r.maxUser + ' 人'
        : (r.location || '') + ' · ' + r.capacity + ' 人'
      for (const pair of slots) {
        const start = hm.parse(pair[0]),
          end = pair[1] === '24:00' ? '23:59' : hm.parse(pair[1])
        if (start >= end) continue
        const id = safeId.parse(space ? r.devId : r.id)
        options.push({
          id,
          min: r.minUser,
          max: space ? r.maxUser : r.capacity,
          sysKind: r.sysKind,
          row: {
            ref: '',
            title,
            detail,
            info: q.date + ' · ' + start + ' – ' + end,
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
      (q.action === 'search'
        ? q.area === 'sport'
          ? '部分场馆或场地未加载，结果可能不完整。请按具体场馆重查。'
          : '结果仅展示部分匹配项，请输入更具体的名称。'
        : '当前仅显示一页记录，请在学校页面查看其余记录。')
  if (q.area === 'space' && data.failed)
    message = data.failed + ' 类房间未返回可核对的时段，已显示其他类型的结果。'
  return { options, message, ...(grids.size ? { grids: [...grids.values()] } : {}) }
}

export class Reservations {
  private access: VenueAccess
  constructor(portal: Portal) {
    this.access = new VenueAccess(portal)
  }
  async query(q: Query, signal: AbortSignal): Promise<Search> {
    check(q.area !== 'course', '请选择场馆。')
    if (q.action === 'search') {
      const date = day.parse(q.date)
      check(date >= beijing(), '不能查询过去的日期。')
      if (q.area === 'seat') check(date <= beijing(1), '自习座位仅支持今天和明天。')
    }
    return project(q, await this.access.read(q, signal))
  }
  async change(q: Query, o: Option, c: Change, commit: boolean, s: AbortSignal): Promise<string> {
    if (commit && c.operation === 'reserve') {
      const fresh = await this.query(q, s)
      const match = fresh.options?.find(
        (live) =>
          live.id === o.id &&
          live.row.title === o.row.title &&
          live.row.detail === o.row.detail &&
          live.row.start! <= c.start! &&
          live.row.end! >= c.end!,
      )
      check(match, '房间或时段已变化，请重新查询。')
      o = match
    }
    return this.access.change(q, o, c, commit, s)
  }
}
