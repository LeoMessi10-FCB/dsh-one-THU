import { VenueAccess } from './venues.ts'
import type { Portal } from './portal.ts'
import { z } from 'zod'
import { beijing, type Op, type Row, type Result } from './shared.ts'
import { check, day, hm, type Query, type Change } from './input.ts'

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
const list = z.array(z.record(z.string(), z.any()))
const dateTime = (v: unknown) => {
  if (!v) return ''
  const d = new Date(/^\d{13}$/.test(String(v)) ? Number(v) : Date.parse(String(v)))
  return isNaN(+d) ? '' : new Date(+d + 28800000).toISOString().slice(0, 16).replace('T', ' ')
}
const windows = (start: unknown, end: unknown) => dateTime(start) + ' – ' + dateTime(end)
export type Option = {
  row: Row
  id: string
  kind?: string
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
  kind?: string,
): Option {
  return {
    id: safeId.parse(id),
    kind,
    row: { ref: '', title: label.parse(title), detail, info, actions, ...extra },
  }
}

/** Only project known public fields. Never pass a raw response or user profile through to DSH. */
export function project(q: Query, data: any): Search {
  const options: Option[] = []
  let message: string | undefined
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
    const seen = new Set()
    for (const s of list.parse(data.available)) {
      if (s.date !== q.date) continue
      const start = time.parse(s.beginTime),
        end = time.parse(s.endTime)
      const key = [s.sceneUuid, start, end].join('/')
      if (seen.has(key)) continue
      seen.add(key)
      options.push(
        entry(
          s.sceneUuid,
          s.sceneName,
          q.date + ' · ' + start + ' – ' + end,
          '在学校页面核对场地和费用',
          ['sport'],
          { start, end },
        ),
      )
    }
    for (const l of list.parse(data.lottery ?? []))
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
    } else if (!options.length && !data.partial) message = '所查日期暂无可预约时段。'
    if (data.webOnly)
      message = (message ?? '') + '当前为学校页面的普通时段，抽签请查看「抽签记录」或校方公告。'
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
          kind: roomType,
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
        ? '结果仅展示部分匹配项，请输入更具体的名称。'
        : '当前仅显示一页记录，请在学校页面查看其余记录。')
  if (q.area === 'space' && data.failed)
    message = data.failed + ' 类房间未返回可核对的时段，已显示其他类型的结果。'
  return { options, message }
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
