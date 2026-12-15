import React, { useState } from 'react'
import { beijing, type CampusResult } from './shared.ts'
import type { CampusQuery } from './campus.ts'
import {
  eventsBetween,
  milestones,
  mondayOf,
  officialCalendar,
  schoolWeek,
  shiftDate,
  termName,
  termEvents,
  weekCount,
  weekLabel,
  type Term,
  type Milestone,
} from './academic-calendar.ts'

const canSelect = (value: string) => value.length === 10 && value >= '1900-01-01' && value <= '2100-12-31'
const weekdays = ['一', '二', '三', '四', '五', '六', '日']
const shortDate = (date: string) => date.slice(5).replace('-', '.')
function eventRange(item: Milestone) {
  const first = shortDate(item.start)
  return item.start === item.end ? first : first + ' – ' + shortDate(item.end)
}
function monthStart(date: string, delta = 0) {
  return new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + delta, 1))
    .toISOString()
    .slice(0, 10)
}

type Props = {
  initial: string
  terms: Term[]
  onTerms: (terms: Term[]) => void
  load: (request: CampusQuery) => Promise<CampusResult>
  onAgenda: (date: string) => void
}

export function CalendarPanel({ initial, terms, onTerms, load, onAgenda }: Props) {
  const today = beijing()
  const [date, select] = useState(canSelect(initial) ? initial : today)
  const [syncing, setSyncing] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [failed, setFailed] = useState(false)
  const selected = schoolWeek(date, terms)
  const { monday, sunday, week, term } = selected
  const first = monthStart(date)
  const gridStart = mondayOf(first)
  const end = monthStart(date, 1)
  const mondays: string[] = []
  for (let start = gridStart; start < end; start = shiftDate(start, 7)) mondays.push(start)
  const overview = term && term.source === '清华校历' ? termEvents(term) : []
  const thisWeek = eventsBetween(monday, sunday)
  const following = milestones.filter((item) => item.start > sunday).slice(0, 4)
  const move = (value: string) => {
    if (canSelect(value)) select(value)
  }
  async function sync() {
    if (syncing) return
    setSyncing(true)
    setFailed(false)
    setFeedback('')
    try {
      const data = await load({ topic: 'calendar', date, sync: true })
      if (!data.terms?.length) throw Error('网络学堂未返回可核对的学期日期。')
      onTerms(data.terms)
      setFeedback('已核对网络学堂的学期日期。已有周次按清华校历显示。')
    } catch (error) {
      setFailed(true)
      setFeedback((error as Error).message)
    } finally {
      setSyncing(false)
    }
  }
  const eventRow = (item: Milestone) => (
    <button
      key={item.title + item.start}
      className="ot-cal-event"
      onClick={() => move(item.start)}
      title={item.start + (item.start === item.end ? '' : ' 至 ' + item.end)}
    >
      <time dateTime={item.start}>
        {item.start.slice(0, 4) !== date.slice(0, 4) ? item.start.slice(0, 4) + '.' : ''}
        {eventRange(item)}
      </time>
      <span>{item.title}</span>
    </button>
  )
  return (
    <div className="ot-cal">
      <div className="ot-row ot-flex ot-cal-toolbar">
        <select
          aria-label="校历学期"
          value={term?.semester ?? ''}
          onChange={(e) => move(terms.find((t) => t.semester === e.target.value)!.first)}
        >
          {!term && (
            <option value="" disabled>
              {selected.breakName ?? '选择学期'}
            </option>
          )}
          {terms.map((item) => (
            <option value={item.semester} key={item.semester}>
              {termName(item)}
            </option>
          ))}
        </select>
        <select
          aria-label="跳转教学周"
          value={week ?? ''}
          disabled={!term}
          onChange={(e) => move(shiftDate(term!.first, (Number(e.target.value) - 1) * 7))}
        >
          {!term && <option value="">教学周</option>}
          {term &&
            Array.from({ length: weekCount(term) }, (_, index) => (
              <option key={index} value={index + 1}>
                第 {index + 1} 周
              </option>
            ))}
        </select>
        <input
          aria-label="校历日期"
          type="date"
          min="1900-01-01"
          max="2100-12-31"
          value={date}
          onChange={(e) => move(e.target.value)}
        />
        <button onClick={() => move(today)}>今天</button>
        <button className="ot-text ot-cal-sync" disabled={syncing} onClick={sync}>
          {syncing ? '正在同步…' : '同步网络学堂学期'}
        </button>
      </div>
      {feedback && (
        <p className={failed ? 'ot-error' : 'ot-status'} role={failed ? 'alert' : 'status'}>
          {feedback}
        </p>
      )}
      <div className="ot-cal-layout">
        <div className="ot-cal-month">
          <div className="ot-row ot-cal-title">
            <h3>
              {date.slice(0, 4)} 年 {Number(date.slice(5, 7))} 月
            </h3>
            <div className="ot-row">
              <button
                aria-label="上个月"
                disabled={!canSelect(monthStart(date, -1))}
                onClick={() => move(monthStart(date, -1))}
              >
                ‹
              </button>
              <button aria-label="下个月" disabled={!canSelect(end)} onClick={() => move(end)}>
                ›
              </button>
            </div>
          </div>
          <div className="ot-cal-week ot-cal-days">
            <small>周次</small>
            {weekdays.map((day) => (
              <small key={day}>{day}</small>
            ))}
          </div>
          {mondays.map((start) => {
            const row = schoolWeek(start, terms)
            return (
              <div className="ot-cal-week" data-active={start === monday} key={start}>
                <small title={row.term ? termName(row.term) : row.breakName}>
                  {row.week ?? (row.breakName ? '假' : '–')}
                </small>
                {weekdays.map((weekday, index) => {
                  const value = shiftDate(start, index)
                  const marks = eventsBetween(value, value)
                  const label =
                    value +
                    ' 周' +
                    weekday +
                    (marks.length ? ' · ' + marks.map((item) => item.title).join('、') : '')
                  return (
                    <button
                      key={value}
                      aria-label={label}
                      title={label}
                      disabled={!canSelect(value)}
                      aria-current={today === value ? 'date' : undefined}
                      aria-pressed={value === date}
                      data-outside={value < first || value >= end}
                      data-event={marks.length > 0}
                      onClick={() => move(value)}
                    >
                      {Number(value.slice(8))}
                    </button>
                  )
                })}
              </div>
            )
          })}
          <div className="ot-cal-caption">
            <small>
              <i />
              校历事项
            </small>
            <a href={officialCalendar} target="_blank" rel="noopener noreferrer">
              清华大学校历原文 ↗
            </a>
          </div>
        </div>
        <div className="ot-cal-summary">
          <div className="ot-row ot-cal-title">
            <h3 aria-live="polite">{weekLabel(selected)}</h3>
            <div className="ot-row">
              <button disabled={!canSelect(shiftDate(date, -7))} onClick={() => move(shiftDate(date, -7))}>
                上周
              </button>
              <button disabled={!canSelect(shiftDate(date, 7))} onClick={() => move(shiftDate(date, 7))}>
                下周
              </button>
            </div>
          </div>
          <p>
            {monday} 至 {sunday}
          </p>
          {term ? (
            <p>
              {term.source} · {termName(term)} · 共 {weekCount(term)} 周
            </p>
          ) : (
            <p>
              {selected.breakName ? '寒假不计入秋季教学周。' : '当前日期暂无教学周数据，可尝试同步学期。'}
            </p>
          )}
          <button className="ot-primary" onClick={() => onAgenda(monday)}>
            查看本周日程
          </button>
          <h4>本周安排</h4>
          {thisWeek.length ? (
            thisWeek.map(eventRow)
          ) : (
            <p>{term?.source === '清华校历' ? '本周校历未列特别安排。' : '暂无公开安排，请核对学校通知。'}</p>
          )}
          {following.length > 0 && (term?.source === '清华校历' || selected.breakName) && (
            <>
              <h4>接下来</h4>
              {following.map(eventRow)}
            </>
          )}
        </div>
      </div>
      {term && overview.length > 0 && (
        <details className="ot-cal-term" key={term.semester}>
          <summary>学期安排 · {termName(term)}</summary>
          {overview.map(eventRow)}
        </details>
      )}
      <p>
        周次以周一为起点，按北京时间显示。公开校历覆盖 2025–2026 和 2026–2027
        学年。调课、放假以学校最新通知为准。
      </p>
    </div>
  )
}
