import { chromium } from 'playwright'
import { check } from './input.ts'
import type { Sheet } from './record-types.ts'
import type { Settings } from './input.ts'

const origin = 'https://discover.lib.tsinghua.edu.cn'
// This public search deliberately does not load the student's profile.
export async function catalog(
  browser: Settings['browser'],
  query: string,
  signal: AbortSignal,
): Promise<Sheet> {
  const channels = browser === 'auto' ? ['chrome', 'msedge', 'chromium'] : [browser]
  let instance
  for (const channel of channels) {
    signal.throwIfAborted()
    instance = await chromium
      .launch({
        channel: channel === 'chromium' ? undefined : channel,
        headless: true,
        chromiumSandbox: true,
      })
      .catch(() => undefined)
    if (instance) break
  }
  check(instance, '无法启动馆藏检索，请核对本机浏览器。')
  const close = () => {
    void instance?.close().catch(() => {})
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    signal.throwIfAborted()
    const page = await instance.newPage({ acceptDownloads: false, serviceWorkers: 'block', locale: 'zh-CN' })
    page.setDefaultTimeout(15000)
    await page.goto(origin, { waitUntil: 'domcontentloaded' })
    const field = page.getByPlaceholder('请输入内容', { exact: true }).filter({ visible: true })
    await field.waitFor()
    check(new URL(page.url()).origin === origin, '无法核对水木搜索入口。')
    await field.fill(query)
    await field.press('Enter')
    const books = page.locator('.list-con .book-img-con:visible')
    await books
      .first()
      .or(page.getByText(/^(未检索到|未找到|没有找到).{0,50}结果/))
      .first()
      .waitFor({ timeout: 18000 })
    check(new URL(page.url()).origin === origin, '无法核对水木搜索结果。')
    const rows = await books.evaluateAll((items) =>
      items.slice(0, 60).flatMap((item) => {
        const get = (selector: string) =>
          (item.querySelector<HTMLElement>(selector)?.innerText ?? '').trim().replace(/\s+/g, ' ')
        const title = get('.data-title')
        return title
          ? [
              [
                title,
                get('.article-content .ellipsis2'),
                get('.article-content .ellipsis1'),
                get('.location-box .onshelf'),
                get('.location-box .lib'),
              ],
            ]
          : []
      }),
    )
    check(rows.length || !(await books.count()), '水木搜索结果结构发生变化。')
    return {
      source: '清华图书馆 · 水木搜索',
      columns: ['题名', '作者', '出版信息', '状态', '馆藏地与索书号'],
      rows,
      note: '按相关性列首屏结果。馆藏状态为查询时快照，不代表可借或续借资格。',
    }
  } finally {
    signal.removeEventListener('abort', close)
    await instance.close().catch(() => {})
  }
}
