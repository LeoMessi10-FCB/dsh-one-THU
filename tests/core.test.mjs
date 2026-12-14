import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const { Board, register, project, decode, Reservations, mutation, query, beijing, Notice } = lib
const signal = new AbortController().signal
const q = { area: 'course', action: 'search', semester: '2026-2027-1', keyword: '课' }
const row = (code, seq = '01') => ({
  ref: '',
  title: '课程' + code,
  info: '可选',
  detail: code + ' / ' + seq,
  actions: ['enroll'],
  course: { code, seq, spans: [{ day: 1, begin: 480, end: 575 }], name: '课程' + code, flag: 'bx' },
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
    [q.semester, '1001', 'enroll', 'bx', 1, false],
    [q.semester, '1002', 'enroll', 'bx', 2, false],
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
      on: (_, fn) => {
        dispose = fn
      },
    },
    board,
  )
  assert.deepEqual(Object.keys(tools), ['one_thu_search', 'one_thu_action', 'one_thu_campus'])
  const search = JSON.parse(await tools.one_thu_search.execute(q, exec))
  assert.equal(search.total, 3)
  const run = (args) => tools.one_thu_action.execute(args, exec)
  await assert.rejects(run({ ...change, approved: true }))
  assert.equal(asked, undefined)
  for (decision of ['rejected', 'unavailable', 'cancelled', 'allow', 'approved']) {
    assert.match(await run(change), /未执行/)
    assert.match(asked.reason, /课程1001/)
    assert.equal(written.length, 0)
  }
  decision = 'allowed-once'
  await run(change)
  assert.equal(written.length, 2)
  const bad = await route.fetch(new Request('http://localhost/', { method: 'POST', body: '{}' }))
  assert.equal(bad.status, 400)
  await dispose()
  assert.equal(state.closed, true)
  await assert.rejects(board.read(owner, login, signal))
})
test('room cancellation, draft deletion and seat cancellation bind exact IDs', async () => {
  for (const [area, action, op, data] of [
    [
      'room',
      'mine',
      'revoke',
      { items: [{ id: 'abcd', 库: 'pending', subject: '社团', records: [], created: '昨天' }] },
    ],
    [
      'room',
      'drafts',
      'remove',
      { items: [{ id: 'abcd', 库: 'draft', subject: '社团', records: [], created: '昨天' }] },
    ],
    [
      'seat',
      'mine',
      'cancel',
      {
        bookings: [{ id: '1234', space: '北馆', start: '08:00', end: '09:00', status: '未开始', no: '1234' }],
      },
    ],
  ]) {
    const v = new Reservations({}),
      args = []
    v.run = async (_, a) => {
      if (a[0] === op || a[0] === 'cancel') {
        args.push(a)
        return a.includes('--yes') ? { success: true, ok: true } : { dryRun: true }
      }
      return data
    }
    const owner = {},
      board = new Board({}, v)
    const { rows } = await board.read(owner, { action, area }, signal)
    const p = await board.prepare(owner, { operation: op, items: [{ ref: rows[0].ref }] }, signal)
    assert.equal(args.length, 1)
    assert.ok(!args[0].includes('--yes'))
    if (op === 'revoke') assert.match(p.preview, /撤销申请并删除草稿/)
    const result = await Promise.allSettled([
      board.confirm(owner, p.ticket, signal),
      board.confirm(owner, p.ticket, signal),
    ])
    assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal(args.length, 2)
    assert.deepEqual(args[1], [...args[0], '--yes'])
  }
})
test('all four availability payloads become distinct actions', () => {
  const date = beijing()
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
    ['room', { rooms: [{ name: 'C200', free: { [date]: [['09:00', '12:00']] } }] }, ['reserve']],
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
test('no arbitrary diagnostic leaks, preserve partial result identifiers', () => {
  assert.throws(
    () => decode('sport', 'orders', 1, '{"message":"secret-value"}', 'secret-value'),
    (e) => !e.message.includes('secret-value'),
  )
  assert.throws(() => decode('room', 'apply', 1, '{"ok":false,"ticket_id":"R_123"}', ''), /R_123/)
  assert.throws(
    () => decode('room', 'cancel', 1, '{"ok":false,"ticket_id":"R_123","revoked":true}', ''),
    /已撤销/,
  )
  assert.throws(() => decode('seat', 'cancel', 0, 'unknown', ''))
  assert.throws(() => decode('space', 'orders', 2, '', ''), /登录/)
})
test('room window and member validation happen before helper writes', async () => {
  const v = new Reservations({})
  let calls = 0
  v.run = async () => {
    calls++
    return { dryRun: true, dev: '一间', memberCount: 2 }
  }
  const o = {
    row: { actions: ['reserve'], title: '一间', start: '09:00', end: '12:00' },
    id: '23',
    kind: '双人间',
  }
  const act = (opts) =>
    v.change(
      { area: 'space', date: beijing() },
      o,
      { operation: 'reserve', start: '09:00', end: '11:00', ...opts },
      false,
      signal,
    )
  await assert.rejects(act({ end: '13:00' }))
  await assert.rejects(act({ members: ['12345', '12345'] }))
  assert.equal(calls, 0)
  await act({ members: ['12345'] })
  assert.equal(calls, 1)
})
