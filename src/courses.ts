import { chromium, type Browser, type Page } from 'playwright'
import { fileURLToPath } from 'node:url'
import type { Course, Op, Result, Row } from './shared.ts'
import { flags, rankName, semester as currentSemester } from './shared.ts'
import { check, Notice, type Query, type Settings, type Choice } from './input.ts'

const origin = 'https://zhjwxk.cic.tsinghua.edu.cn'
const bridge = origin + '/__one_thu__'
const endpoints = ['/xkBks.vxkBksXkbBs.do', '/xkBks.vxkBksJxjhBs.do']

/** Share a temporary cookie jar with the login window. Never inject into SSO. */
export async function installPage(page: Page) {
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (req.url() === bridge && req.isNavigationRequest()) {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>清华校园 · 教务连接</title><p>请保留此页，返回 DeepSeek Harness 操作。</p>',
      })
    }
    if (url.origin !== origin || !endpoints.includes(url.pathname) || req.resourceType() !== 'fetch')
      return route.abort()
    return route.continue()
  })
  await page.goto(bridge)
  await page.addScriptTag({ path: fileURLToPath(new URL('./adapters/courses.js', import.meta.url)) })
  await page.evaluate(() => {
    const nx = (window as any).NX
    Object.assign(nx.state, { BASE: location.origin, isZhjwxk: true })
    const get = nx.fetchPage
    nx.fetchPage = async (url: string, options: RequestInit) => {
      const html = await get(url, options)
      if (nx.isSsoLoginHtml(html) || nx.isXkDeadHtml(html)) throw Error('session')
      if (new URL(url).searchParams.get('m') === 'yxSearchTab') {
        const doc = new DOMParser().parseFromString(html, 'text/html')
        const term = doc.querySelector<HTMLInputElement>('input[name="p_xnxq"]')?.value
        if (term && term !== nx.state.SEM) throw Error('semester')
        const count = doc.querySelectorAll('tr.trr2').length
        if (count || (doc.querySelector('input[name="token"]') && /已选|暂无|没有记录/.test(html)))
          nx.seenRows = count
      }
      return html
    }
    // NextTHUxk may make a second POST for a waitlist. Permit it only on opt-in.
    const fetch = window.fetch.bind(window)
    window.fetch = (url, init = {}) => {
      if (init.method === 'POST') {
        const form = new URLSearchParams(String(init.body))
        if (form.get('p_xnxq') !== nx.state.SEM || !nx.permitted?.includes(form.get('m'))) {
          nx.blocked = true
          throw Error('not approved')
        }
        nx.permitted = nx.permitted.filter((m: string) => m !== form.get('m'))
      }
      return fetch(url, { ...init, redirect: 'error', signal: init.signal ?? AbortSignal.timeout(15000) })
    }
  })
}

export class Courses {
  private browser?: Browser
  private page?: Page
  constructor(private settings: Settings) {}
  get active() {
    return !!this.page && !this.page.isClosed() && this.page.url() === bridge
  }
  async close() {
    const browser = this.browser
    this.page = undefined
    this.browser = undefined
    await browser?.close().catch(() => {})
  }
  private async login(signal: AbortSignal) {
    await this.close()
    const channels =
      this.settings.browser === 'auto' ? ['chrome', 'msedge', 'chromium'] : [this.settings.browser]
    for (const channel of channels) {
      signal.throwIfAborted()
      try {
        this.browser = await chromium.launch({
          channel: channel === 'chromium' ? undefined : channel,
          headless: false,
        })
        break
      } catch {}
    }
    check(this.browser, '找不到可用浏览器，请安装 Chrome 或 Edge。')
    try {
      signal.throwIfAborted()
      const context = await this.browser.newContext({ serviceWorkers: 'block' })
      const worker = await context.newPage()
      await installPage(worker)
      const login = await context.newPage()
      await login.goto(origin + '/xklogin.do', { waitUntil: 'commit', timeout: 30000 })
      await login.bringToFront()
      this.page = worker
      return { message: '请在新窗口登录并进入本科选课系统，保留窗口，回来点「检查连接」。', connected: false }
    } catch {
      await this.close()
      throw new Notice('教务窗口启动失败，请检查校园网、浏览器和选课系统开放情况。')
    }
  }
  private async run<T>(signal: AbortSignal, task: (page: Page) => Promise<T>) {
    check(this.active && this.page, '请先点击「登录教务」，在新窗口完成认证并进入选课系统。')
    const stop = () => {
      void this.close()
    }
    signal.throwIfAborted()
    const timed = AbortSignal.any([signal, AbortSignal.timeout(this.settings.queryTimeoutMs)])
    timed.addEventListener('abort', stop, { once: true })
    try {
      return await task(this.page)
    } finally {
      timed.removeEventListener('abort', stop)
    }
  }
  async query(q: Query, signal: AbortSignal): Promise<Result> {
    if (q.action === 'login') return this.login(signal)
    if (q.action === 'status' && !this.active) return { connected: false, message: '未连接教务，请先登录。' }
    if (q.action === 'status' && !q.semester) q = { ...q, semester: currentSemester() }
    check(q.semester, '请选择学期。')
    if (q.action === 'search') check(q.keyword, '请填写课程名称、课号或教师。')
    return this.run(signal, async (page) => {
      const data: { rows: Course[]; pages?: number } | null = await page.evaluate(async (q) => {
        const nx = (window as any).NX
        nx.state.SEM = q.semester
        const search = q.action === 'search'
        let rows, pages
        if (search) {
          const found = await nx._serverSearchRaw({
            [q.by ?? 'kcm']: q.keyword,
            onlyAvailable: q.available,
            page: q.page,
          })
          if (!['ok', 'empty'].includes(found.pageKind)) return null
          rows = found.rows
          pages = found.totalPages
        } else {
          nx.seenRows = -1
          rows = await nx.fetchSelectedCourses({ authoritativeOnly: true })
          if (nx.seenRows !== rows.length) return null
        }
        return {
          pages,
          rows: rows.map((r: any) => ({
            code: r.code,
            seq: r.seq,
            name: r.name,
            teacher: r.teacher,
            time: r.time,
            credits: r.credits,
            spans: nx.scheduleRanges(r),
            flag: nx.baseFlag({ ...r, attr: r.typeLabel || r.attr }),
            ...(search
              ? { remaining: r.remaining, capacity: r.capacity }
              : { zy: r.zy, locked: r.withdrawLocked }),
          })),
        }
      }, q)
      check(data, '无法识别教务结果，请确认已登录、学期正确且处于选课开放期。')
      if (q.action === 'status') return { connected: true, message: '已连接教务系统。' }
      return {
        connected: true,
        pages: data.pages,
        rows: data.rows.map((course): Row => {
          const { code, seq, name, time, credits, teacher, remaining, capacity, flag, zy, locked } = course
          const actions: Op[] =
            q.action === 'search'
              ? ['enroll']
              : [...(locked ? [] : ['drop' as const]), ...(zy === 0 ? [] : ['rank' as const])]
          return {
            ref: '',
            title: name,
            detail: [code + ' / ' + seq, teacher, credits + ' 学分', time].filter(Boolean).join(' · '),
            info:
              q.action === 'search'
                ? '余量 ' + remaining + ' / ' + capacity
                : [flags[flag], rankName(zy), locked ? '不可退选' : ''].filter(Boolean).join(' · '),
            course,
            actions: /^(?=.*\d)[a-zA-Z0-9]{1,24}$/.test(code) && /^\d{1,5}$/.test(seq) ? actions : [],
          }
        }),
      }
    })
  }

  async change(
    semester: string,
    course: Course,
    operation: Op,
    item: Choice,
    waitlist: boolean,
    signal: AbortSignal,
  ) {
    return this.run(signal, async (page) => {
      const res = await page.evaluate(
        async ({ semester, course, operation, item, waitlist }) => {
          const nx = (window as any).NX
          nx.state.SEM = semester
          nx.state.candidateCourses = []
          nx.blocked = false
          const { code, seq } = course
          const action =
            operation === 'drop'
              ? 'deleteYxk'
              : operation === 'rank'
                ? 'changeZY'
                : { bx: 'saveBxKc', xx: 'saveXxKc', rx: 'saveRxKc', ty: 'saveTyKc' }[item.flag!]
          nx.permitted = [action, ...(waitlist ? ['saveBksKcDl'] : [])]
          try {
            const result =
              operation === 'drop'
                ? await nx.dropCourse(code, seq)
                : operation === 'rank'
                  ? await nx.changeVolunteer(code, seq, item.rank)
                  : await nx.submitCourse(code, seq, item.rank, item.flag)
            return { ok: result.ok === true, blocked: nx.blocked, msg: String(result.msg) }
          } finally {
            nx.permitted = []
          }
        },
        { semester, course, operation, item, waitlist },
      )
      check(!res.blocked, '未授权加入候补，已停止。请核对教务记录。')
      check(
        res.ok,
        /^(时间冲突|课程已满|人数已满|余量不足|已选过|选课失败|重复选课|操作被拒绝|请先|不符合|教务标记)/.test(
          res.msg,
        )
          ? res.msg.split(/[<>{}\r\n]/)[0].slice(0, 60)
          : '教务未明确确认结果',
      )
      return operation === 'rank'
        ? '志愿已调整'
        : operation === 'drop'
          ? '已退选'
          : /候补|队列/.test(res.msg)
            ? '已加入候补'
            : '选课成功'
    })
  }
}
