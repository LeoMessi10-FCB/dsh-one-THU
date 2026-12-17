import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const { Board, register, project, Reservations, mutation, query, beijing, Notice } = lib
const signal = new AbortController().signal
const q = { area: 'course', action: 'search', semester: '2026-2027-1', keyword: '课' }
const row = (code, seq = '01') => ({
  ref: '',
  title: '课程' + code,
  info: '可选',
  detail: code + ' / ' + seq,
  actions: ['enroll'],
  course: { code, seq, spans: [{ day: 1, begin: 480, end: 575 }], name: '课程' + code, flag: 'required' },
})
const login = { area: 'course', action: 'status' }
const fixture = async () => {
  const owner = {},
    written = [],
    state = { mine: [] }
  const courses = {
    async query(req) {
      return { rows: req.action === 'mine' ? state.mine : [row('1001'), row('1002'), row('1003')] }
    },
    async change(term, c, op, item, queue) {
      written.push([term, c.code, op, item.flag, item.rank, queue])
      if (c.code === '1002') throw new Notice('未确认')
      return '选课成功'
    },
    async close() {
      state.closed = true
    },
  }
  const board = new Board(courses, {})
  const { rows } = await board.read(owner, q, signal)
  const change = { operation: 'enroll', items: rows.map(({ ref }, i) => ({ ref, rank: i + 1, flag: 'bx' })) }
  return { board, owner, change, state, written }
}

test('reference cleanup respects exact deadlines even if the wall clock moves backwards', async () => {
  const { board, owner, change } = await fixture()
  const originalNow = Date.now
  const expires = board.refs.get(change.items[0].ref).expires
  try {
    Date.now = () => expires - 31 * 60000
    const earlier = await board.read(owner, q, signal)
    const deadline = board.refs.get(earlier.rows[0].ref).expires
    Date.now = () => deadline - 1
    board.purge()
    assert.equal(board.refs.size, 6)
    Date.now = () => deadline
    board.purge()
    assert.deepEqual(
      [...board.refs.keys()],
      change.items.map((item) => item.ref),
    )
    Date.now = () => expires
    await assert.rejects(board.prepare(owner, change, signal), /过期/)
    assert.equal(board.refs.size, 0)
  } finally {
    Date.now = originalNow
  }
})

test('warning reuse is limited to one date and schedule and respects adjacent lessons', () => {
  const schedule = { semester: q.semester, courses: [row('1001').course], expires: Date.now() + 60000 }
  const warning = lib.scheduleWarnings(schedule, '2026-12-14')
  assert.equal(warning('07:00', '08:00'), '')
  assert.equal(warning('09:35', '10:00'), '')
  assert.match(warning('09:34', '10:00'), /课程1001/)
  assert.equal(lib.scheduleWarnings(schedule, '2026-12-15')('09:34', '10:00'), '')
  assert.equal(lib.scheduleWarnings({ ...schedule, expires: 0 }, '2026-12-14')('09:34', '10:00'), '')
})

test('late course searches cannot repopulate the next session or a closed board', async () => {
  for (const stop of ['invalidate', 'close']) {
    const owner = {}
    const pending = Promise.withResolvers()
    const board = new Board({ query: () => pending.promise, close: async () => {} }, {})
    const reading = board.read(owner, q, signal)
    await board[stop]()
    pending.resolve({ rows: [row('1001')] })
    await assert.rejects(reading, { name: 'AbortError' })
    assert.equal(board.ratings.last.has(owner), false)
    assert.equal(board.refs.size, 0)
    assert.equal(board.schedules.has(owner), false)
  }
})

test('batch previews clashes, stops on unknown, rejects replay and stale rows', async () => {
  const { board, owner, change, written } = await fixture()
  const p = await board.prepare(owner, change, signal)
  assert.match(p.lines.join(' '), /冲突/)
  assert.deepEqual(written, [])
  await assert.rejects(board.confirm({}, p.ticket, signal), /已使用/)
  const r = await board.confirm(owner, p.ticket, signal)
  assert.equal(r.uncertain, true)
  assert.equal(r.completed.length, 1)
  assert.deepEqual(written, [
    [q.semester, '1001', 'enroll', 'required', 1, false],
    [q.semester, '1002', 'enroll', 'required', 2, false],
  ])
  await assert.rejects(board.confirm(owner, p.ticket, signal))
  await assert.rejects(board.prepare(owner, change, signal))
})
test('reject expired, changed and duplicate selections', async () => {
  const { board, owner, change, state, written } = await fixture()
  await assert.rejects(
    board.prepare(owner, { ...change, items: [change.items[0], change.items[0]] }, signal),
    /重复/,
  )
  await assert.rejects(board.prepare({}, change, signal))
  const p = await board.prepare(owner, change, signal)
  board.waiting.get(p.ticket).expires = 0
  await assert.rejects(board.confirm(owner, p.ticket, signal))
  const p2 = await board.prepare(owner, change, signal)
  state.mine = [row('1002')]
  await assert.rejects(board.confirm(owner, p2.ticket, signal), /已有选课/)
  assert.equal(written.length, 0)
})
test('malformed inputs cannot inject flags or bypass approval', () => {
  for (const keyword of ['--yes', ' --force', 'x\ny', '']) assert.throws(() => query.parse({ ...q, keyword }))
  assert.throws(() => query.parse({ ...q, semester: '2026-2030-2' }))
  assert.throws(() => query.parse({ area: 'seat', action: 'search', date: '2026-02-29' }))
  assert.equal(query.parse({ area: 'seat', action: 'search', library: '35' }).library, '35')
  for (const bad of [{ yes: true }, { approved: true }, { ticket: 'x' }, { subject: '--yes' }])
    assert.throws(() => mutation.parse({ operation: 'drop', items: [{ ref: crypto.randomUUID() }], ...bad }))
  assert.throws(() => mutation.parse({ operation: 'rank', items: [{ ref: crypto.randomUUID(), rank: 0 }] }))
})
test('tool approval is one-shot and never accepted from arguments', async () => {
  const { owner, board, state, change, written } = await fixture()
  const tools = {},
    exec = { agent: owner, signal, callId: 'mock' }
  let decision = 'rejected',
    asked,
    dispose,
    route
  register(
    {
      tools: { register: (t) => (tools[t.name] = t) },
      connection: { fetch: { register: (r) => (route = r) } },
      approval: {
        request: async (req) => {
          asked = req
          return decision
        },
      },
      effect: (setup) => {
        dispose = setup()
      },
    },
    board,
  )
  assert.deepEqual(Object.keys(tools), ['one_thu_search', 'one_thu_action', 'one_thu_campus'])
  const search = JSON.parse(await tools.one_thu_search.execute(q, exec))
  assert.equal(search.status, 'ok')
  assert.equal(search.rows[0].courseCode, '1001')
  assert.equal(search.rows[0].section, '01')
  assert.equal(search.total, 3)
  const run = (args) => tools.one_thu_action.execute(args, exec)
  const items = [{ ref: change.items[0].ref }]
  for (const [args, hint] of [
    [{ operation: 'enroll', items }, /items.*flag.*rank/],
    [{ operation: 'reserve', items }, /start.*end/],
    [{ operation: 'drop', items: [...items, ...items] }, /items.*一项/],
  ]) {
    await assert.rejects(run(args), (error) => {
      const failure = JSON.parse(error.message)
      assert.equal(failure.kind, 'input')
      assert.match(failure.message, hint)
      assert.ok(!failure.example && !error.message.includes(items[0].ref))
      return true
    })
  }
  await assert.rejects(run({ ...change, approved: true }))
  await assert.rejects(run({ ...change, PRIVATE_EXTRA: 'secret' }), (error) => {
    const failure = JSON.parse(error.message)
    assert.equal(failure.status, 'error')
    assert.equal(failure.kind, 'input')
    assert.doesNotMatch(error.message, /PRIVATE_EXTRA|secret|[a-f0-9]{8}-/)
    return true
  })
  assert.equal(asked, undefined)
  for (decision of ['rejected', 'unavailable', 'cancelled', 'allow', 'approved']) {
    const text = await run(change)
    assert.match(text, /未执行/)
    const receipt = JSON.parse(text)
    assert.equal(receipt.status, 'denied')
    assert.equal(receipt.completedCount, 0)
    assert.deepEqual(tools.one_thu_action.output.render(change, text), [{ type: 'text', text }])
    assert.match(asked.reason, /课程1001/)
    assert.equal(written.length, 0)
  }
  decision = 'allowed-once'
  const receipt = JSON.parse(await run(change))
  assert.equal(receipt.status, 'uncertain')
  assert.equal(receipt.completedCount, 1)
  assert.equal(receipt.uncertain, true)
  assert.ok(!receipt.completed)
  assert.equal(written.length, 2)
  const bad = await route.fetch(new Request('http://localhost/', { method: 'POST', body: '{}' }))
  assert.equal(bad.status, 400)
  await dispose()
  assert.equal(state.closed, true)
  await assert.rejects(board.read(owner, login, signal))
})
test('all four availability payloads become distinct actions', () => {
  const date = beijing(1)
  const cases = [
    [
      'seat',
      {
        libraries: [
          {
            name: '北馆',
            floors: [
              {
                name: '1F',
                sections: [{ id: 5, name: 'A区', segment: 2, available: 3, total: 8, valid: true }],
              },
            ],
          },
        ],
      },
      ['open'],
    ],
    [
      'sport',
      {
        available: [{ sceneUuid: 'abc', sceneName: '羽毛球', date, beginTime: '09:00', endTime: '10:00' }],
        lottery: [
          { plans: [{ title: '晚场', lotteryUuid: 'abc', dates: [{ date, unAvailableStatus: 0 }] }] },
        ],
      },
      ['sport', 'lottery'],
    ],
    [
      'space',
      { rooms: [{ devId: 9, devName: '北馆 1', kindName: '单人间', available: ['09:00–12:00'] }] },
      ['reserve'],
    ],
    ['room', { rooms: [{ id: 'C200', name: 'C200', free: { [date]: [['09:00', '12:00']] } }] }, ['reserve']],
  ]
  for (const [area, data, expected] of cases) {
    data.token = 'synthetic'
    const result = project({ area, action: 'search', date }, data)
    assert.deepEqual(
      result.options.flatMap((o) => o.row.actions),
      expected,
    )
    assert.ok(!JSON.stringify(result).includes('synthetic'))
  }
})
test('declines a new course conflict that was absent from the approved preview', async () => {
  const { board, owner, change, state, written } = await fixture()
  const preview = await board.prepare(owner, { operation: 'enroll', items: [change.items[0]] }, signal)
  state.mine = [row('2001')]
  await assert.rejects(board.confirm(owner, preview.ticket, signal), /冲突|重新预览/)
  assert.deepEqual(written, [])
})
test('automatic and manual status checks do not contend with each other or claim the course lock', async () => {
  const gate = Promise.withResolvers()
  const board = new Board(
    {
      portal: {
        status: async () => {
          await gate.promise
          return { connected: true }
        },
      },
      query: async () => ({ rows: [] }),
    },
    {},
  )
  const calls = [login, login, q].map((req) => board.read({}, req, signal))
  gate.resolve()
  const [auto, manual, search] = await Promise.all(calls)
  assert.deepEqual(manual, auto)
  assert.equal(manual.connected, true)
  assert.deepEqual(search.rows, [])
  const previous = board.read({}, login, signal)
  board.invalidate()
  await assert.rejects(previous, { name: 'AbortError' })
})
test('an expired target cannot be used after a slow preflight read', async () => {
  const { board, owner, change, written } = await fixture()
  const preview = await board.prepare(owner, change, signal)
  board.courses.query = async () => {
    board.refs.get(change.items[0].ref).expires = 0
    return { rows: [] }
  }
  await assert.rejects(board.confirm(owner, preview.ticket, signal), /过期|超时/)
  assert.deepEqual(written, [])
})
