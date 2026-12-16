// Reproducible offline scenarios. Run with node --expose-gc tests/benchmark.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { lib } from './runtime.mjs'
const date = lib.beijing(1)
const signal = new AbortController().signal
const ms = (n) => Math.round(n * 10000) / 10000
async function sample(name, task, rounds = 15, batch = 1) {
  for (let i = 0; i < 3; i++) await task()
  global.gc()
  let peakHeap = 0,
    peakRss = 0
  const times = [],
    cpu = process.cpuUsage()
  let result
  for (let i = 0; i < rounds; i++) {
    const before = performance.now()
    for (let call = 0; call < batch; call++) result = await task()
    times.push((performance.now() - before) / batch)
    const memory = process.memoryUsage()
    peakHeap = Math.max(peakHeap, memory.heapUsed)
    peakRss = Math.max(peakRss, memory.rss)
  }
  const { user, system } = process.cpuUsage(cpu)
  global.gc()
  times.sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      name,
      rounds,
      batch,
      peakHeap,
      peakRss,
      retainedHeap: process.memoryUsage().heapUsed,
      p50: ms(times[Math.floor(rounds / 2)]),
      p95: ms(times[Math.ceil(rounds * 0.95) - 1]),
      cpuMs: ms((user + system) / 1000 / rounds / batch),
      ...result,
    }),
  )
}
function sports(venues, count, periods, withSchedule = false, panel = false) {
  const available = Array.from({ length: venues * count * periods }, (_, i) => {
    const venue = Math.floor(i / (count * periods)),
      court = Math.floor(i / periods) % count
    const start = (i % periods) + 8
    return {
      sceneName: '网球场馆' + venue,
      sceneUuid: 's' + venue,
      siteId: 'c' + court,
      sessionId: 't' + i,
      mode: '包场',
      court: '网' + (court + 1),
      date,
      beginTime: String(start).padStart(2, '0') + ':00',
      endTime: String(start + 1).padStart(2, '0') + ':00',
    }
  })
  const q = {
    action: 'search',
    area: 'sport',
    keyword: '网球',
    date,
    ...(withSchedule ? { summaryOnly: true } : {}),
  }
  const agent = {}
  const day = new Date(date).getUTCDay() || 7
  const lessons = Array.from({ length: 20 }, (_, i) => ({
    name: '演示课' + i,
    spans: [{ day, begin: 480 + (i % 10) * 60, end: 530 + (i % 10) * 60 }],
  }))
  if (panel) {
    const portal = { status: async () => ({ connected: true }) }
    const board = new lib.Board({ portal }, { query: async () => lib.project(q, { available }) })
    board.schedules.set(agent, { semester: '2026-2027-1', courses: lessons, expires: Date.now() + 600000 })
    return {
      async read() {
        const page = await board.read(agent, q, signal)
        assert.equal(page.rows.length, available.length)
        assert.ok(page.rows.every((row) => row.info.includes('演示课')))
        assert.equal(board.refs.size, 5000)
        return { slots: page.rows.length, refs: board.refs.size }
      },
      async status() {
        const state = await board.read(agent, { area: 'course', action: 'status' }, signal)
        assert.ok(state.connected)
        return { refs: board.refs.size }
      },
      warm: () => board.read(agent, q, signal),
    }
  }
  return async () => {
    const board = new lib.Board({}, { query: async () => lib.project(q, { available }) })
    if (withSchedule)
      board.schedules.set(agent, { semester: '2026-2027-1', courses: lessons, expires: Date.now() + 60000 })
    const tools = {}
    lib.register(
      {
        effect() {},
        tools: {
          register(t) {
            tools[t.name] = t
          },
        },
        connection: { fetch: { register() {} } },
      },
      board,
    )
    const raw = await tools.one_thu_search.execute(q, { agent, signal })
    const page = JSON.parse(raw)
    assert.equal(page.total, available.length)
    if (withSchedule) {
      assert.equal(page.rows, undefined)
      assert.equal(board.refs.size, 0)
      assert.ok(page.summary.every((g) => g.times.every((t) => t.warning?.includes('演示课'))))
    } else assert.equal(page.rows.length, Math.min(25, available.length))
    assert.equal(page.summary.flatMap((g) => g.times.flatMap((t) => t.courts)).length, available.length)
    // Same text-block heuristic as DSH 0.2.2-rc.5 token-meter, not billed tokens.
    return {
      slots: page.total,
      refs: board.refs.size,
      bytes: Buffer.byteLength(raw),
      estimatedTokens: Math.ceil(raw.length / 4) + 4,
    }
  }
}
const sizes = Object.fromEntries(
  ['index', 'client'].map((n) => [n, readFileSync('dist/' + n + '.js').length]),
)
console.log(JSON.stringify({ node: process.version, sizes }))
await sample('small', sports(1, 16, 5))
await sample('large', sports(4, 64, 10))
await sample('summaryWithTimetable', sports(4, 64, 10, true), 25)
const panel = sports(4, 64, 10, false, true)
await panel.warm()
await sample('panel', panel.read)
await sample('status', panel.status, 25, 50)
const courses = Array.from({ length: 12 }, (_, i) => ({ id: 'c' + i, name: '课程' + i }))
await sample(
  'agenda',
  async () => {
    let active = 0,
      peak = 0,
      requests = 0
    const campus = new lib.Campus(async (op) => {
      requests++
      if (op === 'schedule') return []
      if (op === 'courses') return { rows: courses }
      assert.equal(op, 'pending')
      peak = Math.max(peak, ++active)
      await delay(10)
      active--
      return { rows: [{ title: '作业', deadline: date + ' 12:00' }] }
    })
    const data = await campus.query({ topic: 'agenda', date }, signal)
    assert.equal(data.entries.length, 12)
    return { requests, peak }
  },
  9,
)
