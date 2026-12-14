import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { beijing, type Op, type Row, type Venue, type Result } from './shared.ts'
import { check, day, hm, Notice, type Query, type Change, type Settings } from './input.ts'

const scripts = {
  sport: 'venue-helper.js',
  space: 'space-helper.js',
  seat: 'seat-helper.js',
  room: 'wechat-room-api.py',
}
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
export type Option = { row: Row; id: string; kind?: string }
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

/** Only project known public fields. Never pass a raw helper response or user profile through to DSH. */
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
      for (const o of list.parse(data))
        options.push(
          entry(
            o.resvUuid,
            o.sceneName || '体育场馆',
            String(o.resvTime ?? ''),
            '订单 ' + o.resvUuid + ' · 状态 ' + (o.resvStatusName ?? o.resvStatus ?? '待核对'),
            ['cancel'],
          ),
        )
      if (options.length === 50) message = '只显示最近 50 条记录。'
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
        const status = String(o['库'])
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
        }
      }
    if (data.errors?.length) message = '部分场馆查询失败，结果可能不完整。'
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
        const id = space ? safeId.parse(r.devId) : title
        options.push({
          id,
          kind: roomType,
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
  return { options, message }
}

function reason(raw: string) {
  if (/未登录|登录过期|登录态|登录超时|会话过期/.test(raw)) return '登录失效或尚未登录，请先连接对应系统。'
  if (/身份无法|学号|成员查询/.test(raw)) return '无法精确核对成员身份，请前往学校页面核对。'
  if (/人数|人以上|人以下/.test(raw)) return '人数与场地要求不符，请核对成员及容量。'
  if (/DPAPI/.test(raw)) return 'Windows 登录态解密服务不可用。'
  if (/邮箱/.test(raw)) return '请先到学校系统检查邮箱绑定。'
  if (/找不到场景|未找到房间类型|匹配到多个/.test(raw)) return '没有唯一匹配，请核对场馆名称。'
  if (/开放|时段|预约日期|预约时间|冲突|时长|当日或次日|限额/.test(raw))
    return '请检查开放日期、时段、时长及预约限额。'
  if (/未能选中/.test(raw)) return '未能选中指定日期或时段，已停止。'
  return '未收到有效回复，请核对校园网、登录状态和学校系统。'
}

export function decode(area: Venue, cmd: string, exit: number | null, stdout: string, stderr: string) {
  let raw: any
  try {
    raw = JSON.parse(stdout.trim())
  } catch {}
  if (area === 'seat' && exit === 0 && !raw) {
    if (cmd === 'open' && stdout.includes('已打开')) return { opened: true }
    if (cmd === 'login' && /已复用现有登录会话|登录成功/.test(stdout)) return { loggedIn: true }
    if (cmd === 'cancel' && stdout.includes('[预演]')) return { dryRun: true }
    if (cmd === 'cancel' && stdout.includes('取消成功')) return { success: true }
  }
  if (exit === 2 && (cmd === 'status' || cmd === 'check')) return { loggedIn: false }
  if (exit === 2) throw new Notice('未登录或会话过期，请先连接对应系统。')
  if (exit !== 0 || !raw || raw.ok === false) {
    const id = safeId.safeParse(raw?.ticket_id)
    if (id.success)
      throw new Notice(
        '申请 ' + id.data + (raw.revoked ? ' 已撤销，草稿删除未确认。' : ' 提交未确认，请查申请和草稿。'),
      )
    throw new Notice(reason([raw?.message, raw?.error, raw?.result, stderr].join(' ')))
  }
  if (area === 'sport' || area === 'space') {
    check(raw.ok === true && raw.data != null, '场馆返回格式异常。')
    return raw.data
  }
  return raw
}

export class Reservations {
  constructor(private config: Settings) {}
  private run(area: Venue, args: string[], signal: AbortSignal): Promise<any> {
    signal.throwIfAborted()
    const script = fileURLToPath(new URL('./adapters/' + scripts[area], import.meta.url))
    const interactive = ['open', 'reserve'].includes(args[0]) && (area === 'sport' || area === 'seat')
    const timeout = interactive ? 1900000 : args[0] === 'login' ? 240000 : this.config.queryTimeoutMs
    const py = area === 'room'
    const timed = AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !/^(?:THU_|NODE_OPTIONS|PYTHONPATH)|TOKEN|SECRET|PASSWORD|API_KEY/i.test(key),
      ),
    )
    return new Promise((resolve, reject) => {
      const child = spawn(
        py ? this.config.python : process.execPath,
        [...(py ? ['-B', '-X', 'utf8'] : []), script, ...args, '--json'],
        {
          shell: false,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          signal: timed,
          env: { ...env, PYTHONDONTWRITEBYTECODE: '1' },
        },
      )
      let stdout = '',
        stderr = '',
        failed = false
      child.stdout.setEncoding('utf8').on('data', (s) => {
        stdout += s
        if (stdout.length > 8 * 1024 * 1024) {
          failed = true
          child.kill()
        }
      })
      child.stderr.setEncoding('utf8').on('data', (s) => {
        stderr = (stderr + s).slice(-4096)
      })
      child.on('error', () => {
        failed = true
      })
      child.on('close', (code) => {
        try {
          check(!timed.aborted, '操作已停止或超时。')
          check(!failed, py ? '活动室助手无法运行，请检查 Python 3.10+。' : '预约助手运行失败。')
          resolve(decode(area, args[0], code, stdout, stderr))
        } catch (e) {
          reject(e)
        }
      })
    })
  }
  async query(q: Query, signal: AbortSignal): Promise<Search> {
    const area = q.area
    check(area !== 'course', '请选择预约系统。')
    if (q.action === 'login' || q.action === 'status') {
      if (area === 'room' && q.action === 'login')
        return {
          message:
            '请在本机终端用活动室助手导入本人的受信任会话，再点「检查连接」。没有可信来源时请用「学生清华」小程序。',
        }
      const d = await this.run(area, [area === 'room' ? 'check' : q.action], signal)
      const connected = !!(d.loggedIn || d.ready_for_query)
      return { connected, message: connected ? '已连接。' : '暂未登录，请重新登录。' }
    }
    let args: string[]
    if (q.action === 'lotteries') args = ['lottery', 'mine']
    else if (q.action === 'drafts') args = ['drafts']
    else if (q.action === 'mine')
      args =
        area === 'room'
          ? ['mine']
          : area === 'seat'
            ? ['bookings']
            : area === 'space'
              ? ['orders', '--pageNum', '100']
              : ['orders']
    else {
      const date = day.parse(q.date)
      check(date >= beijing(), '不能查询过去的预约日期。')
      switch (area) {
        case 'sport':
          args = ['slots', '--date', date, '--scene', label.parse(q.keyword)]
          break
        case 'space':
          args = ['slots', '--date', date, ...(q.keyword ? ['--room', q.keyword] : [])]
          break
        case 'seat':
          check(date <= beijing(1), '自习座位仅支持今天和明天。')
          args = ['tree', '--date', date, ...(q.library ? ['--lib', q.library] : [])]
          break
        case 'room':
          args = ['avail', '--from', date, '--to', date]
          break
      }
    }
    const data = await this.run(area, args, signal)
    return { ...project(q, data), connected: area === 'seat' && q.action === 'search' ? undefined : true }
  }
  async change(q: Query, o: Option, c: Change, commit: boolean, signal: AbortSignal): Promise<string> {
    const area = q.area,
      { id, row } = o,
      date = q.date!,
      op = c.operation
    check(
      area !== 'course' && row.actions.includes(op) && op !== 'enroll' && op !== 'rank' && op !== 'drop',
      '操作不适用于该记录。',
    )
    let args: string[]
    if (op === 'open' || op === 'sport') {
      if (!commit) return '将打开学校网页，请自行核对具体场地、选座、验证和支付。'
      args =
        op === 'open'
          ? ['open', '--section', id, '--date', date]
          : ['reserve', '--scene', id, '--date', date, '--time', row.start!]
      const d = await this.run(area, args, signal)
      check(d.opened, '未能确认页面已打开。')
      return '学校窗口已关闭，预约结果请查「我的预约」。'
    }
    if (op === 'lottery') args = ['lottery', 'signup', '--plan', id, '--date', date]
    else if (op === 'reserve') {
      check(
        c.start && c.end && c.start >= row.start! && c.end <= row.end! && c.start < c.end,
        '请选择空闲区间内的起止时间。',
      )
      if (area === 'space') {
        const members = c.members ?? []
        check(new Set(members).size === members.length, '成员不能重复。')
        args = [
          'reserve',
          '--room',
          o.kind!,
          '--dev',
          id,
          '--date',
          date,
          '--time',
          c.start,
          '--end',
          c.end,
          ...(members.length ? ['--members', members.join(',')] : []),
        ]
      } else {
        check(c.organizer && c.participants && c.type && c.subject && c.usage, '请填全活动信息。')
        args = [
          'apply',
          '--room',
          id,
          '--date',
          date,
          '--start',
          c.start,
          '--end',
          c.end,
          '--organizer',
          c.organizer,
          '--participants',
          String(c.participants),
          '--subject',
          c.subject,
          '--usage',
          c.usage,
          '--type',
          c.type,
        ]
      }
    } else {
      args =
        area === 'room'
          ? [op === 'remove' ? 'remove' : 'cancel', '--ticket', id]
          : ['cancel', area === 'seat' ? '--id' : '--uuid', id]
    }
    if (commit) args.push('--yes')
    const d = await this.run(area, args, signal)
    if (!commit) {
      check(d.dryRun === true || d.dry_run === true, '学校助手未返回有效预演。')
      if (area === 'space' && op === 'reserve')
        check(
          d.dev === row.title && d.memberCount === (c.members?.length ?? 0) + 1,
          '房间或成员与所选不符，请重新核对。',
        )
      if (op === 'lottery') {
        check(d.date === date && d.title === row.title, '抽签场次发生变化，请重新查询。')
        return '仅报名抽签。出签时间 ' + d.lotteryTime + '，中签缴费期限 ' + d.paymentTime + '。'
      }
      return ''
    }
    check(area === 'room' ? d.ok === true : d.success === true, '未确认写入结果。')
    if (area === 'room' && op === 'reserve')
      return '已提交申请，等待审核。申请号 ' + safeId.parse(d.ticket_id)
    return {
      revoke: '已撤销并删除草稿',
      remove: '草稿已删除',
      lottery: '已报名抽签，请等待出签',
      cancel: '已取消预约',
      reserve: '预约成功',
    }[op]
  }
}
