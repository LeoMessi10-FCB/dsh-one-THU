import { z } from 'zod'
import { activities, titles, flags, operations, libraries } from './shared.ts'

export class Notice extends Error {}
export function check(test: unknown, msg: string): asserts test {
  if (!test) throw new Notice(msg)
}
export function message(e: unknown) {
  if (e instanceof Notice) return e.message
  if (e instanceof z.ZodError)
    return (
      '请核对参数 ' +
      e.issues.map((i) => i.path.join('.') || ('keys' in i ? i.keys.join(',') : '') || '格式').join('、')
    )
  return '服务未返回可验证的结果，请检查登录状态、校园网和浏览器。'
}

const field = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^(?!-)[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/)
export const recordsSchema = z.array(z.record(z.string(), z.any()))
export const day = z.iso.date()
export const hm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const keys = <T extends object>(o: T) =>
  Object.keys(o) as [Extract<keyof T, string>, ...Extract<keyof T, string>[]]
const area = z.enum(keys(titles))
const semester = z
  .string()
  .regex(/^\d{4}-\d{4}-[123]$/)
  .refine((s) => +s.slice(0, 4) + 1 === +s.slice(5, 9))
export const query = z.strictObject({
  area,
  action: z
    .enum(['login', 'status', 'search', 'mine', 'drafts', 'lotteries', 'timetable', 'catalog'])
    .describe(
      'catalog 列体育场馆和校方服务入口，timetable 查询本科周课表，lotteries 查询本人的体育抽签报名和结果',
    ),
  semester: semester.optional().describe('本科选课必填，例如 2026-2027-1'),
  by: z.enum(['kcm', 'teacher', 'kch']).optional().describe('课名、教师或课号'),
  keyword: field.optional().describe('课程关键词、运动场景或研讨间类型'),
  court: field.optional().describe('体育查询指定球台或场号，按官网名称精确匹配，如乒16'),
  start: hm.optional().describe('体育场次开始时间，如 19:00'),
  page: z.int().min(1).max(200).optional(),
  date: day.optional().describe('查询场地时必填，北京日期 YYYY-MM-DD'),
  library: z
    .enum(Object.keys(libraries) as [string, ...string[]])
    .optional()
    .describe('座位馆号，35 北馆、64 西馆、89 文科、6 法律、19 美术、29 金融'),
  available: z.boolean().optional(),
})
const ref = z.string().uuid().describe('刚查询到的目标 ref')
export const mutation = z.strictObject({
  operation: z.enum(keys(operations)),
  items: z
    .array(
      z.strictObject({ ref, flag: z.enum(keys(flags)).optional(), rank: z.int().min(1).max(3).optional() }),
    )
    .min(1)
    .max(12),
  waitlist: z.boolean().optional().describe('仅选课，满员时允许候补，默认否'),
  start: hm.optional(),
  end: hm.optional(),
  members: z
    .array(z.string().regex(/^\d{5,16}$/))
    .max(30)
    .optional()
    .describe('研讨间其他成员学号，不含本人'),
  organizer: field.optional(),
  participants: z.int().positive().max(1000).optional(),
  subject: field.optional(),
  usage: field.optional(),
  type: z.enum(activities).optional(),
})
export const confirmation = z.strictObject({ ticket: z.string().uuid() })
export type Query = z.infer<typeof query>
export type Change = z.infer<typeof mutation>
export type Choice = Change['items'][number]
export const config = z.strictObject({
  browser: z.enum(['chrome', 'msedge', 'chromium', 'auto']).default('auto'),
  queryTimeoutMs: z.int().min(5000).max(300000).default(90000),
})
export type Settings = z.infer<typeof config>
export function toolSchema(schema: z.ZodType) {
  const full = z.toJSONSchema(schema, { target: 'draft-7', io: 'input' })
  // DSH supports a subset of JSON Schema. Full validation happens again at the service boundary.
  return JSON.parse(
    JSON.stringify(full, (k, v) =>
      [
        '$schema',
        'pattern',
        'format',
        'minimum',
        'maximum',
        'minLength',
        'maxLength',
        'minItems',
        'maxItems',
      ].includes(k)
        ? undefined
        : v,
    ),
  )
}
