import { createServer } from 'node:http'
import { once } from 'node:events'
import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

/** Deterministic Messages-compatible loopback model for a real Web chat turn. */
export async function chatFixture(bundle, sport = false) {
  // Only the extracted copy uses offline school responses. Never touch the workstation's login.
  await appendFile(
    join(bundle, 'dist/index.js'),
    `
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
      if (!results.length) {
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
    baseURL: 'http://127.0.0.1:' + server.address().port,
    async exercise(page) {
      const input = page.locator('[contenteditable="true"]:visible, textarea:visible').first()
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
    close() {
      server.close()
      server.closeAllConnections()
    },
  }
}
