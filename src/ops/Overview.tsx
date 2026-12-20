// Home dashboard: what the whole NiFi is doing now and over the last hours.
import { useMemo, useState } from 'react'
import { errorText, useClient, usePolling } from '../lib/hooks'
import { navigate } from '../lib/route'
import { flattenStatus, needsAttention } from './flatten'
import { formatBytes, formatCount, splitCountSize, timeAgo } from '../lib/format'
import type { StatusHistory } from '../api/adminTypes'
import { BarList, ChartCard, compact, SegmentBar, TimeChart } from '../ui/charts'
import { Icon } from '../ui/Icon'

const RANGES = [
  { key: '1h', label: 'Last hour', minutes: 60 },
  { key: '6h', label: '6 hours', minutes: 360 },
  { key: '24h', label: '24 hours', minutes: 1440 },
] as const

/** Status history field names differ slightly between NiFi versions; take the first present. */
function metric(m: Record<string, number>, ...keys: string[]): number | null {
  for (const k of keys) if (typeof m[k] === 'number') return m[k]
  return null
}
const M = {
  in: ['inputCount', 'flowFilesIn'],
  out: ['outputCount', 'flowFilesOut'],
  queued: ['queuedCount', 'flowFilesQueued'],
  read: ['bytesRead'],
  written: ['bytesWritten'],
  threads: ['activeThreadCount', 'activeThreads'],
  taskMillis: ['taskMillis', 'taskNanos'],
}

function series(h: StatusHistory | null, minutes: number) {
  const pts = (h?.aggregateSnapshots ?? []).slice().sort((a, b) => a.timestamp - b.timestamp)
  const cut = (pts.at(-1)?.timestamp ?? Date.now()) - minutes * 60_000
  const inRange = pts.filter((p) => p.timestamp >= cut)
  // keep charts light: at most ~240 points
  const stride = Math.max(1, Math.ceil(inRange.length / 240))
  const s = inRange.filter((_, i) => i % stride === 0 || i === inRange.length - 1)
  const col = (keys: string[]) => s.map((p) => metric(p.statusMetrics, ...keys))
  return { times: s.map((p) => p.timestamp), in: col(M.in), out: col(M.out), queued: col(M.queued), read: col(M.read), written: col(M.written), threads: col(M.threads), all: pts }
}

const has = (v: (number | null)[]) => v.some((x) => x != null)

function Stat({ label, value, sub, delta, tone, icon, onClick }: { label: string; value: string; sub?: string; delta?: { text: string; good: boolean } | null; tone?: string; icon?: string; onClick?: () => void }) {
  return (
    <div className={`stat-tile ${tone ?? ''} ${onClick ? 'clickable' : ''}`} onClick={onClick}>
      <div className="kpi-label">
        {icon && <Icon name={icon} size={12} />} {label}
      </div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-sub">
        {delta && <span className={`delta ${delta.good ? 'good' : 'bad'}`}>{delta.text}</span>} {sub}
      </div>
    </div>
  )
}

function UsageBar({ label, used, total, detail }: { label: string; used: number; total: number; detail?: string }) {
  const pct = total ? Math.round((used / total) * 100) : 0
  const level = pct >= 90 ? 'full' : pct >= 75 ? 'warn' : 'ok'
  return (
    <div className="usage">
      <div className="usage-top">
        <span>{label}</span>
        <span className="mono">
          {pct}% {level !== 'ok' && <Icon name="warn" size={11} />}
        </span>
      </div>
      <div className={`bar level-${level}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="muted small">{detail ?? `${formatBytes(used)} of ${formatBytes(total)}`}</div>
    </div>
  )
}

export function Overview() {
  const client = useClient()
  const [range, setRange] = useState<(typeof RANGES)[number]['key']>('6h')
  const minutes = RANGES.find((r) => r.key === range)!.minutes

  const status = usePolling(() => client.getControllerStatus(), [client])
  const tree = usePolling(() => client.getGroupStatus('root', true), [client])
  const bulletins = usePolling(() => client.getBulletins(200), [client])
  const history = usePolling(() => client.getGroupStatusHistory('root'), [client], 30_000)
  const sys = usePolling(() => client.getSystemDiagnostics(), [client], 15_000)

  const s = status.data
  const hs = useMemo(() => series(history.data, minutes), [history.data, minutes])
  const flat = useMemo(() => (tree.data ? flattenStatus(tree.data) : null), [tree.data])
  const attention = useMemo(() => (flat ? needsAttention(flat.processors) : []), [flat])
  const groups = (tree.data?.processGroupStatusSnapshots ?? []).map((g) => g.processGroupStatusSnapshot)

  // Latest 5-minute throughput and the change against an hour earlier
  const last = hs.all.at(-1)?.statusMetrics
  const hourAgo = hs.all.find((p) => p.timestamp >= (hs.all.at(-1)?.timestamp ?? 0) - 60 * 60_000)?.statusMetrics
  const outNow = last ? metric(last, ...M.out) : null
  const inNow = last ? metric(last, ...M.in) : null
  const qNow = s?.flowFilesQueued ?? null
  const qHour = hourAgo ? metric(hourAgo, ...M.queued) : null
  const pctDelta = (now: number | null, before: number | null, upIsGood: boolean) => {
    if (now == null || before == null || before === 0) return null
    const d = ((now - before) / before) * 100
    if (Math.abs(d) < 1) return { text: '±0% vs 1h ago', good: true }
    return { text: `${d > 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(0)}% vs 1h ago`, good: d > 0 === upIsGood }
  }
  const outHour = hourAgo ? metric(hourAgo, ...M.out) : null

  const recent = (bulletins.data ?? []).filter((b) => b.bulletin?.level === 'ERROR' || b.bulletin?.level === 'WARNING')
  const errors5m = recent.filter((b) => {
    const t = Date.parse(b.bulletin?.timestamp ?? b.timestamp ?? '')
    return b.bulletin?.level === 'ERROR' && (Number.isNaN(t) || Date.now() - t < 5 * 60_000)
  }).length

  const busiest = (flat?.processors ?? [])
    .slice()
    .sort((a, b) => (b.taskCount ?? 0) - (a.taskCount ?? 0))
    .slice(0, 8)

  const heapPct = sys.data ? Math.round((sys.data.usedHeapBytes / sys.data.maxHeapBytes) * 100) : null
  const err = status.error ?? tree.error
  const goTo = (groupId: string, select?: string) => navigate({ view: 'flow', groupId, select })
  const fmtTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  // bytes are charted in one unit picked from the largest value, so ticks are round (0 / 20 / 40 MB)
  const byteUnit = useMemo(() => {
    const m = Math.max(0, ...hs.read.map((v) => v ?? 0), ...hs.written.map((v) => v ?? 0))
    const units = ['B', 'KB', 'MB', 'GB', 'TB']
    let i = 0
    while (m / 1024 ** i >= 1024 && i < units.length - 1) i++
    return { div: 1024 ** i, name: units[i] }
  }, [hs.read, hs.written])
  const inUnit = (v: (number | null)[]) => v.map((x) => (x == null ? null : x / byteUnit.div))

  return (
    <div className="overview dashboard">
      {err && <div className="stale-banner static">Could not reach NiFi: {errorText(err)}</div>}

      <div className="dash-filters">
        <div className="seg range" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <button key={r.key} className={range === r.key ? 'on' : ''} aria-pressed={range === r.key} onClick={() => setRange(r.key)}>
              {r.label}
            </button>
          ))}
        </div>
        <span className="muted small">Charts use NiFi's status history (1-minute samples of 5-minute totals). Tiles are live.</span>
      </div>

      <section className="stat-row">
        <Stat label="Out · 5 min" icon="out" value={outNow != null ? compact(outNow) : '—'} sub="flowfiles" delta={pctDelta(outNow, outHour, true)} />
        <Stat label="In · 5 min" icon="in" value={inNow != null ? compact(inNow) : '—'} sub="flowfiles" />
        <Stat label="Queued" icon="queue" value={qNow != null ? compact(qNow) : '—'} sub={s ? formatBytes(s.bytesQueued) : ''} delta={pctDelta(qNow, qHour, false)} onClick={() => navigate({ view: 'queues' })} />
        <Stat label="Active threads" icon="activity" value={s ? String(s.activeThreadCount) : '—'} sub={sys.data ? `${sys.data.availableProcessors} cores · load ${sys.data.processorLoadAverage.toFixed(2)}` : ''} />
        <Stat label="Errors · 5 min" icon="bell" value={String(errors5m)} sub={`${recent.length} warnings & errors kept`} tone={errors5m ? 'bad' : ''} onClick={() => navigate({ view: 'logs' })} />
        <Stat label="Heap" icon="canvas" value={heapPct != null ? `${heapPct}%` : '—'} sub={sys.data ? `${sys.data.usedHeap} of ${sys.data.maxHeap}` : ''} tone={heapPct != null && heapPct >= 85 ? 'bad' : ''} onClick={() => navigate({ view: 'admin', section: 'system' })} />
      </section>

      <div className="dash-grid">
        <ChartCard
          title="Throughput"
          subtitle="FlowFiles per 5 minutes, whole flow"
          className="span-2"
          table={{ head: ['Time', 'In', 'Out'], rows: hs.times.map((t, i) => [fmtTime(t), hs.in[i] ?? '', hs.out[i] ?? '']) }}
        >
          {has(hs.in) || has(hs.out) ? (
            <TimeChart
              times={hs.times}
              height={220}
              series={[
                { key: 'in', name: 'In', color: 'var(--series-1)', values: hs.in },
                { key: 'out', name: 'Out', color: 'var(--series-2)', values: hs.out },
              ]}
            />
          ) : (
            <div className="muted pad">{history.error ? `Status history unavailable: ${errorText(history.error)}` : 'Loading…'}</div>
          )}
          {(has(hs.in) || has(hs.out)) && (
            <div className="legend">
              <span>
                <i className="line" style={{ background: 'var(--series-1)' }} />
                In
              </span>
              <span>
                <i className="line" style={{ background: 'var(--series-2)' }} />
                Out
              </span>
            </div>
          )}
        </ChartCard>

        <ChartCard title="Queued flowfiles" subtitle="Everything waiting in connections" table={{ head: ['Time', 'Queued'], rows: hs.times.map((t, i) => [fmtTime(t), hs.queued[i] ?? '']) }}>
          {has(hs.queued) ? <TimeChart times={hs.times} height={220} area series={[{ key: 'q', name: 'Queued', color: 'var(--series-1)', values: hs.queued }]} /> : <div className="muted pad">No data</div>}
        </ChartCard>

        {(has(hs.read) || has(hs.written)) && (
          <ChartCard title="Data volume" subtitle="Bytes read and written per 5 minutes" className="span-2" table={{ head: ['Time', 'Read', 'Written'], rows: hs.times.map((t, i) => [fmtTime(t), formatBytes(hs.read[i] ?? 0), formatBytes(hs.written[i] ?? 0)]) }}>
            <TimeChart
              times={hs.times}
              height={200}
              format={(n) => `${+n.toFixed(n < 10 ? 1 : 0)} ${byteUnit.name}`}
              series={[
                { key: 'r', name: 'Read', color: 'var(--series-1)', values: inUnit(hs.read) },
                { key: 'w', name: 'Written', color: 'var(--series-2)', values: inUnit(hs.written) },
              ]}
            />
            <div className="legend">
              <span>
                <i className="line" style={{ background: 'var(--series-1)' }} />
                Read
              </span>
              <span>
                <i className="line" style={{ background: 'var(--series-2)' }} />
                Written
              </span>
            </div>
          </ChartCard>
        )}

        {has(hs.threads) && (
          <ChartCard title="Active threads" subtitle="Threads busy running components" table={{ head: ['Time', 'Threads'], rows: hs.times.map((t, i) => [fmtTime(t), hs.threads[i] ?? '']) }}>
            <TimeChart times={hs.times} height={200} area series={[{ key: 't', name: 'Threads', color: 'var(--series-1)', values: hs.threads }]} />
          </ChartCard>
        )}

        <ChartCard title="Queued by process group" subtitle="Top-level sub-flows" table={{ head: ['Group', 'Queued', 'Size'], rows: groups.map((g) => [g.name, g.flowFilesQueued, formatBytes(g.bytesQueued)]) }}>
          <BarList
            rows={groups
              .slice()
              .sort((a, b) => b.flowFilesQueued - a.flowFilesQueued)
              .slice(0, 8)
              .map((g) => ({ key: g.id, label: g.name, value: g.flowFilesQueued, detail: `${formatCount(g.flowFilesQueued)} flowfiles · ${formatBytes(g.bytesQueued)}`, onClick: () => goTo(g.id) }))}
          />
        </ChartCard>

        <ChartCard title="Output by process group" subtitle="FlowFiles out, last 5 minutes" table={{ head: ['Group', 'Out (5 min)'], rows: groups.map((g) => [g.name, splitCountSize(g.output).count]) }}>
          <BarList
            rows={groups
              .map((g) => ({ g, v: Number(splitCountSize(g.output).count.replace(/,/g, '')) || 0 }))
              .sort((a, b) => b.v - a.v)
              .slice(0, 8)
              .map(({ g, v }) => ({ key: g.id, label: g.name, value: v, color: 'var(--series-2)', onClick: () => goTo(g.id) }))}
          />
        </ChartCard>

        <ChartCard title="Component health" subtitle="Processors and ports across the flow">
          {s && (
            <SegmentBar
              parts={[
                { name: 'Running', value: s.runningCount, color: 'var(--status-good)' },
                { name: 'Stopped', value: s.stoppedCount, color: 'var(--status-critical)' },
                { name: 'Invalid', value: s.invalidCount, color: 'var(--status-warning)' },
                { name: 'Disabled', value: s.disabledCount, color: 'var(--status-neutral)' },
              ]}
            />
          )}
          <h3 className="sub-h">Needs attention {attention.length > 0 && <span className="badge">{attention.length}</span>}</h3>
          {attention.length === 0 && <div className="muted small">{tree.loading ? 'Loading…' : 'Nothing is stuck.'}</div>}
          <ul className="list compact">
            {attention.slice(0, 5).map((p) => (
              <li key={p.id} className="clickable" onClick={() => goTo(p.groupId, p.id)}>
                <span className={`state-chip ${p.runStatus === 'Invalid' ? 'invalid' : 'stopped'}`}>
                  <Icon name={p.runStatus === 'Invalid' ? 'warn' : 'stop'} size={11} />
                </span>
                <div>
                  <div>{p.name}</div>
                  <div className="muted small">
                    {p.reason} · {p.path.join(' / ') || 'Root'}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </ChartCard>

        <ChartCard title="Busiest processors" subtitle="By tasks in the last 5 minutes" className="span-2" table={{ head: ['Processor', 'Group', 'Tasks', 'In', 'Out', 'Task time'], rows: busiest.map((p) => [p.name ?? p.id, p.path.join(' / ') || 'Root', p.taskCount ?? 0, splitCountSize(p.input).count, splitCountSize(p.output).count, p.tasksDuration ?? '']) }}>
          <BarList
            rows={busiest.map((p) => ({
              key: p.id,
              label: (
                <span>
                  {p.name} <span className="muted small">· {p.path.at(-1) ?? 'Root'}</span>
                </span>
              ),
              value: p.taskCount ?? 0,
              detail: `In ${p.input} · Out ${p.output} · Task time ${p.tasksDuration ?? '—'}`,
              onClick: () => goTo(p.groupId, p.id),
            }))}
          />
        </ChartCard>

        <ChartCard title="System" subtitle={sys.data ? `NiFi ${sys.data.versionInfo?.niFiVersion ?? ''} · up ${sys.data.uptime}` : 'Loading…'}>
          {sys.data && (
            <div className="usage-list">
              <UsageBar label="Heap" used={sys.data.usedHeapBytes} total={sys.data.maxHeapBytes} />
              <UsageBar label="FlowFile repository" used={sys.data.flowFileRepositoryStorageUsage.usedSpaceBytes} total={sys.data.flowFileRepositoryStorageUsage.totalSpaceBytes} />
              {sys.data.contentRepositoryStorageUsage.map((r) => (
                <UsageBar key={'c' + r.identifier} label={`Content repository${sys.data!.contentRepositoryStorageUsage.length > 1 ? ` · ${r.identifier}` : ''}`} used={r.usedSpaceBytes} total={r.totalSpaceBytes} />
              ))}
              {sys.data.provenanceRepositoryStorageUsage.map((r) => (
                <UsageBar key={'p' + r.identifier} label={`Provenance repository${sys.data!.provenanceRepositoryStorageUsage.length > 1 ? ` · ${r.identifier}` : ''}`} used={r.usedSpaceBytes} total={r.totalSpaceBytes} />
              ))}
              <button className="link small" onClick={() => navigate({ view: 'admin', section: 'system' })}>
                System details →
              </button>
            </div>
          )}
          {sys.error && <div className="muted small">{errorText(sys.error)}</div>}
        </ChartCard>

        <ChartCard title="Recent errors & warnings" subtitle="Bulletins from processors and services" className="span-3">
          <ul className="list bulletins compact">
            {recent
              .slice()
              .reverse()
              .slice(0, 8)
              .map((b) => (
                <li key={b.id} className={`clickable lvl-${b.bulletin!.level.toLowerCase()}`} onClick={() => b.groupId && goTo(b.groupId, b.sourceId)}>
                  <div className="b-top">
                    <strong>{b.bulletin!.sourceName}</strong>
                    <span className="muted small">{timeAgo(b.bulletin!.timestamp ?? b.timestamp)}</span>
                  </div>
                  <div className="b-msg">{b.bulletin!.message}</div>
                </li>
              ))}
            {!recent.length && <li className="muted">{bulletins.loading ? 'Loading…' : 'No warnings or errors.'}</li>}
          </ul>
          <button className="link small" onClick={() => navigate({ view: 'logs' })}>
            Open logs →
          </button>
        </ChartCard>
      </div>
    </div>
  )
}
