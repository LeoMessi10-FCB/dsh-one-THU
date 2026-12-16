import { publicPage } from './catalog.ts'
import { day, clockSchema, UnverifiedList, message } from './input.ts'
import { publicViews, type ServiceName, type Sheet } from './record-types.ts'

const clean = (value: string) => {
  const text = value.trim().replace(/\s+/g, ' ')
  return text.length <= 240 &&
    !/https?:|@|\d{9}|1[3-9]\d[ -]?\d{4}[ -]?\d{4}|微信|电话|[\u202a-\u202e\u2066-\u2069]/i.test(text)
    ? text
    : ''
}
function sheet(
  name: ServiceName,
  source: string,
  columns: string[],
  rows: string[][],
  skipped: number,
): Sheet {
  if (!rows.length) throw new UnverifiedList(source + '未显示可核实的内容，不能认定没有记录。')
  return {
    source,
    columns,
    rows,
    note: publicViews[name]! + (skipped ? '个别条目缺少可核实的字段，已略过。' : ''),
    incompleteSources: skipped ? [name] : undefined,
  }
}
async function dining(signal: AbortSignal) {
  const source = '清华大学 · 食堂常规营业时间'
  const $ = await publicPage(
    'https://www.tsinghua.edu.cn/en/Campus/Student_Life/Housing___Dining.htm',
    signal,
    source,
  )
  const rows: string[][] = []
  let skipped = 0
  $('br').replaceWith('\n')
  for (const tr of $('table tr').toArray()) {
    const cells = $(tr).children('td')
    if (cells.length !== 2) continue
    const names = cells
      .first()
      .children('p')
      .toArray()
      .map((p) =>
        $(p)
          .text()
          .match(/[\u4e00-\u9fff][\u4e00-\u9fff（）\s]*/)?.[0]
          .replace(/\s/g, ''),
      )
      .filter(Boolean)
    for (const p of cells.last().children('p').toArray()) {
      const lines = $(p)
        .text()
        .normalize('NFKC')
        .trim()
        .split(/\n+/)
        .map((s) => s.trim())
        .filter(Boolean)
      const floor = /^(\d)(?:st|nd|rd|th)\s+floor\s*:/i.exec(lines[0] ?? '')
      if (floor) lines.shift()
      const times: string[] = []
      for (const line of lines) {
        const match = /^(\d{1,2}:\d\d)\s*[—–~-]\s*(\d{1,2}:\d\d)$/.exec(line)
        if (!match) continue
        const [start, end] = match.slice(1).map((t) => t.padStart(5, '0'))
        if (clockSchema.safeParse(start).success && clockSchema.safeParse(end).success && start < end)
          times.push(start + '–' + end)
      }
      if (!names.length || !times.length || times.length !== lines.length) {
        skipped++
        continue
      }
      for (const name of names)
        if (name && name.length <= 40) rows.push([name, floor ? floor[1] + '层' : '', times.join('、')])
    }
  }
  return sheet('餐饮服务', source, ['餐厅', '楼层', '常规时段'], rows, skipped)
}
async function clinics(signal: AbortSignal): Promise<Sheet> {
  const source = '清华大学医院 · 公开专家门诊'
  const pages = await Promise.allSettled(
    ['ynzj', 'wyzj'].map((id) =>
      publicPage('https://xyy.tsinghua.edu.cn/zjmz/' + id + '.htm', signal, source),
    ),
  )
  signal.throwIfAborted()
  const rows: string[][] = [],
    failures: string[] = []
  let skipped = 0
  let needsNotice = false
  for (const [i, result] of pages.entries()) {
    const group = i ? '外院专家' : '院内专家'
    if (result.status === 'rejected') {
      failures.push(group + '读取失败。' + message(result.reason))
      continue
    }
    const $ = result.value
    const before = rows.length
    for (const card of $('.zjnry .left .con').toArray()) {
      const fields = $(card)
        .children('p')
        .toArray()
        .map((e) => clean($(e).text()).replace(/\s/g, ''))
      const get = (label: string) =>
        fields
          .find((f) => f.startsWith(label + '：') || f.startsWith(label + ':'))
          ?.slice(label.length + 1) ?? ''
      const time = get('门诊时间'),
        place = get('地点'),
        specialty = get('特长')
      if (!time || !specialty || !/周|星期|上午|下午|全天|预约|暂停|停诊|通知/.test(time)) {
        skipped++
        continue
      }
      if (!place || /通知/.test(time)) needsNotice = true
      rows.push([group, specialty, time, place])
    }
    if (before === rows.length) failures.push(group + '未显示可核实的排班。')
  }
  if (!rows.length) throw new UnverifiedList(failures.join('') || '未读取门诊排班。')
  const out = sheet('门诊排班', source, ['类别', '专长', '门诊时间', '地点'], rows, skipped)
  if (needsNotice) failures.push('部分地点未能核实或出诊时间另见通知，请先向校医院确认。')
  if (failures.length) {
    out.incompleteSources = ['门诊排班']
    out.note += failures.join('')
  }
  return out
}
async function tutoring(signal: AbortSignal) {
  const source = '学习发展中心 · 小班辅导蹭课课表'
  const $ = await publicPage(
    'https://tutor.learning.tsinghua.edu.cn/web/index.php/lectures/index',
    signal,
    source,
  )
  const rows: string[][] = []
  let skipped = 0
  // Only the public timetable, never the application form or the teacher's free-form contact notes.
  for (const table of $('#tab_appoint table').toArray()) {
    const header = $(table)
      .children('thead')
      .find('th')
      .toArray()
      .map((th) => $(th).text().trim())
    if (header.slice(0, 3).join('/') !== '科目/时间/地点') continue
    for (const tr of $(table).children('tbody').children('tr').toArray()) {
      const cells = $(tr).children('td')
      // The school inserts one full-width detail block with personal contact notes per lecture.
      if (cells.length === 1 && cells.first().is('td[colspan]') && cells.find('table').length) continue
      if (cells.length < 3) {
        skipped++
        continue
      }
      const [subject, interval, place] = cells
        .slice(0, 3)
        .toArray()
        .map((c) => clean($(c).text()))
      const times = Array.from(
        interval.matchAll(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}:\d\d)/g),
        (m) => [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-') + ' ' + m[4].padStart(5, '0'),
      )
      if (
        !subject ||
        !place ||
        !/^\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d\d\s*[-–—至]\s*\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d\d$/.test(
          interval,
        ) ||
        times.length !== 2 ||
        times[0] >= times[1] ||
        times.some(
          (t) => !day.safeParse(t.slice(0, 10)).success || !clockSchema.safeParse(t.slice(11)).success,
        )
      ) {
        skipped++
        continue
      }
      rows.push([subject, ...times, place])
    }
  }
  return sheet('小班辅导', source, ['科目', '开始', '结束', '地点'], rows, skipped)
}
async function workshops(signal: AbortSignal) {
  const source = '学习发展中心 · 工作坊主题'
  const $ = await publicPage(
    'https://workshop.learning.tsinghua.edu.cn/web/index.php/topics/index',
    signal,
    source,
  )
  const rows: string[][] = []
  let skipped = 0
  for (const card of $('.conBody .topic_tag').toArray()) {
    const title = clean($(card).find('h1,h2,h3,h4,h5').first().text())
    const text = clean($(card).find('p').first().text())
    if (!title || !text) {
      skipped++
      continue
    }
    rows.push([title, text])
  }
  return sheet('工作坊', source, ['主题', '内容简介'], rows, skipped)
}
async function instruments(signal: AbortSignal) {
  const source = '仪器共享平台 · 开放仪器'
  const $ = await publicPage(
    'https://yqgx.tsinghua.edu.cn/webSite/websiteAction.do?ms=goDevelopEquip',
    signal,
    source,
    'gbk',
  )
  const selection = $('ul.list_num > li.active')
  const spans = selection.find('a.list > span')
  const group = clean(spans.first().text())
  const count = /^(\d+)台$/.exec(spans.last().text().trim())
  if (selection.length !== 1 || !group || !count) throw new UnverifiedList('无法确认当前仪器分类和台数。')
  const rows: string[][] = []
  let missingPlace = 0
  for (const card of $('#middle > .equip').toArray()) {
    const title = clean($(card).find('p > strong').first().text())
    const place = clean(
      $(card)
        .contents()
        .filter((_, n) => n.type === 'text')
        .text(),
    )
    if (!title || !/^地点[:：]/.test(place)) continue
    const location = place.slice(3).trim()
    if (!location) missingPlace++
    rows.push([group, title, location])
  }
  const out = sheet(
    '仪器共享服务平台',
    source,
    ['分类', '仪器名称', '地点'],
    rows,
    rows.length !== Number(count[1]) ? 1 : 0,
  )
  out.note = '仅查首页当前分类「' + group + '」，校方标注 ' + count[1] + ' 台。' + out.note
  if (missingPlace) {
    out.incompleteSources = ['仪器共享服务平台']
    out.note += missingPlace + ' 台未列地点。'
  }
  return out
}
export function publicRecord(name: ServiceName, signal: AbortSignal) {
  switch (name) {
    case '餐饮服务':
      return dining(signal)
    case '门诊排班':
      return clinics(signal)
    case '小班辅导':
      return tutoring(signal)
    case '工作坊':
      return workshops(signal)
    case '仪器共享服务平台':
      return instruments(signal)
    default:
      throw new UnverifiedList('此项目没有公开来源。')
  }
}
