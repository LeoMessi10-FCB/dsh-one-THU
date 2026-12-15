import type { Page, Request } from 'playwright'
import { check, Notice, type Query } from './input.ts'
import { beijing } from './shared.ts'
import { requireUser } from './handoff.ts'

const home = 'https://www.sports.tsinghua.edu.cn/venue/#/home'
const api = new URL('/venue/site/api/', home).href
const scenes = '.list .text'
const slotsPaths = ['reserve/current/page', 'reserve/cross/detail']
const menuChanged = '校方场馆菜单未能展开，请回到体育首页核对运动名称后重查。'
const dayClosed = '学校尚未开放该日期，请选择其他日期。'
const wrongDay = '学校返回的日期与查询不一致，未展示其他日期的时段。'
const wrongScene = '学校返回的场馆与所选场馆不一致，请重新查询。'
const unavailable = '未能读取场馆时段，请在校园窗口查看场馆提示后重查。'
const same = (page: Page) => new URL(page.url()).origin === new URL(home).origin
const onDay = (value: unknown, date: string) => String(value).replaceAll('-', '') === date.replaceAll('-', '')
type Data = Record<string, any>

async function verify(page: Page, s: AbortSignal) {
  s.throwIfAborted()
  if (!same(page) || (await page.getByText('统一身份认证登录', { exact: true }).first().isVisible()))
    return requireUser(page, 'sport')
}

// Only observe requests started by the current navigation. A late response
// from the previous query must not be mistaken for the newly selected day.
async function readData(page: Page, paths: string[], trigger: () => Promise<unknown>, s: AbortSignal) {
  await verify(page, s)
  const own = new Set<Request>()
  const track = (r: Request) => {
    if (paths.some((path) => r.url().split('?')[0] === api + path)) own.add(r)
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([s, controller.signal])
  const error = paths === slotsPaths ? unavailable : '未能读取体育个人中心记录，请在校园窗口检查登录状态。'
  page.on('request', track)
  const pending = page
    .waitForResponse((r) => own.has(r.request()), { timeout: 10500, signal })
    .catch(() => null)
  try {
    await trigger()
    const response = await pending
    await verify(page, s)
    if (response && [401, 403].includes(response.status())) return requireUser(page, 'sport')
    check(response && response.ok(), error)
    const payload = await response.json().catch(() => null)
    check(payload?.code === 0 && !payload.errorCode && payload.data != null, error)
    s.throwIfAborted()
    return payload.data
  } catch (e) {
    s.throwIfAborted()
    if (e instanceof Notice) throw e
    await verify(page, s)
    throw new Notice(error)
  } finally {
    controller.abort()
    page.off('request', track)
  }
}

const names = (page: Page) => page.locator(scenes).filter({ visible: true })
const byName = (page: Page, name: string) => names(page).and(page.getByText(name, { exact: true }))
async function menu(page: Page, s: AbortSignal) {
  s.throwIfAborted()
  if (page.url() !== 'about:blank') await verify(page, s)
  // Hash-only SPA navigation keeps outstanding work alive. If the last
  // court list arrived before its calendar, let that render finish before
  // opening another venue, otherwise two calendars can briefly coexist.
  if (new URL(page.url()).hash.startsWith('#/reserveList')) {
    await page
      .locator('.date-item')
      .first()
      .waitFor({ state: 'attached', timeout: 1500, signal: s })
      .catch(() => {})
    await verify(page, s)
  }
  const personal = new URL(page.url()).hash.startsWith('#/personal')
  if (page.url() !== home) await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 18000 })
  // The personal page has its own identically named header. A hash change
  // completes before the SPA unmounts it. Never click the departing header.
  if (personal) {
    await page
      .getByText('抽签管理', { exact: true })
      .first()
      .waitFor({ state: 'hidden', timeout: 5000, signal: s })
      .catch(() => {})
    await verify(page, s)
  }
  const items = names(page)
  if (!(await items.count())) {
    const entry = page.getByText('场地预约', { exact: true }).filter({ visible: true })
    // Use one auto-waiting locator action. A separate count can observe
    // the short interval between the two headers and reject a valid page.
    await entry.click({ timeout: 6500, signal: s }).catch(async () => {
      await verify(page, s)
      throw new Notice(menuChanged)
    })
  }
  await items
    .first()
    .waitFor({ timeout: 5000, signal: s })
    .catch(() => {})
  await verify(page, s)
  const labels = (await items.allInnerTexts()).map((x) => x.trim()).filter(Boolean)
  check(labels.length, menuChanged)
  return labels
}

// The site's table-tennis subvenue has a different spelling from its
// category. Only normalize for matching, keeping the official title and ID.
const normalize = (value: string) =>
  value
    .replaceAll('兵乓', '乒乓')
    .replace(/[（）]/g, (c) => (c === '（' ? '(' : ')'))
    .replace(/\s+/g, '')
const menuBoxes = (page: Page) =>
  page.locator('.wrapper > .box').filter({ visible: true, has: page.locator(scenes) })
async function options(page: Page, keyword: string, s: AbortSignal) {
  const initial = await menu(page, s)
  const boxes = menuBoxes(page)
  const categories = (await boxes.count())
    ? (await boxes.first().locator(scenes).allInnerTexts()).map((t) => t.trim()).filter(Boolean)
    : initial
  const term = normalize(keyword)
  const category =
    categories.filter((label) => term.includes(normalize(label))).sort((a, b) => a.length - b.length)[0] ??
    categories.find((label) => normalize(label).includes(term))
  // The two columns can even share a name (e.g. the ice center).
  if (await boxes.count()) {
    const show = async (label: string) => {
      const parent = boxes
        .first()
        .locator(scenes)
        .and(page.getByText(label, { exact: true }))
      check((await parent.count()) === 1, menuChanged)
      await parent.hover({ timeout: 3200, signal: s })
      const children = boxes.nth(1).locator(scenes)
      await children
        .first()
        .waitFor({ timeout: 2200, signal: s })
        .catch(() => {})
      await verify(page, s)
      const labels = (await children.allInnerTexts()).map((n) => n.trim()).filter(Boolean)
      check(labels.length, menuChanged)
      return labels
    }
    if (category) {
      const labels = await show(category)
      const matched = [category, category + '场', category + '馆'].includes(term)
        ? labels
        : labels.filter((n) => normalize(n).includes(term))
      check(matched.length, '该运动下没有匹配的场馆，请检查具体名称或只输入运动项目。')
      return [...new Set(matched)]
    }
    // A building-only query can match several different sports. Inspect
    // the menu without opening court pages, then restore the first group.
    const matches = new Map<string, string>()
    for (const label of categories.slice(0, 20)) {
      for (const n of await show(label)) if (normalize(n).includes(term)) matches.set(n, label)
    }
    const first = matches.values().next().value
    check(first, '没有匹配的运动或场馆，请核对官网名称。')
    await show(first)
    return [...matches.keys()]
  }
  check(category, '没有匹配的运动，请在关键词中包含运动名称，例如「气膜馆羽毛球」。')
  const parent = byName(page, category)
  check((await parent.count()) === 1, menuChanged)
  await parent.hover({ timeout: 3200, signal: s })
  await page
    .waitForFunction(
      ({ sel, label }) =>
        [...document.querySelectorAll<HTMLElement>(sel)].some(
          (e) => e.offsetHeight && e.innerText.trim() !== label && e.innerText.includes(label),
        ),
      { sel: scenes, label: category },
      { timeout: 1400, signal: s },
    )
    .catch(() => {})
  s.throwIfAborted()
  const labels = (await names(page).allInnerTexts()).map((x) => x.trim()).filter((n) => n !== category)
  const children = labels.filter((n) =>
    normalize(n).includes([category + '场', category + '馆'].includes(term) ? category : term),
  )
  if (children.length) return [...new Set(children)]
  check(normalize(category).includes(term), '该运动下没有匹配的场馆，请检查具体名称或只输入运动项目。')
  return [category]
}

type Slot = { sceneName: string; sceneUuid: string; date: string; beginTime: string; endTime: string }
export function availableSessions(courts: Data[], date: string, uuid: string, name: string) {
  const slots: Slot[] = []
  for (const court of courts) {
    check(!court.sceneUuid || court.sceneUuid === uuid, wrongScene)
    check(Array.isArray(court.sessionVo), unavailable)
    for (const session of court.sessionVo) {
      check(onDay(session.beginDate, date), wrongDay)
      if (session.reserveStatus?.reserveStatus === 'Y')
        slots.push({
          sceneName: name,
          sceneUuid: uuid,
          date,
          beginTime: session.beginTime,
          endTime: session.endTime,
        })
    }
  }
  return slots
}
function list(data: any): Data[] {
  const result = data?.records ?? data
  check(Array.isArray(result), '学校没有返回可核对的列表，请重新查询。')
  return result
}
function scene(page: Page) {
  const uuid = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('uuid')
  check(uuid && /^[\w-]{1,96}$/.test(uuid), wrongScene)
  return uuid
}

async function slots(page: Page, name: string, date: string, s: AbortSignal, expected?: string) {
  const boxes = menuBoxes(page)
  const target = (await boxes.count())
    ? boxes
        .nth(1)
        .locator(scenes)
        .and(page.getByText(name, { exact: true }))
    : byName(page, name)
  check((await target.count()) === 1, menuChanged)
  let data = await readData(page, slotsPaths, () => target.click({ timeout: 4000, signal: s }), s)
  // A list response arrives before the school's date switch is enabled.
  // The page silently ignores clicks until the filter and court loaders clear.
  const busy = page
    .locator(
      '.main-filter-left-li-tabs-loading:visible,.main-filter-right-li-tabs-loading:visible,.sitePicture-container .el-loading-mask:visible',
    )
    .first()
  const ready = async () => {
    await busy.waitFor({ state: 'hidden', timeout: 6000, signal: s }).catch(() => {})
    await verify(page, s)
    check(!(await busy.isVisible()), '场馆仍在加载，请等体育页面加载完成后重查。')
  }
  await ready()
  const uuid = scene(page)
  check(!expected || uuid === expected, wrongScene)
  const covers = (value: any) =>
    Array.isArray(value?.groupReserveVos)
      ? value.groupReserveVos.some((g: Data) => onDay(g.currentDate, date))
      : list(value).some((c) => c.sessionVo?.some((t: Data) => onDay(t.beginDate, date)))
  if (
    !covers(data) &&
    (date !== beijing() || Array.isArray(data.groupReserveVos) || list(data).some((c) => c.sessionVo?.length))
  ) {
    const [month, day] = date.slice(5).split('-').map(Number)
    const pattern = new RegExp('(?:^|[^0-9])0?' + month + '[./月-]0?' + day + '(?:[^0-9]|$)')
    const choice = page.locator('.date-item').filter({ hasText: pattern, visible: true })
    await choice
      .first()
      .waitFor({ timeout: 4000, signal: s })
      .catch(() => {})
    await verify(page, s)
    const count = await choice.count()
    check(count <= 1, '校方页面显示多组日期，无法确定场馆。请刷新体育页面后重查。')
    check(
      count &&
        (await choice.isEnabled()) &&
        !(await choice.evaluate((e) => e.classList.contains('disabled'))),
      dayClosed,
    )
    data = await readData(page, slotsPaths, () => choice.click({ timeout: 4000, signal: s }), s)
    await ready()
    check(scene(page) === uuid, wrongScene)
  }
  if (Array.isArray(data.groupReserveVos)) {
    const groups: Data[] = data.groupReserveVos.filter((g: Data) => onDay(g.currentDate, date))
    check(groups.length || !data.groupReserveVos.length, dayClosed)
    return groups.flatMap((g) => {
      check(!g.sceneUuid || g.sceneUuid === uuid, wrongScene)
      if (g.reserveStatus?.reserveStatus !== 'Y') return []
      const times: Data[] = g.openRule?.openTime?.length ? g.openRule.openTime : [g]
      return times.map((t) => ({
        sceneName: name,
        sceneUuid: uuid,
        date,
        beginTime: t.startTime ?? t.beginTime,
        endTime: t.endTime,
      }))
    })
  }
  return availableSessions(list(data), date, uuid, name)
}

export async function openSport(
  page: Page,
  id: string,
  title: string,
  date: string,
  start: string,
  end: string,
  s: AbortSignal,
) {
  const choices = await options(page, title, s)
  check(choices.includes(title), wrongScene)
  const latest = await slots(page, title, date, s, id)
  await page.bringToFront()
  check(
    latest.some((t) => t.beginTime?.slice(0, 5) === start && t.endTime?.slice(0, 5) === end),
    '该时段的余量已变化，请重新查询。',
  )
}

export async function sportsPage(page: Page, q: Query, s: AbortSignal) {
  if (q.action === 'mine' || q.action === 'lotteries') {
    const openPersonal = () =>
      readData(
        page,
        ['reserve/reserveRecord'],
        async () => {
          if (new URL(page.url()).hash.startsWith('#/personal'))
            return page.reload({ waitUntil: 'domcontentloaded' })
          return page
            .getByText('个人中心', { exact: true })
            .filter({ visible: true })
            .first()
            .click({ timeout: 6500, signal: s })
        },
        s,
      )
    if (q.action === 'mine') {
      const mine = await openPersonal()
      const orders = list(mine).map((o) => ({
        resvUuid: o.resvUuid,
        sceneName: o.sceneName,
        resvTime: o.resvTime,
        resvStatus: o.resvStatus,
        resvStatusName: o.resvStatusName,
        webOnly: true,
      }))
      return { orders, partial: mine.total > orders.length, webOnly: true }
    }
    const draws = await readData(
      page,
      ['lottery/instance/list'],
      async () => {
        // The site restores the last personal tab and can start the draw
        // request before the orders response has even been processed.
        await openPersonal()
        await verify(page, s)
        const tab = page.getByText('抽签管理', { exact: true }).filter({ visible: true }).first()
        await tab.waitFor({ timeout: 4500, signal: s })
        if (
          !(await tab.evaluate(
            (e) => e.classList.contains('active') || e.getAttribute('aria-selected') === 'true',
          ))
        ) {
          await tab.click({ timeout: 4500, signal: s })
        }
      },
      s,
    )
    return {
      mine: list(draws).map((o) => ({ ...o, title: o.lotteryTitle, venue: o.reserveSiteName })),
      partial: draws.total > list(draws).length,
    }
  }
  check(q.action === 'search' && q.keyword && q.date, '请提供运动名称和日期。')
  const choices = await options(page, q.keyword, s)
  const available: Slot[] = [],
    errors: string[] = []
  let firstError: Notice | undefined
  let complete = 0
  for (const [i, name] of choices.slice(0, 4).entries()) {
    try {
      if (i) await options(page, name, s)
      available.push(...(await slots(page, name, q.date, s)))
      complete++
    } catch (e) {
      s.throwIfAborted()
      if (!same(page)) return requireUser(page, 'sport')
      firstError ??= e instanceof Notice ? e : new Notice(unavailable)
      errors.push(name)
      if (!new URL(page.url()).hash.startsWith('#/reserveList')) break
    }
  }
  if (!complete) throw firstError ?? new Notice(unavailable)
  return { available, errors, partial: choices.length > 4, webOnly: true }
}
