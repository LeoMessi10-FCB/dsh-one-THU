import type { Page } from 'playwright'
import { applicationMenu, dashboard, follow } from './application-menu.ts'
import { serviceList } from './directory.ts'
import { check, UnverifiedList, ServiceVerification } from './input.ts'
import type { Portal } from './portal.ts'
import type { RecordName, Sheet } from './record-types.ts'

const profiles = {
  plan: '学年 学期 课程类别 课程属性 课组名称 课组 课程号 课号 课程名称 课程名 学分 要求学分 已修学分 完成学分 是否完成 原课程 替代课程 替代课程名称 认定结果',
  exams: '学年 学期 课程 课程名 课程名称 课程号 考试时间 考试日期 考试地点 考场 考试教室 座位号 考试方式',
  todo: '事项名称 事项 待办事项 待办名称 标题 流程名称 业务名称 任务名称 发起时间 到达时间 接收时间 截止时间 办理期限',
  space:
    '场馆 场地 场地名称 教室 地点 校区 楼宇 房间 房间名称 会议室 会议室名称 研讨间 时间 预约日期 预约时间 日期 可约时间 开始时间 结束时间 时间段 时段 容纳人数 最少人数 最多人数 人数限制 容量 剩余名额 可预约人数 预约状态',
  activity:
    '活动名称 讲座名称 讲座题目 讲座主题 题目 主题 课程名称 课程名 辅导科目 工作坊名称 项目名称 论文题目 学期 学年 时间 开始时间 结束时间 讲座时间 活动时间 地点 讲座地点 签到时间 学分 是否通过 认定结果 签到状态 参加状态 预约状态 报名状态 剩余名额',
  race: '学期 学年 项目 项目名称 比赛项目 赛事名称 比赛时间 地点 距离 里程 日期 跑步日期 有效次数 有效里程 有效跑次 是否有效 成绩 是否达标 测试时间 测试地点 报名时间',
  money:
    '学年 学期 年度 收费年度 项目 项目名称 收费项目 费用名称 交费项目 缴费项目 费用类型 收费标准 金额 应缴金额 实缴金额 已缴金额 已交金额 未缴金额 交费日期 缴费时间 交费状态 缴费状态 票据名称 开票日期 开票时间 开票状态 发放时间 发放日期 发放金额 发放状态 资助项目',
  application:
    '项目名称 业务名称 事项名称 申请类型 申请项目 申请时间 提交时间 申请日期 办理时间 受理时间 处理时间 完成时间 办结时间 办理状态 申请状态 处理状态 审核状态 审批状态 审核结果 进度 当前环节 当前节点 起始时间 截止时间 截止日期 学年 学期',
  repair:
    '维修类型 报修类型 报修项目 服务类型 维修项目 报修时间 报修日期 受理时间 完成时间 完工时间 工单状态 报修状态 维修状态 处理状态',
  visit:
    '访问日期 来访日期 预约日期 入校时间 离校时间 到访时间 来访时间 申请日期 提交时间 申请时间 人数 预约状态 审核状态 审批状态',
  food: '餐厅 餐厅名称 食堂 食堂名称 楼层 窗口 餐次 营业时间 开放时间 供应时间 菜品 菜品名称 价格 地点',
  clinic: '科室 科室名称 门诊科室 诊室 号别 日期 排班日期 出诊日期 出诊时间 时段 剩余号源 余号 可约数',
  research:
    '项目名称 课题名称 项目编号 项目类型 研究方向 实验室 仪器名称 设备名称 设备类型 所属单位 课程名称 培训名称 培训时间 开放时间 可用数量 资源类型 可用额度 是否通过 培训状态 认定状态 名额 剩余名额',
  job: '单位名称 单位 招聘单位 公司名称 职位名称 岗位 岗位名称 标题 招聘会名称 宣讲会名称 宣讲时间 举办时间 举办地点 地点 场地 工作地点 招聘人数 发布时间 截止日期',
  checkout:
    '离校环节 办理项目 办理事项 办理单位 离校手续 项目名称 办理状态 是否办理 完成情况 办理时间 寄送日期 转递时间 转递状态 邮寄状态',
  loans:
    '书名 题名 书刊名 题名与责任者 馆藏地 借阅日期 借出日期 借阅时间 应还日期 应还时间 到期日期 到期时间 续借次数 可否续借 是否可续借 续借状态 不可续借原因',
  requests:
    '书名 题名 书刊名 馆藏地 取书地点 取书馆 预约日期 请求日期 到书日期 保留截止日期 取书截止日期 预约状态 请求状态',
}
type Profile = keyof typeof profiles
const routes: Partial<Record<RecordName, Profile>> = {
  教学计划完成情况: 'plan',
  课程替代: 'plan',
  缓考申请: 'exams',
  开放交流时间: 'space',
  门户待办: 'todo',
  当前借阅: 'loans',
  预约到书: 'requests',
  文素讲座: 'activity',
  文素学分: 'activity',
  文素论文: 'activity',
  教学楼研讨间预约: 'space',
  胜因院22号预约: 'space',
  会议室预定: 'space',
  小班辅导: 'activity',
  工作坊: 'activity',
  咨询预约: 'space',
  阳光长跑: 'race',
  体质测试: 'race',
  马杯体育竞赛系统: 'race',
  交费信息: 'money',
  学费发票: 'money',
  助学金查询: 'money',
  收费标准: 'money',
  亲友来访人员报备: 'visit',
  临时来访报备: 'visit',
  网上报修: 'repair',
  餐饮服务: 'food',
  门诊排班: 'clinic',
  SRT: 'research',
  算力平台: 'research',
  实验室安全管理: 'research',
  仪器共享服务平台: 'research',
  境外短期研修信息: 'research',
  海外项目: 'research',
  招聘信息: 'job',
  离校办理: 'checkout',
  查询档案去向: 'checkout',
}
export const entryNames: Partial<Record<RecordName, string>> = {
  文素讲座: '文化素质课已听讲座',
  文素学分: '文化素质课申请查询',
  文素论文: '文化素质课论文查询',
  小班辅导: '学习发展中心小班辅导预约',
  工作坊: '学习发展中心工作坊预约',
  咨询预约: '学习发展中心咨询预约与反馈',
  阳光长跑: '阳光长跑成绩查询',
  学费发票: '学费、住宿费电子发票下载',
  调宿申请: '国内学生住宿申请及调整',
  门诊排班: '网上挂号',
  毕业及学位申请: '毕业及学位申请（主修专业）',
  学生申诉: '学生申诉申请材料提交',
  在读证明进度: '定向生办理在读证明申请',
  成绩单申请进度: '定向生办理成绩单、排名证明申请',
  海外项目: '学生海外学习短期项目申请',
  招聘信息: '就业信息(招聘信息)',
}
export function pageTarget(name: RecordName) {
  const label = entryNames[name] ?? name
  return serviceList().find((entry) => entry.name === label)
}
function allowed(url: URL) {
  return (
    (url.protocol === 'https:' || url.origin === 'http://zhjw.cic.tsinghua.edu.cn') &&
    !url.port &&
    !url.username &&
    !url.password &&
    url.hostname.endsWith('.tsinghua.edu.cn') &&
    url.hostname !== 'id.tsinghua.edu.cn'
  )
}
// Only a known information tab, never a form button or a row's action.
const sections: Partial<Record<RecordName, string[]>> = {
  当前借阅: ['当前借阅', '在借图书', '借阅列表'],
  预约到书: ['预约到书', '我的预约', '预约记录'],
  网上报修: ['我的报修', '报修记录'],
  亲友来访人员报备: ['我的报备', '报备记录'],
  临时来访报备: ['我的报备', '报备记录'],
  离校办理: ['离校清单', '办理进度'],
  调宿申请: ['我的申请', '申请记录'],
  教学楼研讨间预约: ['场地列表', '空闲查询'],
  会议室预定: ['会议室列表'],
  招聘信息: ['招聘会信息', '宣讲会列表'],
}
async function selectList(page: Page, name: RecordName, signal: AbortSignal) {
  const labels = sections[name]
  if (!labels) return
  const url = new URL(page.url())
  if (
    !allowed(url) ||
    ((name === '当前借阅' || name === '预约到书') && url.hostname !== 'discover.lib.tsinghua.edu.cn')
  )
    return
  const target = page
    .locator('[role=tab]:visible,.el-tabs__item:visible,.ant-tabs-tab:visible')
    .filter({ hasText: new RegExp('^\\s*(?:' + labels.join('|') + ')\\s*$') })
  await target
    .first()
    .waitFor({ timeout: 1500, signal })
    .catch((e) => {
      if (e.name !== 'TimeoutError') throw e
    })
  signal.throwIfAborted()
  if ((await target.count()) !== 1 || new URL(page.url()).origin !== url.origin) return
  if (
    await target.evaluate(
      (el) =>
        el.getAttribute('aria-selected') !== 'true' &&
        !el.matches('.is-active,.active,.ant-tabs-tab-active') &&
        !el.closest('form,a,button[type=submit]') &&
        !el.querySelector('a,form,button,input'),
    )
  ) {
    await target.click({ timeout: 2500, signal })
  }
}
async function invoiceList(page: Page, signal: AbortSignal): Promise<Sheet> {
  const rows = await page.evaluate(async () => {
    if (location.origin !== 'https://dzpj.tsinghua.edu.cn') return
    const response = await fetch('/invoiceSys/getList.do', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      body: new URLSearchParams({ page: '1', limit: '20', columnName: 'inv_date', sort: 'desc' }),
    })
    if (!response.ok) return
    const data = await response.json()
    if (
      !Array.isArray(data?.data) ||
      (data.code != null && Number(data.code) !== 0) ||
      (data.data.length === 0 && Number(data.count) !== 0)
    )
      return
    return data.data.slice(0, 20).map((row: Record<string, unknown>) => {
      const date = String(row.inv_date ?? ''),
        amount = String(row.inv_amount ?? ''),
        kind = String(row.inv_typeStr ?? ''),
        item = String(row.financial_item_name ?? row.payment_item_type_name ?? '')
      if (!/^\d{4}[-/]?\d\d[-/]?\d\d/.test(date) || !/^[-+]?\d+(?:\.\d+)?$/.test(amount)) return []
      return [
        date.slice(0, 10),
        ...[item, kind].map((v) =>
          /^[\u4e00-\u9fa5\w（）()、. /-]{1,50}$/.test(v) && !/\d{8}/.test(v) ? v : '',
        ),
        amount,
      ]
    }) as string[][]
  })
  signal.throwIfAborted()
  check(rows && rows.every((row) => row.length === 4), '未能核对电子票据清单，请检查该系统的授权。')
  return {
    source: '校方电子票据 · 近期记录',
    columns: ['开票日期', '项目', '类型', '金额'],
    rows: rows.filter((row) => /学费|住宿费/.test(row[1])),
    note: '仅查最新 20 项电子票据中明确标注学费或住宿费的项目。未下载票据，未列出不表示欠费。',
  }
}
// This function executes inside the destination. Never transport a raw page, a form,
// a hidden column, or a form control value across the browser boundary.
function extract({
  origin,
  fields,
  required,
  todo,
}: {
  origin: string
  fields: string[]
  required: string[]
  todo: boolean
}) {
  if (location.origin !== origin || document.querySelector('input[type=password]')) return
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible'
  const text = (el: Element) => (visible(el) ? (el as HTMLElement).innerText.trim().replace(/\s+/g, ' ') : '')
  const safe = (s: string) =>
    s.length <= 128 &&
    !/(https?:|@|\d{9}|证件|身份证|银行卡|密码|病历|诊断|处方|验证码|[\u202a-\u202e])/i.test(s)
  const tables = document.querySelectorAll('.el-table,.ant-table,table,[role=grid],[role=table]')
  for (const table of Array.from(tables).slice(0, 60)) {
    if (!visible(table)) continue
    const lines = Array.from(table.querySelectorAll('tr,[role=row]')).filter(
      (line) =>
        visible(line) &&
        (line.closest('.el-table,.ant-table') ?? line.closest('table,[role=grid],[role=table]')) === table,
    )
    for (let i = 0; i < Math.min(5, lines.length); i++) {
      const cells = (line: Element) =>
        Array.from(
          line.querySelectorAll(
            ':scope > th,:scope > td,:scope > [role=cell],:scope > [role=columnheader],:scope > [role=gridcell]',
          ),
        )
      const header = cells(lines[i]).map((cell) => text(cell).replace(/\s/g, ''))
      const indices = header.flatMap((label, n) => (fields.includes(label) ? [n] : []))
      const columns = indices.map((n) => header[n])
      if (new Set(columns).size < 2 || !columns.some((c) => required.includes(c))) continue
      const rows: string[][] = []
      let incomplete = false
      for (const line of lines.slice(i + 1, i + 501)) {
        const values = cells(line)
        if (
          values.length !== header.length ||
          values.some((cell) => cell.hasAttribute('rowspan') && cell.getAttribute('rowspan') !== '1')
        ) {
          incomplete = true
          continue
        }
        const row = indices.map((n) => {
          const c = values[n]
          if (c.querySelector('input,textarea,select,button,form')) return ''
          const s = text(c)
          if (!safe(s)) {
            incomplete = true
            return ''
          }
          return s
        })
        if (
          row.some((v, k) => v && required.includes(columns[k])) &&
          row.some((v, k) => v && v !== columns[k])
        )
          rows.push(row)
      }
      if (rows.length) return { columns, rows, incomplete }
    }
  }
  if (todo) {
    for (const label of Array.from(document.querySelectorAll('h2,h3,h4,.panel-title,.title,.tab-title'))) {
      if (!/^(我的)?待办(事项|任务)?$/.test(text(label))) continue
      const rows = Array.from(label.closest('section,.panel,.card,.box')?.querySelectorAll('li a') ?? [])
        .map(text)
        .filter((t) => t && safe(t) && !/^更多/.test(t))
        .slice(0, 50)
        .map((t) => [t])
      if (rows.length) return { columns: ['待办事项'], rows, incomplete: true }
    }
  }
}
export async function visibleSheet(
  page: Page,
  name: RecordName,
  signal: AbortSignal,
  timeout: number,
): Promise<Sheet> {
  const kind = routes[name] ?? 'application'
  const specific: Partial<Record<Profile, string>> = {
    loans:
      '借阅日期 借出日期 借阅时间 应还日期 应还时间 到期日期 到期时间 续借次数 可否续借 是否可续借 续借状态 不可续借原因',
    requests: '取书地点 取书馆 预约日期 请求日期 到书日期 保留截止日期 取书截止日期 预约状态 请求状态',
    clinic: '门诊科室 排班日期 出诊日期 出诊时间 剩余号源 余号 可约数',
    money:
      '收费标准 收费项目 费用名称 交费项目 缴费项目 费用类型 金额 应缴金额 实缴金额 已缴金额 已交金额 未缴金额 交费日期 缴费时间 交费状态 缴费状态 票据名称 开票日期 开票时间 开票状态 发放时间 发放日期 发放金额 发放状态 资助项目',
    space:
      '场馆 场地 场地名称 教室 房间 房间名称 会议室 会议室名称 研讨间 预约日期 预约时间 可约时间 预约状态 剩余名额',
    todo: '事项名称 事项 待办事项 待办名称 标题 流程名称 业务名称 任务名称',
    plan: '课组名称 课组 课程号 课号 课程名称 课程名 要求学分 已修学分 完成学分 是否完成 原课程 替代课程 替代课程名称 认定结果',
  }
  const required = (specific[kind] ?? profiles[kind]).split(' ')
  const fields = [
    ...profiles[kind].split(' '),
    ...(['clinic', 'loans', 'requests'].includes(kind)
      ? []
      : [
          '状态',
          '日期',
          '时间',
          '类型',
          '名称',
          '截止时间',
          '截止日期',
          '开始时间',
          '结束时间',
          '申请状态',
          '提交时间',
          '审核状态',
        ]),
  ]
  const end = Date.now() + Math.min(7500, timeout)
  await page.waitForLoadState('domcontentloaded', { timeout, signal })
  await selectList(page, name, signal)
  do {
    signal.throwIfAborted()
    const url = new URL(page.url())
    if (
      name === '学费发票' &&
      url.origin === 'https://dzpj.tsinghua.edu.cn' &&
      !(await page.locator('input[type=password]').count())
    )
      return invoiceList(page, signal)
    if (
      allowed(url) &&
      (!['loans', 'requests'].includes(kind) || url.hostname === 'discover.lib.tsinghua.edu.cn')
    ) {
      for (const frame of page.frames().slice(0, 10)) {
        const frameURL = new URL(frame.url(), url)
        if (!allowed(frameURL) || frameURL.origin !== url.origin) continue
        const data = await frame
          .evaluate(extract, { origin: url.origin, fields, required, todo: kind === 'todo' })
          .catch((e) => {
            if (!/context was destroyed|detached/i.test(String(e))) throw e
          })
        if (data && new URL(page.url()).origin === url.origin) {
          return {
            source: name + ' · ' + url.hostname,
            incompleteSources: data.incomplete ? [name] : undefined,
            columns: data.columns,
            rows: data.rows,
            note:
              '仅当前可见列表，可能有分页。' +
              (data.incomplete ? '部分行或字段未展示。' : '') +
              (kind === 'loans'
                ? '续借资格仅以明确标记为准。'
                : kind === 'space'
                  ? '空闲与本人资格须分别核对。'
                  : kind === 'money'
                    ? '未列出不代表欠缴或未到账。'
                    : '未提交或变更业务。'),
          }
        }
      }
    }
    await page.waitForTimeout(300)
  } while (Date.now() < end)
  const url = new URL(page.url())
  if (url.hostname === 'id.tsinghua.edu.cn' || (await page.locator('input[type=password]:visible').count()))
    throw new ServiceVerification(name + '需要单独验证，请在办事导航打开对应校方入口。')
  throw new UnverifiedList(name + '未显示可核对的列表，可能需要选择条件或另行授权。不能据此判断没有记录。')
}
export async function readService(portal: Portal, name: RecordName, signal: AbortSignal) {
  return portal.readWindow(signal, async (page, timeout) => {
    const library = name === '当前借阅' || name === '预约到书'
    const response = await page.goto(
      library ? 'https://discover.lib.tsinghua.edu.cn/ulink/hs/redirect/zh' : dashboard,
      { waitUntil: 'domcontentloaded', timeout },
    )
    check(response?.ok(), '校方入口暂不可用，请稍后重试。')
    if (library || name === '门户待办') return visibleSheet(page, name, signal, timeout)
    const target = pageTarget(name)
    check(target, '未找到匹配的校方事项。')
    const entries = await applicationMenu(page, signal, Math.min(12000, timeout))
    check(
      entries.filter((e) => e.name === target.name && e.category === target.category).length === 1,
      '当前身份未显示唯一的「' + target.name + '」入口。',
    )
    const opened = new Set<Page>()
    const track = (child: Page) => {
      opened.add(child)
    }
    page.on('popup', track)
    try {
      const dest = await follow(page, target, signal, Math.min(10000, timeout))
      if (dest !== page) opened.add(dest)
      return await visibleSheet(dest, name, signal, timeout)
    } finally {
      page.off('popup', track)
      await Promise.all(Array.from(opened, (child) => child.close().catch(() => {})))
    }
  })
}
