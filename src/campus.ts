import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { beijing, type CampusEntry, type CampusResult } from './shared.ts'
import { check, day, Notice, message } from './input.ts'

export const campusQuery = z.strictObject({
  topic: z.enum([
    'agenda',
    'courses',
    'homework',
    'notices',
    'files',
    'rain',
    'oj',
    'card',
    'electricity',
    'network',
    'news',
    'buildings',
    'classrooms',
  ]),
  date: day.optional().describe('agenda 起始日期，展示七天'),
  courseId: z
    .string()
    .regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,89}$/)
    .optional()
    .describe('courses 返回的课程 ID，查作业、公告、课件时必填'),
  rain: z.boolean().optional().describe('日程加上雨课堂作业'),
  oj: z.boolean().optional().describe('日程加上已同步 OJ 作业'),
  building: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[\p{L}\p{N} ().（）_-]+$/u)
    .optional()
    .describe('buildings 返回的教学楼查询名'),
  week: z.int().min(1).max(60).optional().describe('教学周，查空教室需提供'),
  weekday: z.int().min(1).max(7).optional().describe('周一到周日对应 1–7'),
  period: z.int().min(1).max(6).optional().describe('第几大节'),
  threshold: z.number().min(0).max(99999).optional().describe('校园卡预警线，元'),
  page: z.int().min(1).max(100).optional(),
})
export type CampusQuery = z.infer<typeof campusQuery>
const ops = [
  'learn.courses',
  'learn.homework',
  'learn.files',
  'learn.notifications',
  'cal.agenda',
  'info.schedule',
  'card.info',
  'dorm.eleRemainder',
  'network.balance',
  'info.news',
  'info.classroomList',
  'info.classroomState',
  'exthw.snapshot',
  'yuketang.homework',
] as const
type Op = (typeof ops)[number]
type Read = (op: Op, args: unknown[], s: AbortSignal) => Promise<any>
const run = promisify(execFile)
export const cliRead: Read = async (op, args, signal) => {
  const path =
    process.env.ONE_THU_CLI ||
    fileURLToPath(new URL('../.local/onethu/packages/cli/bin/onethu.mjs', import.meta.url))
  check(
    isAbsolute(path) && existsSync(path),
    '请在插件项目中运行 npm run setup:onethu，或设置 ONE_THU_CLI 指向本机 OneTHU CLI 的 onethu.mjs。',
  )
  check(ops.includes(op), '不支持该查询。')
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/TOKEN|SECRET|PASSWORD|API_KEY|^DSH_|^NODE_OPTIONS|^ONETHU_ENDPOINT/i.test(k),
    ),
  )
  try {
    const { stdout } = await run(process.execPath, [path, ...op.split('.'), '--args', JSON.stringify(args)], {
      signal,
      env,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 90000,
      maxBuffer: 8 * 1024 * 1024,
    })
    return JSON.parse(stdout)
  } catch (e: any) {
    const why = String(e.stderr)
    if (/YUKETANG_/.test(why)) throw new Notice('请在 OneTHU 中检查雨课堂账号和授权。')
    if (/SCHOOL_SESSION_REQUIRED|AUTH_REQUIRED|SESSION_EXPIRED/.test(why))
      throw new Notice('请在本机插件目录运行 npm run login:onethu 完成本人登录，再刷新。')
    if (/AUTH_STORAGE/.test(why))
      throw new Notice('OneTHU 无法打开私有目录，请检查本机 OneTHU 的存储和访问权限。')
    throw new Notice('OneTHU 查询未完成，请检查连接、登录状态与 CLI 配置。')
  }
}

const text = (x: unknown) =>
  typeof x === 'string' || typeof x === 'number'
    ? String(x)
        .replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, ' ')
        .slice(0, 200)
        .trim()
    : ''
const join = (...parts: unknown[]) => parts.map(text).filter(Boolean).join(' · ')
const list = z.array(z.record(z.string(), z.any()))
const rows = (x: any) => list.parse(x.rows)
const minutes = (x: unknown) => text(x).replace('T', ' ').slice(0, 16)
const due = (items: Record<string, any>[], source: string): CampusEntry[] =>
  items.map((r) => ({
    kind: '作业',
    title: text(r.title),
    detail: join(source, r.courseName, r.graded ? '已批改' : r.submitted ? '已交' : '待交或待核对'),
    time: minutes(r.deadline),
    pending: !r.submitted && !r.graded,
  }))
const shift = (day: string, n: number) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10)
const validId = (id: unknown) => campusQuery.shape.courseId.unwrap().parse(String(id ?? ''))

export class Campus {
  private readonly abort = new AbortController()
  private busy = false
  constructor(private readonly read: Read = cliRead) {}
  close() {
    this.abort.abort()
  }
  async query(input: unknown, signal: AbortSignal): Promise<CampusResult> {
    const q = campusQuery.parse(input)
    check(!this.busy, '学习与生活查询进行中，请稍候。')
    const s = AbortSignal.any([signal, this.abort.signal, AbortSignal.timeout(180000)])
    const call = (op: Op, ...args: unknown[]) => {
      s.throwIfAborted()
      return this.read(op, args, s)
    }
    this.busy = true
    try {
      const notes: string[] = [],
        entries: CampusEntry[] = []
      const result: CampusResult = { notes, entries }
      const external = async (source: 'rain' | 'oj') => {
        if (source === 'rain') return due(rows(await call('yuketang.homework')), '雨课堂')
        const data = await call('exthw.snapshot')
        if (!data.configured || !data.lastAt) notes.push('请先在 OneTHU 中接入 OJ 并同步作业。')
        else
          notes.push(
            'OJ 缓存更新于 ' +
              new Date(data.lastAt + 28800000).toISOString().slice(0, 16).replace('T', ' ') +
              (data.complete ? '' : '，部分来源可能已过期。'),
          )
        return due(
          list.parse(data.items).filter((r) => ['tuoj', 'tuojClassic', 'dsa', 'tyche'].includes(r.source)),
          'OJ',
        )
      }
      switch (q.topic) {
        case 'agenda': {
          const from = q.date ?? beijing(),
            to = shift(from, 6)
          const part = async (label: string, load: () => Promise<CampusEntry[]>) => {
            try {
              entries.push(...(await load()))
            } catch (e) {
              s.throwIfAborted()
              if (e instanceof Notice && /login:onethu|setup:onethu|私有目录/.test(e.message)) throw e
              notes.push(label + '未完整加载。' + message(e))
            }
          }
          await part('课程', async () =>
            list.parse(await call('info.schedule', from, to)).map((r) => ({
              kind: '课程',
              title: text(r.courseName),
              time: [text(r.date), text(r.startTime)].filter(Boolean).join(' '),
              detail: join(
                r.endTime
                  ? '至 ' + text(r.endTime)
                  : r.startSection
                    ? '第 ' + text(r.startSection) + ' 节'
                    : '',
                r.location,
                r.teacher,
                r.weekText,
              ),
            })),
          )
          await part('个人日程', async () =>
            list.parse(await call('cal.agenda', from, to)).map((r) => ({
              kind: '日程',
              title: text(r.title),
              time: join(r.date) + (r.allDay ? ' 全天' : ' ' + text(r.start)),
              detail: join(r.allDay ? '' : '至 ' + text(r.end), r.location),
            })),
          )
          await part('网络学堂', async () => {
            const all = rows(await call('learn.courses')).filter((r) => r.summary?.pendingHomework !== 0)
            if (all.length > 20) notes.push('待查课程过多，本次仅核对前 20 门。')
            for (const r of all.slice(0, 20)) {
              await part('课程「' + text(r.name) + '」的作业', async () =>
                due(rows(await call('learn.homework', validId(r.id))), text(r.name)),
              )
            }
            notes.push('网络学堂按课程待交数筛选，作业列表可能不完整。')
            return []
          })
          if (q.rain) await part('雨课堂', () => external('rain'))
          if (q.oj) await part('OJ', () => external('oj'))
          result.entries = entries
            .filter(
              (e) =>
                e.kind !== '作业' ||
                (e.pending && (!e.time || (e.time.slice(0, 10) >= from && e.time.slice(0, 10) <= to))),
            )
            .sort((a, b) => a.time.localeCompare(b.time))
          break
        }
        case 'courses':
          for (const r of rows(await call('learn.courses')))
            entries.push({
              kind: '学堂',
              title: text(r.name),
              courseId: validId(r.id),
              time: '',
              detail: join(
                r.teacherName,
                r.courseNumber,
                r.summary?.pendingHomework != null ? '待交 ' + text(r.summary.pendingHomework) : '',
                ...(Array.isArray(r.timeAndLocation) ? r.timeAndLocation : []),
              ),
            })
          break
        case 'homework':
        case 'notices':
        case 'files': {
          check(q.courseId, '请先选择网络学堂课程。')
          const data = await call(
            ({ homework: 'learn.homework', notices: 'learn.notifications', files: 'learn.files' } as const)[
              q.topic
            ],
            q.courseId,
          )
          if (data.complete === false) notes.push('来源未保证列表完整，请在网络学堂核对。')
          if (q.topic === 'homework') entries.push(...due(rows(data), '学堂'))
          else
            for (const r of rows(data))
              entries.push(
                q.topic === 'notices'
                  ? {
                      kind: '公告',
                      time: minutes(r.publishTime),
                      title: text(r.title),
                      detail: join(r.publisher, r.important ? '重要' : ''),
                    }
                  : {
                      kind: '课件',
                      time: minutes(r.uploadTime),
                      title: text(r.title),
                      detail: join(r.fileType, r.size),
                    },
              )
          break
        }
        case 'rain':
        case 'oj':
          entries.push(...(await external(q.topic)))
          break
        case 'card': {
          const r = await call('card.info')
          const balance = z.number().parse(r.balance)
          result.balance = balance
          const threshold = q.threshold ?? 20
          result.low = balance < threshold
          entries.push({
            kind: '校园卡',
            time: '',
            title: balance.toFixed(2) + ' 元',
            detail: join(r.cardStatus, '预警线 ' + threshold + ' 元', result.low ? '余额偏低' : ''),
          })
          break
        }
        case 'electricity': {
          const r = await call('dorm.eleRemainder')
          entries.push({
            kind: '宿舍电费',
            time: text(r.updateTime),
            title: '剩余 ' + z.number().parse(r.remainder) + ' 度',
            detail: '上次抄表记录',
          })
          break
        }
        case 'network': {
          const r = await call('network.balance')
          check(text(r.accountBalance), '未找到校园网余额。')
          entries.push({
            kind: '校园网',
            time: text(r.settlementDate),
            title: '余额 ' + text(r.accountBalance),
            detail: join(r.productName, r.usedBytes, r.usedSeconds),
          })
          break
        }
        case 'news':
          for (const r of list.parse(await call('info.news', q.page ?? 1)))
            entries.push({
              kind: '新闻',
              title: text(r.name),
              time: text(r.date),
              detail: join(r.source, r.topped ? '置顶' : ''),
            })
          break
        case 'buildings':
          for (const r of list.parse(await call('info.classroomList')))
            entries.push({
              kind: '教学楼',
              title: text(r.name),
              time: '',
              detail: '第 ' + text(r.weekNumber) + ' 周',
              building: text(r.searchName),
              week: r.weekNumber,
            })
          break
        case 'classrooms': {
          check(q.building && q.week, '请先选择教学楼和教学周。')
          const r = await call('info.classroomState', q.building, q.week)
          check(+r.currentWeekNumber === q.week, '教学周不符，请刷新后确认。')
          for (const room of list.parse(r.classroomStates)) {
            check(room.status?.length === 42, '无法识别教室占用状态。')
            for (let i = 0; i < 7; i++) {
              if (q.weekday && q.weekday !== i + 1) continue
              const slots = [1, 2, 3, 4, 5, 6].filter(
                (p) => (!q.period || q.period === p) && room.status[i * 6 + p - 1] === 5,
              )
              if (slots.length)
                entries.push({
                  kind: '空教室',
                  time: join(r.datesOfCurrentWeek[i], '周' + '一二三四五六日'[i]),
                  title: text(room.name),
                  detail: '第 ' + slots.join('、') + ' 大节空闲',
                })
            }
          }
        }
      }
      s.throwIfAborted()
      return result
    } finally {
      this.busy = false
    }
  }
}
