import { load } from 'cheerio/slim'
import { z } from 'zod'
import { recordsSchema as many, check, hm, Notice, type Change, type Query } from './input.ts'
import { groupSessions, courtSessions, normalizeSport } from './sports-page.ts'
import { beijing, libraries, sportServices } from './shared.ts'
import type { Portal } from './portal.ts'
import type { Option } from './reservations.ts'

type Data = Record<string, any>
const records = (r: any) =>
  many.parse(Array.isArray(r) ? r : (r?.records ?? r?.value ?? r?.list ?? r?.dataList ?? r?.rows))
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,96}$/)
const key = (value: unknown) => identifier.parse(String(value ?? ''))
const pad = (x: number) => String(x).padStart(2, '0')
const at = (minutes: number) => pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60)
const minute = (clock: string) => {
  const t = hm.parse(clock?.replace(/^(\d\d:\d\d):00$/, '$1'))
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(-2))
}
const midnight = (date: string) => Date.parse(date + 'T00:00:00+08:00')
const instant = (d: unknown) => {
  const n = /^\d{10,13}$/.test(String(d))
    ? Number(d) * (String(d).length === 10 ? 1000 : 1)
    : Date.parse(String(d))
  check(Number.isFinite(n), '无法确认记录时间，已停止。')
  return n
}

// Sweep the ordered booking boundaries independently for each opening window.
export function vacancy(date: string, windows: string[][], busy: Data[], advance = 0) {
  const base = midnight(date)
  const blocked = busy
    .map((b) => {
      const a = instant(b.startTime ?? b.start),
        z = instant(b.endTime ?? b.end)
      check(a < z, '占用记录时间错误。')
      return [Math.floor((a - base) / 60000), Math.ceil((z - base) / 60000)]
    })
    .sort(([a], [b]) => a - b)
  const slots: string[][] = []
  for (const [left, right] of windows) {
    let start = Math.max(minute(left), Math.ceil((Date.now() - base) / 60000) + advance)
    const end = right === '24:00' ? 1439 : minute(right)
    for (const [a, b] of blocked) {
      if (a >= end) break
      if (a - start >= 30) slots.push([at(start), at(a)])
      start = Math.max(start, b)
    }
    if (end - start >= 30) slots.push([at(start), at(end)])
  }
  return slots
}
export function seatBookings(html: string) {
  const $ = load(html)
  const bookings = $('tr[id^=list_]')
    .toArray()
    .map((row) => {
      const [no, space, start, end, status] = $(row)
        .children('td')
        .toArray()
        .map((cell) => $(cell).text().trim())
      check(space && start && end, '未能核对座位预约记录。')
      return { id: key($(row).attr('id')?.slice(5)), no, space, start, end, status }
    })
  check(
    bookings.length || /暂无预约|我的预约|预约记录/.test($('body').text() || $.root().text()),
    '座位预约记录不可用，请检查校园登录。',
  )
  return { bookings }
}

class WebSportsRequired extends Notice {}
export class VenueAccess {
  constructor(private readonly portal: Portal) {}
  private async venue(site: 'space' | 'sport', path: string, s: AbortSignal, body?: object) {
    const base = site === 'space' ? '/ic-web/' : '/venue/site/api/'
    const envelope = await this.portal.json(site, base + path, s, { body, client: true })
    if (site === 'sport' && String(envelope?.errorCode) === '1130002')
      throw new WebSportsRequired('学校仅允许通过场馆页面操作，请在校园窗口核对。')
    check(
      envelope?.code === 0 && !envelope.errorCode && envelope.success !== false && !envelope.error,
      '校方场馆服务未确认请求，请检查校园窗口的授权和开放状态。',
    )
    return envelope.data
  }
  private space(path: string, s: AbortSignal) {
    return this.venue('space', path, s)
  }
  // A false read is legitimate for e.g. lottery/scene. A negative receipt
  // must never be treated as success, even under an outer code of zero.
  private async submit(site: 'sport' | 'space', path: string, s: AbortSignal, body: object) {
    const receipt = await this.venue(site, path, s, body)
    check(
      receipt !== false && receipt?.success !== false && !receipt?.error && !receipt?.errorCode,
      '校方未确认操作成功，请核对最新记录。',
    )
  }
  private sport(path: string, s: AbortSignal, body?: object) {
    return this.venue('sport', path, s, body)
  }
  private async room(path: string, s: AbortSignal, body?: object) {
    const response = await this.portal.json('room', '/v2/api/' + path, s, { body })
    check(
      response &&
        response.success !== false &&
        !response.error &&
        (!response.code || [200, 201, 204].includes(response.code)),
      '活动室服务未接受请求，请核对网页访问权限。',
    )
    if (body) {
      check(
        response.empty === true ||
          response.success === true ||
          [0, 200, 201, 204].includes(response.code) ||
          (path === 'activity/room-tickets' && response.id),
        '活动室操作未收到明确回执，请核对申请和草稿。',
      )
    }
    return response
  }
  private async applications(states: string[], s: AbortSignal) {
    const items: Data[] = []
    for (const state of states) {
      for (let offset = 0; offset < 500; offset += 50) {
        const batch = records(
          await this.room('activity/room-tickets?state=' + state + '&skip=' + offset + '&top=50', s),
        )
        for (const item of batch) items.push({ ...item, stage: state })
        if (batch.length < 50) break
        check(offset < 450, '活动室申请过多，无法确认已取得所有记录。')
      }
    }
    return items
  }
  private async activityRooms(q: Query, s: AbortSignal) {
    const date = q.date!
    check(date <= beijing(14), '活动室请查询两周内的日期。')
    const all = records(await this.room('activity/rooms', s))
    const filtered = all.filter((r) => !q.keyword || [r.name, r.location].join(' ').includes(q.keyword))
    const rooms = []
    for (const r of filtered.slice(0, 24)) {
      const early = String(r.location).includes('胜因院22号')
      if (early && date < beijing(3)) continue
      const taken = records(await this.room('activity/rooms/' + key(r.id) + '/records', s))
      const slots = vacancy(date, early ? [['09:00', '21:00']] : [['07:00', '23:00']], taken, early ? 0 : 240)
      rooms.push({
        id: r.id,
        name: r.name,
        capacity: r.capacity,
        location: r.location,
        free: { [date]: slots },
      })
    }
    return { rooms, partial: filtered.length > 24 }
  }
  private async spaces(q: Query, s: AbortSignal) {
    const rooms = []
    const menu = records(await this.space('roomMenu', s))
    let failed = 0,
      successful = 0
    for (const kind of menu) {
      if (q.keyword && !kind.kindName?.includes(q.keyword)) continue
      const sysKind = Number(kind.kindClass) || 1
      const params = new URLSearchParams({
        resvDates: q.date!.replaceAll('-', ''),
        kindIds: key(kind.kindId ?? kind.uuid),
        sysKind: String(sysKind),
      })
      let devices: Data[]
      try {
        devices = records(await this.space('reserve?' + params, s))
        successful++
      } catch (e) {
        s.throwIfAborted()
        if (!(e instanceof Notice)) throw e
        failed++
        continue
      }
      for (const r of devices) {
        const hours =
          Array.isArray(r.openTimes) && r.openTimes.length
            ? r.openTimes.map((s: Data) => [s.openStartTime, s.openEndTime])
            : [[r.openStart, r.openEnd]]
        if (!hours[0][0] || !hours[0][1]) continue
        const free = vacancy(q.date!, hours, many.parse(r.resvInfo ?? []))
        rooms.push({
          devId: r.devId,
          devName: r.devName,
          kindName: kind.kindName,
          sysKind,
          minUser: r.minUser,
          maxUser: r.maxUser,
          available: free.map((pair) => pair.join('–')),
        })
      }
    }
    check(!failed || successful, '没有房间类型返回可核对的时段，请检查学校服务和授权。')
    return { rooms, failed }
  }
  private async seats(q: Query, s: AbortSignal) {
    const selected = q.library ?? '35'
    let refreshed = false
    const areas = async (path: string) => {
      const get = () => this.portal.json('seat', '/api.php/v3areas/' + path, s)
      let result = await get()
      // Only repeat this read if the server explicitly expired the seat session.
      if (!refreshed && result?.status === 0 && /登录.*(超时|过期|失效)/.test(result.msg)) {
        refreshed = true
        await this.portal.reconnectSeat(s)
        result = await get()
      }
      check(result?.status === 1, '无法加载图书馆楼层。')
      return many.parse(result.data?.list?.childArea)
    }
    const floors = []
    for (const floor of await areas(selected)) {
      if (floor.type !== 0 || !floor.isValid) continue
      const sections = []
      for (const r of await areas(key(floor.id) + '/date/' + q.date)) {
        if (r.type !== 1) continue
        const period = r.area_times?.data?.list?.[0]
        sections.push({
          name: r.name,
          id: r.id,
          valid: r.isValid === 1,
          total: r.TotalCount,
          available: r.TotalCount - r.UnavailableSpace,
          segment: period?.id,
          from: period?.startTime,
          to: period?.endTime,
        })
      }
      floors.push({ name: floor.name, sections })
    }
    return { libraries: [{ name: libraries[Number(selected) as keyof typeof libraries], floors }] }
  }
  private async draw(plan: string, date: string, s: AbortSignal) {
    const data = await this.sport('lottery/plan/detail?lotteryUuid=' + key(plan), s)
    const choice = many
      .parse(data.instanceDetailVos)
      .find((x) => x.lotteryDevDate === date && x.unAvailableStatus === 0)
    return { title: data.lotteryTitle, venue: data.reserveSiteName, choice }
  }
  private async sports(q: Query, s: AbortSignal) {
    check(q.keyword, '请填写运动或场馆。')
    const available: Data[] = [],
      lottery: Data[] = [],
      errors: string[] = []
    let catalog
    try {
      catalog = await this.sport('site/scene/list', s)
    } catch (e) {
      // Only the initial read can fall back on a browser transport failure.
      // A denied request, an interrupted session or a write must never retry.
      s.throwIfAborted()
      if (
        e instanceof Notice ||
        !(e instanceof Error) ||
        !/page\.evaluate|Failed to fetch|NetworkError|Execution context was destroyed/i.test(e.message) ||
        /closed|401|403/i.test(e.message)
      )
        throw e
      return this.portal.readSports(q, s, false)
    }
    const scenes = records(catalog).filter((r) =>
      normalizeSport(String(r.sceneName)).includes(normalizeSport(q.keyword!)),
    )
    let completed = 0
    for (const scene of scenes.slice(0, 10)) {
      const sceneUuid = key(scene.uuid),
        sceneName = scene.sceneName
      try {
        if (/游泳/.test(sceneName) || scene.resvKind === 'CROSS_RESERVE') {
          const cross = await this.sport('reserve/cross/detail', s, {
            siteUuid: sceneUuid,
            siteType: scene.siteType || scene.relatedType || 'DEV',
            reserveStartDate: q.date,
            reserveEndDate: q.date,
          })
          available.push(...groupSessions(many.parse(cross.groupReserveVos), q.date!, sceneUuid, sceneName))
        } else {
          // Independent read-only metadata for one scene. Drain all requests before
          // switching to the official page or releasing the area's operation lock.
          const metadata = await Promise.allSettled([
            this.sport('site/devKind/list?uuid=' + sceneUuid, s),
            this.sport('site/chooseByType?siteType=BUILDING&sceneUuid=' + sceneUuid, s),
            this.sport('site/scene/detail?uuid=' + sceneUuid, s),
          ])
          s.throwIfAborted()
          const failures = metadata.filter((r) => r.status === 'rejected')
          if (failures.length)
            throw (failures.find((r) => !(r.reason instanceof WebSportsRequired)) ?? failures[0]).reason
          const [deviceList, buildingList, detail] = metadata.map((r) =>
            r.status === 'fulfilled' ? r.value : undefined,
          )
          const devices = records(deviceList),
            buildings = records(buildingList)
          const mask = Number(detail.sceneUseType)
          const slots = await this.sport('reserve/current/page', s, {
            sceneUuid,
            reserveDate: q.date,
            pageNum: 1,
            pageSize: 100,
            searchValue: '',
            siteKindId: '',
            devKindUuid: devices[0]?.uuid ?? '',
            siteType: scene.relatedType || 'DEV',
            resvKind: 'CURRENT_RESERVE',
            classTypeUuid: buildings[0]?.uuid ?? '',
            classTypeEnum: 'BUILDING',
            sceneUseType:
              mask & 1 ? 'NORMAL' : mask & 2 ? 'SPORT_GROUP' : mask & 4 ? 'SPORT_PERSON' : 'SPORT_GROUP',
          })
          const courts = records(slots)
          available.push(...courtSessions(courts, q.date!, sceneUuid, sceneName, false))
          if (
            slots.total > courts.length ||
            courts.length === 100 ||
            buildings.length > 1 ||
            devices.length > 1
          )
            errors.push(sceneName)
        }
        completed++
      } catch (e) {
        s.throwIfAborted()
        if (e instanceof WebSportsRequired) throw e
        errors.push(sceneName)
      }
      // Draws do not identify an exact court or start and are not shown for these filters.
      if (q.court || q.start) continue
      try {
        if (!(await this.sport('lottery/scene?sceneUuid=' + sceneUuid, s))) continue
        const catalog = await this.sport('lottery/plans', s, {
          sceneUuid,
          siteIds: [],
          pageNum: 1,
          pageSize: 50,
          orderItems: 'lotterySort',
          orderRule: 'asc',
        })
        const plans = []
        for (const item of records(catalog)) {
          const plan = await this.draw(item.lotteryUuid, q.date!, s)
          if (plan.choice)
            plans.push({
              title: plan.title,
              venue: plan.venue,
              lotteryUuid: item.lotteryUuid,
              instance: plan.choice.instanceUuid,
              dates: [{ date: q.date, unAvailableStatus: 0 }],
            })
        }
        lottery.push({ sceneName, plans })
      } catch (e) {
        s.throwIfAborted()
        if (e instanceof WebSportsRequired) throw e
        errors.push(sceneName)
      }
    }
    check(
      !scenes.length || completed || lottery.some((x) => x.plans.length),
      '未能取得体育场馆时段，请检查校园窗口授权。',
    )
    return { available, lottery, errors, partial: scenes.length > 10 }
  }
  async read(q: Query, s: AbortSignal) {
    // Once this tab requires the official UI, avoid repeatedly issuing a
    // rejected direct read. The next tab/session negotiates independently.
    if (q.action === 'catalog') return this.portal.readSports(q, s, false)
    if (
      q.area === 'sport' &&
      q.action === 'search' &&
      q.keyword &&
      Object.values(sportServices).some((n) => n === q.keyword)
    ) {
      const directory = await this.portal.readSports({ ...q, action: 'catalog' }, s, false)
      check('entries' in directory, '未能核对体育服务入口。')
      return {
        ...directory,
        groups: [],
        entries: directory.entries?.filter((id) => sportServices[id] === q.keyword),
      }
    }
    if (q.area === 'sport' && this.portal.sportsWebOnly) return this.portal.readSports(q, s)
    try {
      return await this.query(q, s)
    } catch (e) {
      if (e instanceof WebSportsRequired && q.area === 'sport') return this.portal.readSports(q, s)
      throw e
    }
  }
  private async query(q: Query, s: AbortSignal): Promise<any> {
    if (q.action === 'lotteries') {
      const rows = records(await this.sport('lottery/instance/list?pageNum=1&pageSize=50', s))
      return { mine: rows.map((r) => ({ ...r, title: r.lotteryTitle, venue: r.reserveSiteName })) }
    }
    if (q.action === 'drafts') return { items: await this.applications(['draft'], s) }
    if (q.action === 'mine') {
      if (q.area === 'room') return { items: await this.applications(['pending', 'rejected'], s) }
      if (q.area === 'seat') return seatBookings(await this.portal.text('seat', '/user/index/book', s))
      if (q.area === 'sport')
        return records(await this.sport('reserve/reserveRecord', s, { pageNum: 1, pageSize: 50 }))
      const filter = new URLSearchParams({
        beginDate: beijing(-30),
        endDate: beijing(30),
        needStatus: '',
        page: '1',
        pageNum: '100',
        orderKey: 'gmt_create',
        orderModel: 'desc',
      })
      const result = await this.space('reserve/resvInfo?' + filter, s)
      return { orders: records(result), total: result.total }
    }
    if (q.area === 'room') return this.activityRooms(q, s)
    if (q.area === 'sport') return this.sports(q, s)
    return q.area === 'space' ? this.spaces(q, s) : this.seats(q, s)
  }
  async change(q: Query, o: Option, c: Change, commit: boolean, s: AbortSignal) {
    const { id, row } = o,
      date = q.date!
    const op = c.operation
    check(row.actions.includes(op), '此目标不支持所选操作。')
    if (op === 'guide') {
      check(o.service && row.title === sportServices[o.service], '请重新读取场馆目录。')
      if (!commit) return '只打开校方入口。使用须知、报名和付款请本人完成。'
      await this.portal.openSportService(o.service, s)
      return '已打开校方入口，未接受须知或提交报名。'
    }
    if (op === 'sport' || op === 'open') {
      if (!commit) return '将打开校方页面，请本人核对时段、选座、验证和付款。'
      if (op === 'sport') {
        check(row.start && row.end, '缺少预约时段，请重新查询。')
        await this.portal.openSport(key(id), row.title, date, row.start, row.end, s, o.target)
        return (
          '已打开学校页面并核对 ' +
          date +
          ' ' +
          row.start +
          ' – ' +
          row.end +
          (row.court ? ' · ' + row.court : '') +
          '，请本人选场、确认并按校方要求付款。未提交预约。'
        )
      } else {
        const params = new URLSearchParams({
          area: key(id),
          segment: key(o.segment),
          day: date,
          startTime: o.from || '08:00',
          endTime: o.to || '22:00',
        })
        await this.portal.show('seat', '/web/seat3?' + params, s)
      }
      return '已打开学校页面，请本人完成后查询预约记录。'
    }
    if (op === 'cancel') {
      if (!commit) return ''
      if (q.area === 'seat') await this.portal.cancelSeat(key(id), s)
      else if (q.area === 'sport')
        await this.submit('sport', 'reserve/cancelReserve', s, { resvUuid: key(id) })
      else if (q.area === 'space') await this.submit('space', 'reserve/delete', s, { uuid: key(id) })
      else throw new Notice('不支持的取消操作。')
      return '已取消预约'
    }
    if (op === 'remove' || op === 'revoke') {
      check(q.area === 'room', '无效的活动室目标。')
      if (!commit) return ''
      const ticket = 'activity/room-tickets/' + key(id)
      if (op === 'revoke') await this.room(ticket + '/revoke', s, { ticketId: id })
      try {
        await this.room(ticket + '/remove', s, {})
      } catch {
        throw new Notice(op === 'revoke' ? '申请已撤销，草稿删除未确认，请核对草稿箱。' : '删除结果未确认。')
      }
      return op === 'revoke' ? '已撤销并删除草稿' : '已删除草稿'
    }
    if (op === 'lottery') {
      const { title, choice } = await this.draw(id, date, s)
      check(choice && title === row.title && choice.instanceUuid === o.instance, '抽签场次已变化。')
      if (!commit) return '出签时间 ' + choice.lotteryTime + '，中签缴费期限 ' + choice.paymentTime
      await this.submit('sport', 'lottery/plan/instance', s, { instanceUuids: [key(choice.instanceUuid)] })
      return '已报名抽签，等待出签。'
    }
    check(
      op === 'reserve' && c.start && c.end && c.start >= row.start! && c.end <= row.end! && c.start < c.end,
      '请选择空闲区间内的起止时间。',
    )
    check(midnight(date) + minute(c.start) * 60000 > Date.now(), '所选时段已过。')
    if (q.area === 'space') {
      const members = c.members ?? []
      check(new Set(members).size === members.length, '成员不能重复。')
      check(minute(c.end) - minute(c.start) >= 30, '预约至少 30 分钟。')
      check(
        o.min != null && o.max != null && members.length + 1 >= o.min && members.length + 1 <= o.max,
        '人数与房间要求不符。',
      )
      const self = await this.space('auth/userInfo', s)
      const people = [key(self.accNo)]
      for (const id of members) {
        const candidates = records(await this.space('account/getMembers?page=1&pageNum=10&key=' + id, s))
        const matched = candidates.filter((r) =>
          [r.logonName, r.studentId, r.card].some((field) => String(field) === id),
        )
        check(matched.length === 1, '无法准确核对成员学号。')
        people.push(key(matched[0].accNo))
      }
      check(new Set(people).size === people.length, '请勿重复填写本人或同一成员。')
      if (!commit) return '已核对 ' + people.length + ' 名参与人。'
      const numeric = Number(id)
      await this.submit('space', 'reserve', s, {
        resvDev: [Number.isSafeInteger(numeric) && String(numeric) === id ? numeric : id],
        sysKind: o.sysKind,
        memberKind: 1,
        appAccNo: people[0],
        resvMember: people,
        resvBeginTime: date + ' ' + c.start + ':00',
        resvEndTime: date + ' ' + c.end + ':00',
        testName: '',
        memo: '',
        resvProperty: 0,
      })
      return '研讨间预约成功。'
    }
    check(
      q.area === 'room' && c.organizer && c.subject && c.participants && c.type && c.usage,
      '请填全活动室申请信息。',
    )
    check(!o.max || c.participants <= o.max, '超过活动室容量。')
    check(minute(c.end) - minute(c.start) <= 120, '活动室单次使用不超过两小时。')
    const periods = records(await this.room('account/semesters', s))
    const term = periods.find((r) => r.start?.slice(0, 10) <= date && r.end?.slice(0, 10) >= date)
    check(term?.id, '无法核对活动学期。')
    const pending = await this.applications(['pending'], s)
    const base = midnight(date)
    check(
      !pending.some((t) =>
        t.records?.some((r: Data) => instant(r.start) >= base && instant(r.start) < base + 86400000),
      ),
      '当日已有待审申请。',
    )
    if (!commit) return '将创建草稿并送审。若送审中断，请先核对草稿和申请。'
    const types = {
      党团活动: 'party',
      社团活动: 'organization',
      体育赛事: 'sports',
      学术报告: 'academy',
      文化活动: 'culture',
      文艺活动: 'art',
      其它活动: 'others',
    }
    const record = {
      roomId: key(id),
      semesterId: term.id,
      type: 0,
      start: base + minute(c.start) * 60000,
      end: base + minute(c.end) * 60000,
    }
    const ticket = await this.room('activity/room-tickets', s, {
      organizer: c.organizer,
      subject: c.subject,
      usage: c.usage,
      activityType: types[c.type],
      records: [record],
      participantCount: String(c.participants),
      coOrganizer: '',
      activityTarget: 'school',
      needMeal: false,
      needFilm: false,
      isBigEvent: false,
    })
    const created = key(ticket.id)
    try {
      await this.room('activity/room-tickets/' + created + '/apply', s, {})
    } catch {
      throw new Notice('申请 ' + created + ' 送审未确认，请核对申请和草稿。')
    }
    return '已提交申请 ' + created + '，等待审核。'
  }
}
