// Offline public-index lookup. Cold loading and cached reads have very different costs.
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const size = 10000,
  sections = 4,
  batch = 200
const body = JSON.stringify({
  courses: Array.from({ length: size }, (_, i) => ({
    sqid: String(i),
    kcm: '演示课(' + Math.floor(i / sections) + ')',
    jsm: '教师' + (i % sections),
    kkdw: '示例院系',
    avg: 4,
    count: 8,
  })),
})
assert.ok(Buffer.byteLength(body) < 2 * 1024 * 1024)
const signal = new AbortController().signal
const original = globalThis.fetch
let reads = 0
globalThis.fetch = async () => {
  reads++
  return new Response(body)
}
const lookup = (i) => lib.communityRatings('演示课（' + ((i * 131) % (size / sections)) + '）', signal)
try {
  // Pre-load the built-in response implementation before measuring the cache.
  await new Response('warm').text()
  global.gc()
  const memory = process.memoryUsage().heapUsed
  const start = performance.now()
  const first = await lookup(0)
  const coldMs = performance.now() - start
  assert.equal(first.length, sections)
  first[0].teacher = '不得污染缓存'
  assert.equal((await lookup(0))[0].teacher, '教师0')
  for (let i = 0; i < batch; i++) await lookup(i)
  global.gc()
  const heap = process.memoryUsage().heapUsed - memory
  const times = []
  const cpu = process.cpuUsage()
  for (let i = 0; i < 25; i++) {
    const begin = performance.now()
    let count = 0
    for (let j = 0; j < batch; j++) count += (await lookup(i * batch + j)).length
    times.push(((performance.now() - begin) * 1000) / batch)
    assert.equal(count, batch * sections)
  }
  const { user, system } = process.cpuUsage(cpu)
  assert.equal(reads, 1)
  times.sort((a, b) => a - b)
  console.log(
    JSON.stringify({
      size,
      sections,
      reads,
      bodyBytes: Buffer.byteLength(body),
      coldMs,
      heap,
      hotP50us: times[12],
      hotP95us: times[23],
      cpuUs: (user + system) / (batch * times.length),
    }),
  )
} finally {
  globalThis.fetch = original
}
