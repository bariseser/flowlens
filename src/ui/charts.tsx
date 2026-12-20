// Small dependency-free SVG charts following the dataviz rules used across Flowlens:
// 2px lines, ~10% area wash, hairline solid grid, one y-axis, crosshair + one tooltip
// listing every series, legend for 2+ series, text in text colours (never series colours),
// and a table view for every chart.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'

export interface Series {
  key: string
  name: string
  /** CSS colour, e.g. var(--series-1) */
  color: string
  values: (number | null)[]
}

export function compact(n: number): string {
  const a = Math.abs(n)
  if (a >= 1e9) return `${+(n / 1e9).toFixed(1)}B`
  if (a >= 1e6) return `${+(n / 1e6).toFixed(1)}M`
  if (a >= 1e4) return `${+(n / 1e3).toFixed(0)}K`
  if (a >= 1e3) return `${+(n / 1e3).toFixed(1)}K`
  return `${Math.round(n)}`
}

function niceStep(max: number, ticks: number) {
  const raw = max / ticks
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const f = raw / pow
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * pow
}

const hhmm = (t: number) => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth)
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

export function Legend({ items, kind = 'line' }: { items: { name: string; color: string }[]; kind?: 'line' | 'rect' }) {
  return (
    <div className="legend">
      {items.map((s) => (
        <span key={s.name}>
          <i className={kind} style={{ background: s.color }} />
          {s.name}
        </span>
      ))}
    </div>
  )
}

/** Time-series line chart with crosshair tooltip. */
export function TimeChart({ times, series, format = compact, height = 180, area = false, yLabel }: { times: number[]; series: Series[]; format?: (n: number) => string; height?: number; area?: boolean; yLabel?: string }) {
  const [wrap, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const { max, step } = useMemo(() => {
    let m = 0
    for (const s of series) for (const v of s.values) if (v != null && v > m) m = v
    const st = niceStep(m || 1, 4)
    return { max: Math.ceil((m || 1) / st) * st, step: st }
  }, [series])
  // left gutter wide enough for the longest tick label, so labels are never clipped
  const pad = { l: Math.max(28, Math.ceil(format(max).length * 6.6) + 12), r: 12, t: 8, b: 22 }
  const w = Math.max(0, width - pad.l - pad.r)
  const h = height - pad.t - pad.b

  const n = times.length
  const x = (i: number) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * w)
  const y = (v: number) => pad.t + h - (v / max) * h

  const paths = useMemo(
    () =>
      series.map((s) => {
        let d = ''
        let started = false
        s.values.forEach((v, i) => {
          if (v == null) {
            started = false
            return
          }
          d += `${started ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
          started = true
        })
        const first = s.values.findIndex((v) => v != null)
        const last = s.values.length - 1 - [...s.values].reverse().findIndex((v) => v != null)
        const fill = area && first >= 0 ? `${d}L${x(last).toFixed(1)},${pad.t + h}L${x(first).toFixed(1)},${pad.t + h}Z` : ''
        return { s, d, fill }
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, width, max, area, n],
  )

  const yTicks: number[] = []
  for (let v = 0; v <= max + 1e-9; v += step) yTicks.push(v)
  const xTickCount = Math.max(2, Math.min(7, Math.floor(w / 90)))
  const xTicks = n > 1 ? Array.from({ length: xTickCount }, (_, k) => Math.round((k / (xTickCount - 1)) * (n - 1))) : []

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left - pad.l
    if (n === 0) return
    setHover(Math.max(0, Math.min(n - 1, Math.round((px / Math.max(w, 1)) * (n - 1)))))
  }

  return (
    <div className="chart" ref={wrap} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`${series.map((s) => s.name).join(', ')} over time${yLabel ? ` (${yLabel})` : ''}`}>
          {yTicks.map((v) => (
            <g key={v}>
              <line className="grid" x1={pad.l} x2={pad.l + w} y1={y(v)} y2={y(v)} />
              <text className="tick" x={pad.l - 6} y={y(v)} dy="0.32em" textAnchor="end">
                {format(v)}
              </text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text key={i} className="tick" x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>
              {hhmm(times[i])}
            </text>
          ))}
          {paths.map(({ s, d, fill }) => (
            <g key={s.key}>
              {fill && <path d={fill} fill={s.color} opacity={0.1} />}
              <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          ))}
          {hover != null && (
            <g>
              <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + h} />
              {series.map((s) =>
                s.values[hover] != null ? <circle key={s.key} cx={x(hover)} cy={y(s.values[hover]!)} r={4} fill={s.color} className="dot" /> : null,
              )}
            </g>
          )}
        </svg>
      )}
      {hover != null && width > 0 && (
        <div className="tip" style={{ left: Math.min(width - 170, Math.max(0, x(hover) + 12)), top: 4 }}>
          <div className="tip-time">{new Date(times[hover]).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}</div>
          {series.map((s) => (
            <div key={s.key} className="tip-row">
              <i style={{ background: s.color }} />
              <b>{s.values[hover] != null ? format(s.values[hover]!) : '—'}</b>
              <span>{s.name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Horizontal bars, one per category, value at the tip. */
export function BarList({ rows, format = compact, max: maxIn }: { rows: { key: string; label: ReactNode; value: number; detail?: string; color?: string; onClick?: () => void }[]; format?: (n: number) => string; max?: number }) {
  const max = maxIn ?? Math.max(1, ...rows.map((r) => r.value))
  return (
    <div className="barlist">
      {rows.map((r) => (
        <div key={r.key} className={`bar-row ${r.onClick ? 'clickable' : ''}`} onClick={r.onClick} title={r.detail} tabIndex={r.onClick ? 0 : undefined} onKeyDown={(e) => e.key === 'Enter' && r.onClick?.()}>
          <div className="bar-label">{r.label}</div>
          <div className="bar-track">
            <span className="bar-fill" style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, (r.value / max) * 100)}%`, background: r.color ?? 'var(--series-1)' }} />
            <span className="bar-value">{format(r.value)}</span>
          </div>
        </div>
      ))}
    </div>
  )
}

/** One bar split by state, with a 2px surface gap between segments and a legend. */
export function SegmentBar({ parts }: { parts: { name: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1
  const [hover, setHover] = useState<string | null>(null)
  return (
    <div>
      <div className="segbar" role="img" aria-label={parts.map((p) => `${p.name} ${p.value}`).join(', ')}>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <span key={p.name} style={{ flexGrow: p.value, background: p.color }} className={hover === p.name ? 'hot' : ''} onPointerEnter={() => setHover(p.name)} onPointerLeave={() => setHover(null)} title={`${p.name}: ${p.value} (${Math.round((p.value / total) * 100)}%)`} />
          ))}
      </div>
      <div className="legend">
        {parts.map((p) => (
          <span key={p.name} className={hover === p.name ? 'hot' : ''}>
            <i className="rect" style={{ background: p.color }} />
            {p.name} <b>{p.value}</b>
          </span>
        ))}
      </div>
    </div>
  )
}

/** Card wrapper with title, optional controls and a chart/table toggle. */
export function ChartCard({ title, subtitle, children, table, actions, className }: { title: string; subtitle?: ReactNode; children: ReactNode; table?: { head: string[]; rows: (string | number)[][] }; actions?: ReactNode; className?: string }) {
  const [asTable, setAsTable] = useState(false)
  useEffect(() => setAsTable(false), [title])
  return (
    <section className={`card chart-card ${className ?? ''}`}>
      <header>
        <div>
          <h2>{title}</h2>
          {subtitle && <div className="muted small">{subtitle}</div>}
        </div>
        <span className="spacer" />
        {actions}
        {table && (
          <button className="link small" onClick={() => setAsTable((v) => !v)}>
            {asTable ? 'Chart' : 'Table'}
          </button>
        )}
      </header>
      <div className="chart-body">
        {asTable && table ? (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  {table.head.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((c, j) => (
                      <td key={j} className={typeof c === 'number' ? 'num mono' : ''}>
                        {typeof c === 'number' ? c.toLocaleString('en-US') : c}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  )
}
