import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { appendFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

/** Deterministic Messages-compatible loopback model for a real Web chat turn. */
export async function chatFixture(bundle, sport = false, pingpong = false) {
  // Only the extracted copy uses offline school responses. Never touch the workstation's login.
  const now = new Date(Date.now() + 8 * 3600000)
  const tomorrow = now.getUTCHours() >= 19
  const day = new Date(+now + (tomorrow ? 86400000 : 0)).toISOString().slice(0, 10)
  const chrome = pingpong
    ? await chromium.launchServer({ channel: 'chrome', headless: true, host: '127.0.0.1' })
    : null
  await appendFile(
    join(bundle, 'dist/index.js'),
    pingpong
      ? `
import { chromium as mockChrome } from 'playwright'
import { pingpong as mockSchool } from '${new URL('./pingpong-fixture.mjs', import.meta.url).href}'
Portal.prototype.launch=async function(){
  this.browser=await mockChrome.connect('${chrome?.wsEndpoint()}')
  this.context=await this.browser.newContext({offline:true,serviceWorkers:'block'})
  await mockSchool(this.context,'${day}',true)
}
`
      : `
Portal.prototype.json=async function(site,path,signal,options={}){
  if(site==='sport'&&path.endsWith('/reserveRecord'))
    return {code:0,data:{records:[{resvUuid:'sample',sceneName:'测试羽毛球场',resvTime:'明天 08:00'}]}}
  if(site!=='room'||options.body||!path.startsWith('/v2/api/activity/room-tickets?state=draft'))throw Error('Unexpected operation')
  return {value:[{id:'mock123',subject:'离线演示草稿',records:[],created:'2026-11-30'}]}
}
`,
  )
  let calls = 0,
    denied = false
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const b of req) body += b
    if (!req.url.endsWith('/messages')) {
      res.writeHead(404)
      res.end()
      return
    }
    const data = JSON.parse(body)
    const tools = data.tools?.map((t) => t.name) ?? []
    const results = data.messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((c) => c.type === 'tool_result')
    const result = JSON.stringify(results.at(-1)?.content || '')
    let name,
      input,
      text = '草稿测试'
    console.log(
      'Offline model turn',
      tools.filter((t) => t.startsWith('one_thu_')),
      results.length,
    )
    if (tools.includes('one_thu_search')) {
      if (pingpong) {
        const definitions = data.tools.filter((t) => t.name.startsWith('one_thu_'))
        const search = definitions.find((t) => t.name === 'one_thu_search')
        if (!results.length) await writeFile('.smoke/venue-wire-tools.json', JSON.stringify(definitions))
        const broad = { area: 'sport', action: 'search', keyword: '乒乓球', date: day }
        if (results.length < 3) {
          name = 'one_thu_search'
          input = [{ area: 'course', action: 'login' }, { ...broad, summaryOnly: true }, broad][
            results.length
          ]
        } else {
          const summary = JSON.stringify(results[1].content)
          const hasBoth = (s) => ['北体兵乓球', '乒2', '乒16', '19:00', day].every((v) => s.includes(v))
          const ref = /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i
          text =
            search.input_schema?.properties?.summaryOnly?.type === 'boolean' &&
            hasBoth(summary) &&
            !ref.test(summary) &&
            hasBoth(result) &&
            ref.test(result)
              ? '乒乓球场次已核对'
              : '乒乓球测试失败'
          if (text.endsWith('失败')) console.log('Offline result', result.slice(0, 170))
        }
      } else if (!results.length) {
        name = 'one_thu_search'
        input = sport ? { area: 'sport', action: 'mine' } : { area: 'room', action: 'drafts' }
      } else if (results.length === 1 && result.includes(sport ? '测试羽毛球场' : '离线演示草稿')) {
        const ref = result.match(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i)?.[0]
        name = 'one_thu_action'
        input = { operation: sport ? 'cancel' : 'remove', items: [{ ref }] }
      } else {
        denied = result.includes('未获得本人本次批准')
        text = denied ? (sport ? '已保留测试订单' : '已保留测试草稿') : '测试结果异常'
        if (!denied) console.log('Test result', result.slice(0, 210))
      }
    }
    calls++
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const send = (type, params = {}) =>
      res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...params }) + '\n\n')
    send('message_start', {
      message: {
        id: 'msg_' + calls,
        type: 'message',
        role: 'assistant',
        content: [],
        model: data.model,
        usage: { input_tokens: 5, output_tokens: 1 },
      },
    })
    send('content_block_start', {
      index: 0,
      content_block: name
        ? { type: 'tool_use', id: 'call_' + calls, name, input: {} }
        : { type: 'text', text: '' },
    })
    send('content_block_delta', {
      index: 0,
      delta: name
        ? { type: 'input_json_delta', partial_json: JSON.stringify(input) }
        : { type: 'text_delta', text },
    })
    send('content_block_stop', { index: 0 })
    send('message_delta', {
      delta: { stop_reason: name ? 'tool_use' : 'end_turn' },
      usage: { output_tokens: 8 },
    })
    send('message_stop')
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    tomorrow,
    baseURL: 'http://127.0.0.1:' + server.address().port,
    async exercise(page) {
      const input = page.locator('[contenteditable="true"]:visible, textarea:visible').first()
      if (pingpong) {
        await input.fill('查' + day + '的乒乓球，按球台列出场次。')
        await input.press('Enter')
        const reply = page.getByText(/乒乓球场次已核对|乒乓球测试失败/).first()
        await reply.waitFor({ timeout: 90000 })
        assert.match(await reply.innerText(), /已核对/)
        console.log('Chat → one_thu_search → offline venue → both tables verified')
        return
      }
      await input.fill(
        sport
          ? '请查我的体育场馆预约，取消测试羽毛球场的订单。'
          : '请查一下我的活动室草稿，删除名为「离线演示草稿」的一条。',
      )
      await input.press('Enter')
      const deny = page.getByRole('button', { name: /拒绝/ }).first()
      await deny.waitFor({ timeout: 90000 })
      await page
        .getByText(sport ? /取消预约.*体育场馆/ : /删除草稿.*活动室/)
        .first()
        .waitFor()
      await page.screenshot({ path: sport ? '.smoke/sport-approval.png' : '.smoke/approval.png' })
      await deny.click()
      await page
        .getByText(sport ? '已保留测试订单' : '已保留测试草稿')
        .first()
        .waitFor({ timeout: 45000 })
      assert.ok(denied)
      console.log('Chat search → action → DSH approval → rejection verified')
    },
    async close() {
      server.close()
      server.closeAllConnections()
      await chrome?.close()
    },
  }
}
