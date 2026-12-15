import { z } from 'zod'
import { activities, titles, courseCategories, operations, libraries } from './shared.ts'

export class Notice extends Error {}
export class LoginRequired extends Notice {}
export class ServiceVerification extends Notice {}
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
export const semester = z
  .string()
  .regex(/^\d{4}-\d{4}-[123]$/)
  .refine((s) => +s.slice(0, 4) + 1 === +s.slice(5, 9))
// Raw school identifiers are confined to the transport layer. Accept older saved tool calls.
export const courseFormCodes = { required: 'bx', restricted: 'xx', elective: 'rx', sports: 'ty' } as const
const legacyCategories = new Map(
  Object.entries(courseFormCodes).map(([category, code]) => [String(code), category]),
)
const courseCategory = z.preprocess(
  (value) => (typeof value === 'string' ? (legacyCategories.get(value) ?? value) : value),
  z.enum(keys(courseCategories)),
)
const searchField = z.preprocess(
  (value) => (value === 'kcm' ? 'name' : value === 'kch' ? 'code' : value),
  z.enum(['name', 'teacher', 'code']),
)
export const query = z.strictObject({
  area: area.describe('course选课 sport体育 space研讨间 seat自习座位 room活动室'),
  action: z.enum([
    'login',
    'status',
    'search',
    'mine',
    'drafts',
    'lotteries',
    'timetable',
    'catalog',
    'ratings',
  ]),
  semester: semester.optional().describe('选课学期如2026-2027-1'),
  section: z
    .string()
    .regex(/^\d{1,5}$/)
    .optional()
    .describe('ratings用教务课序号，保留前导零'),
  courseCode: z
    .string()
    .regex(/^[0-9a-zA-Z]{1,24}$/)
    .optional()
    .describe('ratings用课号'),
  by: searchField.optional().describe('课名/教师/课号'),
  keyword: field.optional().describe('课程或运动必填，也可筛房间'),
  court: field.optional().describe('官网场号如乒16'),
  start: hm.optional().describe('开场HH:mm'),
  summaryOnly: z.boolean().optional().describe('按时段列场号，无ref，不翻页'),
  page: z.int().min(1).max(200).optional().describe('课程或球场明细，从1起'),
  date: day.optional().describe('场地search必填，北京YYYY-MM-DD'),
  library: z
    .enum(Object.keys(libraries) as [string, ...string[]])
    .optional()
    .describe('座位仅今明，35北馆/64西/89文科/6法律/19美术/29金融'),
  available: z.boolean().optional().describe('只查有余量的课程'),
})
const ref = z.string().uuid()
export const mutation = z.strictObject({
  operation: z.enum(keys(operations)),
  items: z
    .array(z.strictObject({ ref, flag: courseCategory.optional(), rank: z.int().min(1).max(3).optional() }))
    .min(1)
    .max(12),
  waitlist: z.boolean().optional().describe('选课候补，默认否'),
  start: hm.optional(),
  end: hm.optional(),
  members: z
    .array(z.string().regex(/^\d{5,16}$/))
    .max(30)
    .optional()
    .describe('研讨间其他成员学号'),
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
