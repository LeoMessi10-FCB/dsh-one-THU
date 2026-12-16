import { test } from 'node:test'
import assert from 'node:assert/strict'
import { lib } from './runtime.mjs'
const { Board, Reservations, beijing, vacancy } = lib
const date = beijing(1)
const signal = new AbortController().signal
const owner = {}
const success = (data) => ({ code: 0, data })
const timestamp = (t) => Date.parse(date + 'T' + t + ':00+08:00')
const plan = (board, ref, operation, extra = {}) =>
  board.prepare(owner, { operation, items: [{ ref }], ...extra }, signal)
const confirm = (board, p) => board.confirm(owner, p.ticket, signal)
const read = async (board, area, action, opts = {}) =>
  (await board.read(owner, { area, action, date, ...opts }, signal)).rows
const boardFor = (portal) => new Board({}, new Reservations(portal))
test('venue occupancy uses Beijing time and rejects invalid dates in any machine timezone', () => {
  const previous = process.env.TZ
  try {
    process.env.TZ = 'UTC'
    const windows = [['08:00:00', '12:00']]
    for (const start of [
      date + ' 09:00:00',
      date + 'T09:00+08:00',
      date + 'T01:00:00Z',
      timestamp('09:00') / 1000,
    ]) {
      assert.deepEqual(vacancy(date, windows, [{ start, end: timestamp('10:00') }]), [
        ['08:00', '09:00'],
        ['10:00', '12:00'],
      ])
    }
    for (const start of ['2026-02-30 09:00', date + ' 24:30', null, [timestamp('09:00')]]) {
      assert.throws(() => vacancy(date, windows, [{ start, end: timestamp('10:00') }]), /无法确认记录时间/)
    }
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('availability subtracts adjacent or overlapping occupied slots, preserving separate windows', () => {
  const ranges = vacancy(
    date,
    [
      ['08:00', '12:00'],
      ['14:00', '18:00'],
    ],
    [
      { start: timestamp('10:00'), end: timestamp('11:00') },
      { start: timestamp('09:00'), end: timestamp('10:30') },
      { start: timestamp('15:00'), end: timestamp('17:50') },
    ],
  )
  assert.deepEqual(ranges, [
    ['08:00', '09:00'],
    ['11:00', '12:00'],
    ['14:00', '15:00'],
  ])
  assert.throws(() => vacancy(date, [['09:00', '11:00']], [{ start: '?', end: 0 }]))
})
test('library room rechecks availability and exact members before a single submission', async () => {
  const writes = []
  let kindClass = 4
  const room = {
    devId: 42,
    devName: 'A',
    openTimes: [{ openStartTime: '08:00', openEndTime: '20:00' }],
    minUser: 2,
    maxUser: 3,
    resvInfo: [],
  }
  const board = boardFor({
    async json(site, path, s, options) {
      assert.equal(site, 'space')
      if (path.endsWith('roomMenu')) return success([{ kindId: 1, kindName: '研讨间', kindClass }])
      if (path.includes('/reserve?')) return success([room])
      if (path.includes('/auth/userInfo')) return success({ accNo: 12 })
      if (path.includes('/account/getMembers')) return success([{ studentId: '12345', accNo: 34 }])
      writes.push(options.body)
      return success(1)
    },
  })
  const [r] = await read(board, 'space', 'search')
  const change = { start: '09:00', end: '10:00', members: ['12345'] }
  await assert.rejects(plan(board, r.ref, 'reserve', { ...change, end: '22:00' }))
  await assert.rejects(plan(board, r.ref, 'reserve', { ...change, members: ['54321'] }))
  const p = await plan(board, r.ref, 'reserve', change)
  assert.deepEqual(writes, [])
  assert.equal((await confirm(board, p)).completed.length, 1)
  assert.deepEqual(writes[0].resvMember, ['12', '34'])
  assert.equal(writes[0].sysKind, 4)
  const [sameLabel] = await read(board, 'space', 'search')
  const approved = await plan(board, sameLabel.ref, 'reserve', change)
  kindClass = 7
  const changed = await confirm(board, approved)
  assert.deepEqual(changed.completed, [])
  assert.match(changed.lines.join(), /已变化/)
  assert.equal(writes.length, 1)
  await assert.rejects(confirm(board, approved), /已使用或过期/)
  kindClass = 4
  const [next] = await read(board, 'space', 'search')
  const p2 = await plan(board, next.ref, 'reserve', change)
  room.resvInfo.push({ startTime: timestamp('09:30'), endTime: timestamp('10:00') })
  assert.ok((await confirm(board, p2)).uncertain)
  assert.equal(writes.length, 1)
})
test('activity application does not remove a draft if the second step was not confirmed', async () => {
  const steps = []
  const board = boardFor({
    async json(site, path, s, options) {
      if (path.endsWith('/rooms'))
        return { value: [{ name: '讨论厅', id: 'r1', capacity: 10, location: 'C楼' }] }
      if (path.endsWith('semesters')) return [{ start: '2020-01-01', end: '2099-01-01', id: 'term' }]
      if (!options.body) return { value: [] }
      steps.push(path)
      if (path.endsWith('/apply')) throw Error('private server response')
      return { id: 'a1' }
    },
  })
  const [room] = await read(board, 'room', 'search')
  const p = await plan(board, room.ref, 'reserve', {
    start: '11:00',
    end: '12:00',
    participants: 4,
    subject: '组会',
    usage: '讨论',
    organizer: '社团',
    type: '社团活动',
  })
  assert.equal(steps.length, 0)
  const result = await confirm(board, p)
  assert.deepEqual(steps, ['/v2/api/activity/room-tickets', '/v2/api/activity/room-tickets/a1/apply'])
  assert.match(result.lines[0], /a1.*未确认/)
  assert.doesNotMatch(JSON.stringify(result), /private/)
})
test('unverified room times stay visible without issuing cancellation or removal actions', () => {
  const order = {
    resvId: 'abc',
    kindName: '讨论',
    resvBeginTime: date + ' 09:00:01',
    resvEndTime: date + ' 10:00:00',
  }
  const space = (end) =>
    lib.project({ area: 'space', action: 'mine' }, { orders: [{ ...order, resvEndTime: end }] }).options[0]
      .row
  assert.equal(space(order.resvEndTime).detail, date + ' 09:00:01 – ' + date + ' 10:00')
  assert.deepEqual(space(order.resvEndTime).actions, ['cancel'])
  for (const end of [undefined, '2026-02-30 10:00', date + ' 08:00', date + ' 09:00:01']) {
    assert.deepEqual(space(end).actions, [])
    assert.match(space(end).detail, /待核对/)
  }
  for (const stage of ['draft', 'pending']) {
    const item = { id: 'abc', stage, records: [{ start: timestamp('09:00'), end: 'unknown' }] }
    const { row } = lib.project(
      { area: 'room', action: stage === 'draft' ? 'drafts' : 'mine' },
      { items: [item] },
    ).options[0]
    assert.deepEqual(row.actions, [])
    assert.match(row.detail, /待核对/)
  }
})

test('draft deletion and revoke bind the verified ID and reject concurrent replay', async () => {
  for (const op of ['remove', 'revoke']) {
    const actions = []
    const board = boardFor({
      async json(site, path, s, opts) {
        if (opts.body) {
          actions.push(path.split('/').slice(-2).join('/'))
          return { empty: true }
        }
        if (path.includes('rejected')) return { value: [] }
        return { value: [{ id: 'myTicket', subject: '演讲', created: '2026-11-10', records: [] }] }
      },
    })
    const [r] = await read(board, 'room', op === 'remove' ? 'drafts' : 'mine')
    const p = await plan(board, r.ref, op)
    assert.match(p.lines.join(' '), /无法恢复/)
    assert.deepEqual(actions, [])
    const done = await Promise.allSettled([confirm(board, p), confirm(board, p)])
    assert.equal(done.filter((r) => r.status === 'fulfilled').length, 1)
    assert.deepEqual(actions, op === 'remove' ? ['myTicket/remove'] : ['myTicket/revoke', 'myTicket/remove'])
  }
})

test('seat searches batch floors, drain reads before one shared renewal, retry only expired floors and preserve order', async () => {
  let active = 0,
    peak = 0,
    renewals = 0
  const reads = []
  const ok = (childArea) => ({ status: 1, data: { list: { childArea } } })
  const board = boardFor({
    async json(site, path) {
      if (path.endsWith('/35'))
        return ok([1, 2, 3, 4, 5, 6].map((id) => ({ id, type: 0, isValid: id !== 5, name: '楼层' + id })))
      const floor = Number(path.split('/')[3])
      reads.push(floor)
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setTimeout(resolve, floor === 2 ? 25 : 2))
      active--
      if (!renewals && [1, 3].includes(floor)) return { status: 0, msg: '登录已过期' }
      return ok([
        {
          id: 10 + floor,
          type: 1,
          name: '区域' + floor,
          isValid: 1,
          TotalCount: 10,
          UnavailableSpace: floor,
          area_times: { data: { list: [{ id: floor + 80 }] } },
        },
      ])
    },
    async reconnectSeat() {
      assert.equal(active, 0)
      renewals++
    },
  })
  const rows = await read(board, 'seat', 'search', { library: '35' })
  assert.equal(peak, 3)
  assert.equal(renewals, 1)
  assert.deepEqual(reads, [1, 2, 3, 1, 3, 4, 6])
  assert.deepEqual(
    rows.map((r) => r.title),
    ['区域1', '区域2', '区域3', '区域4', '区域6'],
  )
  assert.match(rows[1].info, /空座 8 \/ 10/)
  assert.equal(active, 0)
})
test('a failed floor drains its batch before returning without renewing, issuing references or starting later floors', async () => {
  const reads = []
  let active = 0
  const board = boardFor({
    async json(site, path) {
      if (path.endsWith('/35'))
        return {
          status: 1,
          data: {
            list: { childArea: [1, 2, 3, 4].map((id) => ({ id, type: 0, isValid: 1, name: '楼' + id })) },
          },
        }
      const floor = Number(path.split('/')[3])
      reads.push(floor)
      if (floor === 1) return { status: 0, msg: '登录已过期' }
      if (floor === 2) throw Error('service unavailable')
      active++
      await new Promise((resolve) => setTimeout(resolve, 15))
      active--
      return { status: 1, data: { list: { childArea: [] } } }
    },
    async reconnectSeat() {
      assert.fail('unexpected renewal')
    },
  })
  await assert.rejects(read(board, 'seat', 'search'), /service unavailable/)
  assert.equal(active, 0)
  assert.deepEqual(reads, [1, 2, 3])
  assert.equal(board.refs.size, 0)
})
test('seat snapshot keeps good floors without references while verification still stops the read', async () => {
  let problem = new Error('private')
  const ok = (childArea) => ({ status: 1, data: { list: { childArea } } })
  const board = boardFor({
    async json(_site, path) {
      if (path.endsWith('/35'))
        return ok([1, 2, 3, 4].map((id) => ({ id, name: '楼层' + id, type: 0, isValid: 1 })))
      const id = Number(path.split('/')[3])
      if (id === 2) throw problem
      return ok([
        {
          id,
          type: 1,
          isValid: 1,
          name: '区域' + id,
          TotalCount: 20,
          UnavailableSpace: 2,
          area_times: { data: { list: [{ id: 5 }] } },
        },
      ])
    },
  })
  const query = () =>
    board.read(
      {},
      { area: 'seat', action: 'search', date: lib.beijing(), library: '35' },
      AbortSignal.timeout(4000),
      'snapshot',
    )
  const data = await query()
  assert.equal(data.rows.length, 3)
  assert.ok(data.rows.every((r) => !r.ref && !r.actions.length && r.snapshot.available === 18))
  assert.equal(board.refs.size, 0)
  assert.ok(data.incompleteSources.length)
  assert.match(data.message, /1个楼层/)
  assert.doesNotMatch(JSON.stringify(data), /private/)
  problem = new lib.ServiceVerification('请验证')
  await assert.rejects(query(), lib.ServiceVerification)
})
test('an ambiguous revoke response stops before removing a draft', async () => {
  const writes = []
  const b = boardFor({
    async json(site, path, s, opts) {
      if (!opts.body)
        return { value: path.includes('pending') ? [{ id: 'a1', subject: '讨论', created: date }] : [] }
      writes.push(path)
      return { message: 'unknown' }
    },
  })
  const [entry] = await read(b, 'room', 'mine')
  const result = await confirm(b, await plan(b, entry.ref, 'revoke'))
  assert.equal(result.uncertain, true)
  assert.deepEqual(writes, ['/v2/api/activity/room-tickets/a1/revoke'])
})
test('sports draws are bound to one date, cancellation needs a fresh matching record', async () => {
  const submitted = []
  let instance = 'lot1',
    title = '羽毛球',
    resvTime = { startTime: date + ' 13:00:00', endTime: date + ' 14:00:00' }
  const b = boardFor({
    async json(site, path, s, opts) {
      if (path.includes('/scene/list')) return success([{ sceneName: '羽毛球', uuid: 'scene' }])
      if (path.includes('/scene/detail')) return success({ sceneUseType: 2 })
      if (path.includes('/lottery/scene')) return success(true)
      if (path.includes('/lottery/plans')) return success([{ lotteryUuid: 'p' }])
      if (path.includes('/plan/detail'))
        return success({
          lotteryTitle: '午场',
          instanceDetailVos: [
            {
              lotteryDevDate: date,
              instanceUuid: instance,
              unAvailableStatus: 0,
              paymentTime: '17:00',
              lotteryTime: '10:00',
            },
          ],
        })
      if (path.endsWith('/reserveRecord')) return success([{ resvUuid: 'uuid', sceneName: title, resvTime }])
      if (path.endsWith('/instance') || path.endsWith('/cancelReserve')) submitted.push(opts.body)
      return success([])
    },
  })
  const signup = async () =>
    plan(b, (await read(b, 'sport', 'search', { keyword: '羽毛' }))[0].ref, 'lottery')
  const p = await signup()
  instance = 'lot2'
  assert.ok((await confirm(b, p)).uncertain)
  assert.deepEqual(submitted, [])
  assert.equal((await confirm(b, await signup())).completed.length, 1)
  assert.deepEqual(submitted, [{ instanceUuids: ['lot2'] }])
  const order = await plan(b, (await read(b, 'sport', 'mine'))[0].ref, 'cancel')
  title = '网球'
  await assert.rejects(confirm(b, order), /相同记录/)
  const next = await plan(b, (await read(b, 'sport', 'mine'))[0].ref, 'cancel')
  resvTime = { ...resvTime, endTime: date + ' 15:00:00' }
  await assert.rejects(confirm(b, next), /相同记录/)
  assert.equal(submitted.length, 1)
})
test('seat map is scoped to the selected segment, no automatic seat selection', async () => {
  const opened = []
  const b = boardFor({
    async json(site, path) {
      const childArea = path.endsWith('/35')
        ? [{ id: 1, isValid: 1, type: 0, name: '一层' }]
        : [
            {
              id: 2,
              isValid: 1,
              type: 1,
              TotalCount: 80,
              UnavailableSpace: 22,
              name: '自习室',
              area_times: { data: { list: [{ id: 45 }] } },
            },
          ]
      return { status: 1, data: { list: { childArea } } }
    },
    async show(site, path) {
      opened.push([site, path])
    },
  })
  const [r] = await read(b, 'seat', 'search', { library: '35' })
  assert.match(r.info, /58/)
  const p = await plan(b, r.ref, 'open')
  assert.equal(opened.length, 0)
  await confirm(b, p)
  assert.match(opened[0][1], /^\/web\/seat3\?area=2&segment=45/)
})
test('negative sport cancellation receipts never report success or retry', async () => {
  for (const failure of [
    { code: 0, data: false },
    { code: 0, data: { success: false } },
    { code: 0, success: false },
  ]) {
    let writes = 0
    const b = boardFor({
      async json(site, path) {
        if (path.endsWith('/reserveRecord'))
          return success([{ resvUuid: 'u', sceneName: '篮球', resvTime: date }])
        writes++
        return failure
      },
    })
    const [entry] = await read(b, 'sport', 'mine')
    const result = await confirm(b, await plan(b, entry.ref, 'cancel'))
    assert.equal(writes, 1)
    assert.equal(result.completed.length, 0)
    assert.equal(result.uncertain, true)
  }
})
test('preserves exact library device IDs including leading zeros and long integers', async () => {
  for (const [id, expected] of [
    ['0042', '0042'],
    ['9007199254740993', '9007199254740993'],
    ['42', 42],
    ['2e3', '2e3'],
  ]) {
    let posted
    const b = boardFor({
      async json(site, path, s, opts) {
        if (path.endsWith('roomMenu')) return success([{ kindId: 1, kindName: '研讨间' }])
        if (path.includes('/reserve?'))
          return success([
            { devId: id, devName: 'A', openStart: '08:00', openEnd: '20:00', minUser: 1, maxUser: 3 },
          ])
        if (path.endsWith('/auth/userInfo')) return success({ accNo: 12 })
        posted = opts.body
        return success(1)
      },
    })
    const [r] = await read(b, 'space', 'search')
    const done = await confirm(b, await plan(b, r.ref, 'reserve', { start: '10:00', end: '11:00' }))
    assert.equal(done.completed.length, 1)
    assert.deepEqual(posted.resvDev, [expected])
  }
})
