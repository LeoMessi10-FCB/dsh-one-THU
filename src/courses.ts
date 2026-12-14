import { load } from 'cheerio/slim'
import iconv from 'iconv-lite'
import { check, type Query, type Choice } from './input.ts'
import {
  flags,
  rankName,
  type Course,
  type Flag,
  type Result,
  type Op,
  type Span,
  type Row,
} from './shared.ts'
import type { Portal } from './portal.ts'

const catalog = '/xkBks.vxkBksJxjhBs.do'
const registration = '/xkBks.vxkBksXkbBs.do'
const clock = [
  [480, 575],
  [590, 735],
  [810, 905],
  [920, 1015],
  [1025, 1120],
  [1160, 1305],
]
export function periods(time: string): Span[] {
  const result = new Map<number, Span>()
  for (const m of time.matchAll(/(?:^|[^0-9])([1-7])\s*[-—–]\s*([1-6])\s*[(（][^)）]*[)）]/g)) {
    const [begin, end] = clock[Number(m[2]) - 1]
    result.set(+m[1] * 1440 + begin, { day: +m[1], begin, end })
  }
  for (const m of time.matchAll(
    /(?:周|星期)([一二三四五六日天])\s*(\d{1,2}):(\d{2})\s*[-至–]\s*(\d{1,2}):(\d{2})/g,
  )) {
    const day = '一二三四五六日'.indexOf(m[1]) + 1 || 7
    const begin = +m[2] * 60 + +m[3],
      end = +m[4] * 60 + +m[5]
    if (begin < end && end <= 1440) result.set(day * 1440 + begin, { day, begin, end })
  }
  return [...result.values()]
}
export function encodeSchool(value: string) {
  const bytes = iconv.encode(value, 'gbk')
  check(iconv.decode(bytes, 'gbk') === value, '关键词中含教务系统无法编码的字符。')
  return Array.from(bytes, (b) => '%' + b.toString(16).padStart(2, '0').toUpperCase()).join('')
}
const category = (s: string): Flag =>
  /体育/.test(s) ? 'ty' : /必修/.test(s) ? 'bx' : /限选/.test(s) ? 'xx' : 'rx'
function documentFor(body: string, semester: string) {
  const $ = load(body)
  const term = $('input[name=p_xnxq]').attr('value')
  check(!term || term === semester, '教务返回了其他学期，请重新核对。')
  check(
    !/电子身份服务系统|accessDenied|登录超时|尚未登录|请重新登录/.test(body),
    '教务未连接，请检查统一认证。',
  )
  return $
}
const num = (s: string) => (/^-?\d+$/.test(s) ? Number(s) : undefined)
export function courseList(html: string, semester: string, selected: boolean): Result {
  const $ = documentFor(html, semester)
  const rows: Row[] = []
  const header = $('tr.trr1')
    .first()
    .children('td,th')
    .toArray()
    .map((t) => $(t).text().replace(/\s/g, ''))
  for (const tr of $('tr.trr2').toArray()) {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((c) => $(c).text().replace(/\s+/g, ' ').trim())
    const field = (match: RegExp, fallback: number) => {
      const idx = header.findIndex((h) => match.test(h))
      return cells[idx < 0 ? fallback : idx] || ''
    }
    const input = $(tr).find('input[name=p_del_id]')
    const key = input.attr('value')?.split(';')
    if (key?.[0]) check(key[0] === semester, '课程学期不符，已停止。')
    const code = key?.[1] || field(/^(课程号|课号)$/, selected ? 3 : 1)
    const seq = key?.[2] || field(/课序/, selected ? 5 : 2)
    const name = field(/课程名|^课名$/, selected ? 4 : 3)
    check(
      /^(?=.*\d)[0-9a-zA-Z]{1,24}$/.test(code) && /^\d{1,5}$/.test(seq) && name && name !== code,
      '无法确认课程号、课序或名称，请核对教务页面。',
    )
    const time = field(/上课时间|时间地点/, selected ? 6 : 10)
    const teacher = field(/教师/, selected ? 7 : 5)
    const credits = Number.parseFloat(field(/学分/, selected ? 8 : 4)) || 0
    const flag = category(
      selected ? cells[1] || '体育' : field(/课程属性|课程类别/, 11) + ' ' + (cells[0] || ''),
    )
    const course: Course = { code, seq, name, teacher, credits, time, flag, spans: periods(time) }
    const actions: Op[] = []
    let info: string
    if (selected) {
      const rank = field(/志愿/, 2)
      const n = rank.match(/第\s*([一二三123])\s*志愿/)?.[1]
      course.zy = /优先/.test(rank) ? 0 : n ? Number(n) || ' 一二三'.indexOf(n) : null
      course.locked = !key || input.is('[disabled]') || /不可退/.test(cells[0])
      if (!course.locked) actions.push('drop')
      if (course.zy) actions.push('rank')
      info = [flags[flag], rankName(course.zy), course.locked ? '不可退选' : ''].filter(Boolean).join(' · ')
    } else {
      course.capacity = num(field(/本科.*容量|^容量$/, 6))
      course.remaining = num(field(/本科.*余量|^余量$/, 7))
      info = '余量 ' + (course.remaining ?? '待核对') + ' / ' + (course.capacity ?? '待核对')
      actions.push('enroll')
    }
    rows.push({
      ref: '',
      title: name,
      detail: [code + ' / ' + seq, teacher, credits + ' 学分', time].filter(Boolean).join(' · '),
      info,
      course,
      actions,
    })
  }
  const empty = /暂无记录|没有记录|共\s*0\s*条|没有符合|无匹配|未查到|暂无已选/.test($.root().text())
  check(
    rows.length ||
      empty ||
      (selected && $('input[name=token]').length && /已选课程/.test(html) && header.length > 0),
    '未能识别教务列表，请核对学期、连接和开放时间。',
  )
  return { rows, connected: true, pages: Number(html.match(/共\s*(\d+)\s*页/)?.[1]) || undefined }
}

const enrollFields = {
  bx: ['saveBxKc', 'p_bxk_id', 'p_bxk_xkzy'],
  xx: ['saveXxKc', 'p_xxk_id', 'p_xxk_xkzy'],
  rx: ['saveRxKc', 'p_rx_id', 'p_rx_xkzy'],
  ty: ['saveTyKc', 'p_rxTy_id', 'p_rxTy_xkzy'],
}
const mineUrl = (sem: string) => registration + '?m=yxSearchTab&tokenPriFlag=yx&p_xnxq=' + sem
export class Courses {
  constructor(readonly portal: Portal) {}
  async close() {
    await this.portal.close()
  }
  async query(q: Query, s: AbortSignal): Promise<Result> {
    check(q.semester, '请选择学期。')
    let url = mineUrl(q.semester)
    if (q.action === 'search') {
      check(q.keyword, '请填写课程名称、课号或教师。')
      const key = { kcm: 'p_kcm', teacher: 'p_zjjsxm', kch: 'p_kch' }[q.by ?? 'kcm']
      const filter = ['p_kch', 'p_kcm', 'p_zjjsxm'].map(
        (name) => name + '=' + (name === key ? encodeSchool(q.keyword!) : ''),
      )
      url =
        catalog +
        '?m=kkxxSearch&p_xnxq=' +
        q.semester +
        '&' +
        filter.join('&') +
        '&p_bkskyl_ig=' +
        (q.available ? '0' : '') +
        '&page=' +
        (q.page ?? 1)
    }
    const data = await this.portal.text('course', url, s, { gbk: true })
    return courseList(data, q.semester, q.action !== 'search')
  }
  async change(sem: string, c: Course, op: Op, item: Choice, waitlist: boolean, s: AbortSignal) {
    const id = [sem, c.code, c.seq, ''].join(';')
    let before = mineUrl(sem)
    const form: Record<string, string> = { p_xnxq: sem, page: '', tokenPriFlag: 'yx' }
    if (op === 'enroll') {
      check(item.flag && item.rank, '请选择类别与志愿。')
      const [m, target, priority] = enrollFields[item.flag]
      before = registration + '?m=' + item.flag + 'Search&tokenPriFlag=' + item.flag + '&p_xnxq=' + sem
      Object.assign(form, { m, tokenPriFlag: item.flag, [target]: id, [priority]: String(item.rank) })
      if (item.flag === 'rx') {
        Object.assign(form, { is_zyrxk: '1', p_rxklxm: '' })
        before += '&is_zyrxk=1'
      }
      if (item.flag === 'ty') form.rxTyType = ''
    } else if (op === 'drop')
      Object.assign(form, { m: 'deleteYxk', p_del_id: id, tk: '', jhzy_kch: '', jhzy_kxh: '', jhzy_zy: '' })
    else {
      check(op === 'rank' && item.rank, '无效的志愿操作。')
      Object.assign(form, {
        m: 'changeZY',
        tk: '',
        jhzy_kch: c.code,
        jhzy_kxh: c.seq,
        jhzy_zy: String(item.rank),
      })
    }
    const post = async (page: string, fields: Record<string, string>) => {
      const $ = documentFor(page, sem)
      const token = $('input[name=token]').first().attr('value')
      check(token, '未读取到有效的教务表单。')
      if (fields.m === 'deleteYxk')
        check(
          $('input[name=p_del_id]:not([disabled])')
            .toArray()
            .some((x) => $(x).attr('value') === id),
          '当前课程不能退选。',
        )
      return this.portal.text('course', registration, s, { form: { ...fields, token }, gbk: true })
    }
    const page = await this.portal.text('course', before, s, { gbk: true })
    let receipt = await post(page, form)
    if (op === 'enroll' && receipt.includes('是否排队') && receipt.includes('saveBksKcDl')) {
      check(waitlist, '未授权候补，已停止。')
      receipt = await post(receipt, { ...form, m: 'saveBksKcDl' })
    }
    const msg =
      receipt.match(/(?:showMsg|alert)\s*\(\s*["']([^"'\n]+)["']/)?.[1] ?? load(receipt).root().text().trim()
    check(
      !/失败|冲突|不允许|未成功|拒绝|不能|不符合|无效|已满|不足|过期/.test(msg),
      '教务未接受操作，请核对课程状态和学校提示。',
    )
    if (op === 'rank') {
      const updated = await this.query({ area: 'course', action: 'mine', semester: sem }, s)
      check(
        updated.rows?.some(
          (r) =>
            r.course?.code === c.code && Number(r.course.seq) === Number(c.seq) && r.course.zy === item.rank,
        ),
        '志愿回查未确认。',
      )
      return '志愿已调整'
    }
    if (op === 'enroll' && waitlist && /^(?:加入队列成功|已加入候补队列)[。！!]*$/.test(msg))
      return '已加入候补'
    check(
      (op === 'drop' ? /^(?:该课程)?(?:退选|退课|删除)成功[。！!]*$/ : /^选课成功[。！!]*$/).test(msg),
      '教务没有返回明确的成功回执，请先核对已选课程。',
    )
    return op === 'drop' ? '已退选' : '选课成功'
  }
}
