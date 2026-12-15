import React, { useState } from 'react'
import type { Result, Row, SportGrid } from './shared.ts'

export function SportDirectory({
  catalog,
  select,
}: {
  catalog: NonNullable<Result['catalog']>
  select: (name: string) => void
}) {
  if (!catalog.length) return null
  return (
    <div className="ot-directory">
      <p>选择分馆后，按选定日期查询场地。校方独立办理的项目列在下方。</p>
      {catalog.map((group) => (
        <div className="ot-row" key={group.category}>
          <b>{group.category}</b>
          <div className="ot-row">
            {group.venues.length ? (
              group.venues.map((name) => (
                <button key={name} onClick={() => select(name)}>
                  {name}
                </button>
              ))
            ) : (
              <small>未读到分馆，请刷新目录</small>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

export function CourtBoard({
  grid,
  rows,
  date,
  select,
}: {
  grid: SportGrid
  rows: Row[]
  date: string
  select: (row: Row) => void
}) {
  const [byCourt, setByCourt] = useState(false)
  const times = grid.periods.slice().sort()
  const courts = grid.courts.slice().sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  const available = new Map(
    rows
      .filter((r) => r.title === grid.title && r.mode === grid.mode && r.court)
      .map((r) => [r.court + '\n' + r.start + '–' + r.end, r]),
  )
  const headings = byCourt ? courts : times
  const cells = byCourt ? times : courts
  const unit = /[乒兵]乓|台球/.test(grid.title) ? '球台' : '场地'
  return (
    <section className="ot-courts" aria-label={grid.title + '场次'}>
      <div className="ot-row ot-court-head">
        <div>
          <b>{grid.title}</b>
          <p>{[date, grid.mode, courts.length + ' 个' + unit].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="ot-row ot-seg">
          <button aria-pressed={!byCourt} onClick={() => setByCourt(false)}>
            按时间
          </button>
          <button aria-pressed={byCourt} onClick={() => setByCourt(true)}>
            按{unit}
          </button>
        </div>
      </div>
      <small>点选可约场次，核对后前往校方页面。灰色项不可选。</small>
      {headings.map((heading) => {
        const items = cells.map((text) => {
          const [court, period] = byCourt ? [heading, text] : [text, heading]
          const row = available.get(court + '\n' + period)
          return { text, court, period, row }
        })
        const free = items.filter((cell) => cell.row)
        const started = !byCourt && free[0]?.row?.started
        const conflicts = [
          ...new Set(
            free
              .map((cell) =>
                cell.row?.info
                  .split(' · ')
                  .filter((part) => /课|冲突/.test(part))
                  .join(' · '),
              )
              .filter(Boolean),
          ),
        ]
        return (
          <div key={heading} className="ot-period">
            <div className="ot-row">
              <b>{heading}</b>
              <small>
                {started ? '已开始 · ' : ''}
                {free.length ? free.length + (byCourt ? ' 个时段' : ' 个' + unit) + '可选' : '暂无可选'}
              </small>
            </div>
            {free.length > 0 && (
              <div className={'ot-cells' + (byCourt ? ' ot-time-cells' : '')}>
                {items.map(({ text, court, period, row }) => (
                  <button
                    key={text}
                    disabled={!row}
                    aria-label={
                      grid.title +
                      ' ' +
                      court +
                      ' ' +
                      period +
                      (row ? (row.started ? ' 已开始' : ' 可约') : ' 不可选')
                    }
                    title={row?.info ?? '不可选'}
                    onClick={() => row && select(row)}
                  >
                    {text}
                    {byCourt && row?.started ? ' · 已开始' : ''}
                  </button>
                ))}
              </div>
            )}
            {conflicts.map((c) => (
              <p key={c}>{c}</p>
            ))}
          </div>
        )
      })}
    </section>
  )
}
