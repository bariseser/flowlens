// Every connection in the flow in one sortable table: where back pressure builds up.
import { useMemo, useState } from 'react'
import { errorText, useClient, usePolling } from '../lib/hooks'
import { navigate } from '../lib/route'
import { flattenStatus, type QueueRow } from './flatten'
import { fillLevel, formatBytes, formatCount } from '../lib/format'

type SortKey = 'fill' | 'queued' | 'bytes' | 'in' | 'out' | 'name'

const COLUMNS: { key: SortKey; label: string; num?: boolean }[] = [
  { key: 'fill', label: 'Fill' },
  { key: 'name', label: 'Connection' },
  { key: 'queued', label: 'Queued', num: true },
  { key: 'bytes', label: 'Size', num: true },
  { key: 'in', label: 'In / 5 min', num: true },
  { key: 'out', label: 'Out / 5 min', num: true },
]

const value = (q: QueueRow, k: SortKey): number | string => {
  switch (k) {
    case 'fill':
      return q.fill
    case 'queued':
      return q.flowFilesQueued
    case 'bytes':
      return q.bytesQueued
    case 'in':
      return q.flowFilesIn ?? 0
    case 'out':
      return q.flowFilesOut ?? 0
    default:
      return `${q.sourceName} ${q.destinationName}`.toLowerCase()
  }
}

export function QueuesView() {
  const client = useClient()
  const tree = usePolling(() => client.getGroupStatus('root', true), [client])
  const [filter, setFilter] = useState('')
  const [group, setGroup] = useState('')
  const [onlyBusy, setOnlyBusy] = useState(true)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'fill', desc: true })

  const flat = useMemo(() => (tree.data ? flattenStatus(tree.data) : null), [tree.data])
  const groups = useMemo(() => [...new Set((flat?.queues ?? []).map((q) => q.path[0] ?? 'Root'))].sort(), [flat])

  const rows = useMemo(() => {
    if (!flat) return []
    const f = filter.trim().toLowerCase()
    const list = flat.queues.filter(
      (q) =>
        (!onlyBusy || q.flowFilesQueued > 0) &&
        (!group || (q.path[0] ?? 'Root') === group) &&
        (!f || [q.name, q.sourceName, q.destinationName, ...q.path].some((x) => x?.toLowerCase().includes(f))),
    )
    return list.sort((a, b) => {
      const va = value(a, sort.key)
      const vb = value(b, sort.key)
      const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
      return sort.desc ? -c : c
    })
  }, [flat, filter, group, onlyBusy, sort])

  const total = flat?.queues.length ?? 0
  const full = flat?.queues.filter((q) => q.fill >= 100).length ?? 0
  const warn = flat?.queues.filter((q) => q.fill >= 60 && q.fill < 100).length ?? 0
  const queued = flat?.queues.reduce((s, q) => s + q.flowFilesQueued, 0) ?? 0
  const bytes = flat?.queues.reduce((s, q) => s + q.bytesQueued, 0) ?? 0

  return (
    <div className="overview">
      <div className="page-head">
        <div>
          <h1>Queues</h1>
          <p className="muted">Every connection in the flow, ranked by how close it is to back pressure.</p>
        </div>
        <div className="head-stats">
          <div>
            <b className={full ? 'bad-text' : ''}>{full}</b>
            <span>at back pressure</span>
          </div>
          <div>
            <b className={warn ? 'warn-text' : ''}>{warn}</b>
            <span>above 60%</span>
          </div>
          <div>
            <b>{formatCount(queued)}</b>
            <span>{formatBytes(bytes)} queued</span>
          </div>
          <div>
            <b>{total}</b>
            <span>connections</span>
          </div>
        </div>
      </div>

      {tree.error && <div className="stale-banner static">Could not reach NiFi: {errorText(tree.error)}</div>}

      <div className="dash-filters">
        <input className="filter small wide" placeholder="Filter by connection, processor or group…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select className="small-select" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Process group">
          <option value="">All groups</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={onlyBusy} onChange={(e) => setOnlyBusy(e.target.checked)} /> Only queues with flowfiles
        </label>
        <span className="spacer" />
        <span className="muted small">
          {rows.length} of {total}
        </span>
      </div>

      <section className="card">
        <table className="table sortable">
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c.key} className={c.num ? 'num' : ''} style={c.key === 'fill' ? { width: '18%' } : undefined}>
                  <button onClick={() => setSort((s) => ({ key: c.key, desc: s.key === c.key ? !s.desc : c.key !== 'name' }))} aria-sort={sort.key === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                    {c.label} {sort.key === c.key ? (sort.desc ? '↓' : '↑') : ''}
                  </button>
                </th>
              ))}
              <th>Group</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="clickable" onClick={() => navigate({ view: 'flow', groupId: row.groupId, select: row.id })}>
                <td>
                  <div className={`bar level-${fillLevel(row.fill)}`}>
                    <span style={{ width: `${Math.min(100, row.fill)}%` }} />
                  </div>
                  <span className="mono small">{row.fill}%</span>
                </td>
                <td>
                  <div className="ellipsis">
                    {row.sourceName} <span className="muted">→</span> {row.destinationName}
                  </div>
                  {row.name && <div className="muted small">{row.name}</div>}
                </td>
                <td className="num mono">{formatCount(row.flowFilesQueued)}</td>
                <td className="num mono muted">{formatBytes(row.bytesQueued)}</td>
                <td className="num mono">{formatCount(row.flowFilesIn ?? 0)}</td>
                <td className="num mono">{formatCount(row.flowFilesOut ?? 0)}</td>
                <td className="muted small">{row.path.join(' / ') || 'Root'}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={7} className="muted">
                  {tree.loading ? 'Loading…' : onlyBusy ? 'No queue holds flowfiles right now. Untick "Only queues with flowfiles" to see all.' : 'No queues match.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  )
}
