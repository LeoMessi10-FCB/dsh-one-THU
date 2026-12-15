import type { Page } from 'playwright'
import { check, Notice, type Query } from './input.ts'
import { beijing } from './shared.ts'
import { requireUser } from './handoff.ts'

const home = 'https://www.sports.tsinghua.edu.cn/venue/#/home'
const api = new URL('/venue/site/api/', home).href
const scenes = '.list .text'
const blocked = '学校未显示该场馆时段，请在校园窗口核对开放日期和场馆提示。'
const same = (page: Page) => new URL(page.url()).origin === new URL(home).origin

// The sports site sometimes accepts requests only from its own interface.
// Listen for the lists loaded by that interface. No session headers, notices,
// verification steps or order forms are read or submitted here.
async function readList(page: Page, path: string, trigger: () => Promise<unknown>, signal: AbortSignal) {
  signal.throwIfAborted()
  check(same(page), blocked)
  const url = api + path
  const pending = page
    .waitForResponse((r) => r.url().split('?')[0] === url, { timeout: 14000 })
    .catch(() => null)
  await trigger()
  const response = await pending
  signal.throwIfAborted()
  check(response && response.ok() && same(page), blocked)
  const payload = await response.json()
  const list = payload?.data?.records ?? payload?.data
  check(payload?.code === 0 && Array.isArray(list), blocked)
  return list
}

async function menu(page: Page, signal: AbortSignal) {
  signal.throwIfAborted()
  if (page.url() !== home) await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 18000 })
  const items = page.locator(scenes).filter({ visible: true })
  if (!(await items.count())) {
    const entry = page.getByText('场地预约', { exact: true }).filter({ visible: true })
    await entry
      .first()
      .waitFor({ timeout: 5000 })
      .catch(() => {})
    if ((await entry.count()) !== 1) return requireUser(page, 'sport')
    await entry.click({ timeout: 3500 })
  }
  await items.first().waitFor({ timeout: 5000 })
  return items
}
async function options(page: Page, keyword: string, signal: AbortSignal) {
  const items = await menu(page, signal)
  const initial = await items.allInnerTexts()
  const category =
    initial.find((t) => t === keyword) ?? initial.find((t) => keyword.includes(t) || t.includes(keyword))
  check(category, '没有匹配的运动，请使用学校列出的运动名称。')
  const parent = items.and(page.getByText(category, { exact: true }))
  check((await parent.count()) === 1, blocked)
  await parent.hover({ timeout: 2500 })
  await page
    .waitForFunction(
      ({ sel, count }) =>
        [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => e.offsetHeight).length > count,
      { sel: scenes, count: initial.length },
      { timeout: 1200 },
    )
    .catch(() => {})
  const names = (await items.allInnerTexts()).filter((t) => !initial.includes(t) && t.includes(keyword))
  return [...new Set(names.length ? names : [category])]
}

export function availableSessions(courts: any[], date: string, uuid: string, name: string) {
  const slots = []
  for (const court of courts) {
    check(!court.sceneUuid || court.sceneUuid === uuid, blocked)
    check(Array.isArray(court.sessionVo), blocked)
    for (const session of court.sessionVo) {
      check(String(session.beginDate).replaceAll('-', '') === date.replaceAll('-', ''), blocked)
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

async function slots(page: Page, name: string, date: string, signal: AbortSignal) {
  const target = page
    .locator(scenes)
    .filter({ visible: true })
    .and(page.getByText(name, { exact: true }))
  check((await target.count()) === 1, blocked)
  let list = await readList(page, 'reserve/current/page', () => target.click({ timeout: 4000 }), signal)
  const uuid = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('uuid')
  check(uuid && /^[\w-]{1,96}$/.test(uuid), blocked)
  if (date !== beijing()) {
    const day = date.slice(5).replace('-', '.')
    const choice = page.locator('.date-item:not(.disabled)').filter({ hasText: day })
    check((await choice.count()) === 1, '学校尚未开放该日期，请选择其他日期。')
    list = await readList(page, 'reserve/current/page', () => choice.click({ timeout: 4000 }), signal)
  }
  return availableSessions(list, date, uuid, name)
}
export async function sportsPage(page: Page, q: Query, s: AbortSignal) {
  if (q.action === 'mine' || q.action === 'lotteries') {
    const mine = await readList(
      page,
      'reserve/reserveRecord',
      async () => {
        if (new URL(page.url()).hash.startsWith('#/personal'))
          return page.reload({ waitUntil: 'domcontentloaded' })
        return page
          .getByText('个人中心', { exact: true })
          .filter({ visible: true })
          .first()
          .click({ timeout: 6500 })
      },
      s,
    )
    if (q.action === 'mine')
      return mine.map((o) => ({
        resvUuid: o.resvUuid,
        sceneName: o.sceneName,
        resvTime: o.resvTime,
        resvStatus: o.resvStatus,
        webOnly: true,
      }))
    const rows = await readList(
      page,
      'lottery/instance/list',
      () =>
        page
          .getByText('抽签管理', { exact: true })
          .filter({ visible: true })
          .first()
          .click({ timeout: 4500 }),
      s,
    )
    return { mine: rows.map((r) => ({ ...r, title: r.lotteryTitle, venue: r.reserveSiteName })) }
  }
  check(q.action === 'search' && q.keyword && q.date, '请提供运动名称和日期。')
  const names = await options(page, q.keyword, s)
  const available = [],
    errors = []
  let complete = 0
  for (const [i, name] of names.slice(0, 4).entries()) {
    try {
      if (i) await options(page, q.keyword, s)
      available.push(...(await slots(page, name, q.date, s)))
      complete++
    } catch (e) {
      s.throwIfAborted()
      if (names.length === 1 && e instanceof Notice) throw e
      errors.push(name)
      if (!same(page) || !new URL(page.url()).hash.startsWith('#/reserveList')) break
    }
  }
  check(complete, blocked)
  return { available, errors, partial: names.length > 4, webOnly: true }
}
