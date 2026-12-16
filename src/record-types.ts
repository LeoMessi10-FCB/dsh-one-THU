import type { Coverage } from './shared.ts'
// Public vocabulary shared by the sidebar and chat. No per-user results in UI storage.
export const recordGroups = {
  培养方案: [
    '学分进度',
    '未完成课组',
    '方案课程',
    '个人培养方案',
    '学期计划',
    '教学计划完成情况',
    '课程替代',
  ],
  考试与成绩: ['考试安排', '全部成绩', '缓考申请', '开放交流时间'],
  学习与待办: ['倒计时', '门户待办', '作业详情', '课程讨论', '文素讲座', '文素学分', '文素论文'],
  图书与空间: [
    '馆藏检索',
    '当前借阅',
    '预约到书',
    '宿舍公共空间',
    '我的空间预约',
    '教学楼研讨间预约',
    '胜因院22号预约',
    '会议室预定',
    '小班辅导',
    '工作坊',
    '咨询预约',
  ],
  体育: ['体测成绩', '阳光长跑', '体质测试', '马杯体育竞赛系统'],
  财务与资助: ['交费信息', '学费发票', '助学金查询', '收费标准', '奖励资助申请', '国际本科生奖学金'],
  生活服务: ['亲友来访人员报备', '临时来访报备', '网上报修', '住宿服务', '调宿申请', '餐饮服务', '门诊排班'],
  学籍与申请: [
    '转专业申请',
    '免试推研',
    '二学位辅修申请',
    '申请辅修学位',
    '毕业及学位申请',
    '本科生申请休学',
    '学生申诉',
    '在读证明进度',
    '成绩单申请进度',
    '公派境外修读课程认定',
  ],
  科研与交流: ['SRT', '算力平台', '实验室安全管理', '仪器共享服务平台', '境外短期研修信息', '海外项目'],
  就业与离校: ['招聘信息', '就业手续办理', '离校办理', '查询档案去向'],
} as const
export const recordNames = Object.values(recordGroups).flat()
export type RecordName = (typeof recordNames)[number]
export const dedicatedReads = new Set<RecordName>([
  '学分进度',
  '未完成课组',
  '方案课程',
  '个人培养方案',
  '学期计划',
  '考试安排',
  '全部成绩',
  '倒计时',
  '作业详情',
  '课程讨论',
  '体测成绩',
  '宿舍公共空间',
  '我的空间预约',
  '馆藏检索',
  '学费发票',
  '招聘信息',
  '当前借阅',
  '文素讲座',
  '门户待办',
  'SRT',
])
export type Sheet = Coverage & {
  source: string
  columns: string[]
  rows: string[][]
  note: string
  summary?: Record<string, string | number>
}
export type RecordPage = Sheet & {
  name: RecordName
  page: number
  next?: number
  matches: number
  observedAt: string
}
export type RecordRequest = {
  topic: 'records'
  keyword: string
  filter?: string
  page?: number
  semester?: string
  courseId?: string
  date?: string
}
export const requiresCourse = (name: string) => name === '作业详情' || name === '课程讨论'
export const recordAliases: Record<string, RecordName> = {
  培养方案: '学分进度',
  培养方案完成情况: '学分进度',
  毕业进度: '学分进度',
  学分缺口: '未完成课组',
  课组完成情况: '学分进度',
  培养方案及计划: '个人培养方案',
  考试: '考试安排',
  成绩: '全部成绩',
  待办: '门户待办',
  借阅: '当前借阅',
  馆藏: '馆藏检索',
  体测: '体测成绩',
  访客: '亲友来访人员报备',
  报修: '网上报修',
  学费: '交费信息',
  发票: '学费发票',
  讲座: '文素讲座',
  离校: '离校办理',
}
