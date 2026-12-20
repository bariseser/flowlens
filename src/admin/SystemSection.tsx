import { useEffect, useState } from 'react'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { formatBytes } from '../lib/format'
import type { StorageUsage } from '../api/adminTypes'
import { forecast, loadSamples, recordSample, type Sample } from '../lib/capacity'

function Trend({ samples }: { samples: Sample[] }) {
  const f = forecast(samples)
  if (f.state === 'collecting')
    return <div className="trend muted small">Collecting usage history for a forecast{f.since ? ` (since ${new Date(f.since).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })})` : ''}; needs about 6 hours with this page open now and then.</div>
  if (f.state === 'stable') return <div className="trend muted small">Stable over the last {Math.round((Date.now() - f.since!) / 86_400_000) || '<1'} days.</div>
  if (f.state === 'shrinking') return <div className="trend muted small">Shrinking by {formatBytes(-f.perDay!)} a day.</div>
  const soon = f.daysToFull! < 14
  return (
    <div className={`trend small ${soon ? 'bad-text' : 'muted'}`}>
      Growing {formatBytes(f.perDay!)} a day · full in about <strong>{f.daysToFull! < 1 ? 'less than a day' : `${Math.round(f.daysToFull!)} days`}</strong>
      {soon ? ' — act now' : ''}
    </div>
  )
}

function Usage({ label, used, total, detail }: { label: string; used: number; total: number; detail?: string }) {
  const pct = total ? Math.round((used / total) * 100) : 0
  const level = pct >= 90 ? 'full' : pct >= 75 ? 'warn' : 'ok'
  return (
    <div className="usage">
      <div className="usage-top">
        <span>{label}</span>
        <span className="mono">{pct}%</span>
      </div>
      <div className={`bar level-${level}`}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="muted small">{detail ?? `${formatBytes(used)} used of ${formatBytes(total)} · ${formatBytes(total - used)} free`}</div>
    </div>
  )
}

const repo = (label: string, r: StorageUsage, many: boolean, samples?: Sample[]) => (
  <div key={label + r.identifier}>
    <Usage label={many ? `${label} · ${r.identifier}` : label} used={r.usedSpaceBytes} total={r.totalSpaceBytes} />
    {samples && <Trend samples={samples} />}
  </div>
)

export function SystemSection() {
  const client = useClient()
  const toast = useToast()
  const sys = usePolling(() => client.getSystemDiagnostics(), [client], 10_000)
  const cluster = usePolling(() => client.getClusterNodes(), [client], 15_000)
  const cfg = usePolling(() => client.getControllerConfig(), [client], 60_000)
  const [threads, setThreads] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const d = sys.data
  const scope = client.mode === 'demo' ? 'demo' : location.host
  const [hist, setHist] = useState<Record<string, Sample[]>>({})
  useEffect(() => {
    if (!d) return
    const now = Date.now()
    const all: [string, StorageUsage][] = [['flowfile', d.flowFileRepositoryStorageUsage], ...d.contentRepositoryStorageUsage.map((r) => ['content.' + r.identifier, r] as [string, StorageUsage]), ...d.provenanceRepositoryStorageUsage.map((r) => ['provenance.' + r.identifier, r] as [string, StorageUsage])]
    const next: Record<string, Sample[]> = {}
    for (const [k, r] of all) {
      // the simulated NiFi has no past, so give it three days of growth to forecast from
      if (scope === 'demo' && !loadSamples(scope, k).length) {
        const perDay = k.startsWith('content') ? 4.2 * 1024 ** 3 : k.startsWith('provenance') ? 0.9 * 1024 ** 3 : 0
        for (let i = 432; i > 0; i--) recordSample(scope, k, { t: now - i * 600_000, used: r.usedSpaceBytes - (perDay * i) / 144, total: r.totalSpaceBytes })
      }
      next[k] = recordSample(scope, k, { t: now, used: r.usedSpaceBytes, total: r.totalSpaceBytes })
    }
    setHist(next)
  }, [d, scope])

  const saveThreads = async () => {
    if (!cfg.data || threads == null) return
    setBusy(true)
    try {
      await client.updateControllerConfig(cfg.data.revision, { maxTimerDrivenThreadCount: Number(threads) })
      toast.push('ok', `Maximum timer-driven threads set to ${threads}`)
      setThreads(null)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
      cfg.refresh()
    }
  }

  return (
    <div className="admin-page">
      <header className="page-head">
        <div>
          <h1>System</h1>
          <p className="muted">{d ? `NiFi ${d.versionInfo?.niFiVersion ?? ''} · Java ${d.versionInfo?.javaVersion ?? '?'} (${d.versionInfo?.javaVendor ?? ''}) · ${d.versionInfo?.osName ?? ''} ${d.versionInfo?.osArchitecture ?? ''}` : 'Loading…'}</p>
        </div>
        {d && (
          <div className="head-stats">
            <div>
              <b>{d.uptime}</b>
              <span>uptime</span>
            </div>
            <div>
              <b>{d.processorLoadAverage.toFixed(2)}</b>
              <span>load · {d.availableProcessors} cores</span>
            </div>
            <div>
              <b>{d.totalThreads}</b>
              <span>JVM threads ({d.daemonThreads} daemon)</span>
            </div>
          </div>
        )}
      </header>
      {sys.error && <div className="callout bad">{errorText(sys.error)}</div>}

      {d && (
        <div className="admin-grid">
          <section className="card pad-card">
            <h2>Memory</h2>
            <Usage label="Heap" used={d.usedHeapBytes} total={d.maxHeapBytes} />
            <dl className="kv">
              <dt>Non-heap (metaspace, code cache)</dt>
              <dd className="mono">
                {d.usedNonHeap} <span className="muted">of {d.totalNonHeap} committed</span>
              </dd>
            </dl>
            <h3 className="sub-h">Garbage collection</h3>
            <table className="table compact">
              <thead>
                <tr>
                  <th>Collector</th>
                  <th className="num">Runs</th>
                  <th className="num">Total time</th>
                </tr>
              </thead>
              <tbody>
                {d.garbageCollection.map((g) => (
                  <tr key={g.name}>
                    <td>{g.name}</td>
                    <td className="num mono">{g.collectionCount.toLocaleString('en-US')}</td>
                    <td className="num mono">{g.collectionTime}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="card pad-card">
            <h2>Repositories</h2>
            {repo('FlowFile repository', d.flowFileRepositoryStorageUsage, false, hist['flowfile'])}
            {d.contentRepositoryStorageUsage.map((r) => repo('Content repository', r, d.contentRepositoryStorageUsage.length > 1, hist['content.' + r.identifier]))}
            {d.provenanceRepositoryStorageUsage.map((r) => repo('Provenance repository', r, d.provenanceRepositoryStorageUsage.length > 1, hist['provenance.' + r.identifier]))}
            <p className="muted small">A full content repository stops all processing. Archive settings in nifi.properties control how much old content is kept.</p>
          </section>

          <section className="card pad-card">
            <h2>Thread pool</h2>
            <label className="field">
              <span>Maximum timer-driven threads</span>
              <div className="inline">
                <input type="number" min={1} value={threads ?? cfg.data?.component.maxTimerDrivenThreadCount ?? ''} onChange={(e) => setThreads(e.target.value)} disabled={!cfg.data || busy} />
                <button className="btn primary" disabled={threads == null || busy || Number(threads) < 1} onClick={saveThreads}>
                  Save
                </button>
              </div>
              <small className="muted">Shared by all timer-driven processors. A common starting point is 2–4× the number of cores{d ? ` (${d.availableProcessors} here)` : ''}.</small>
            </label>
            {cfg.error && <div className="muted small">{errorText(cfg.error)}</div>}
          </section>

          <section className="card pad-card span-2">
            <h2>Cluster</h2>
            {cluster.loading && !cluster.data ? (
              <p className="muted">Loading…</p>
            ) : cluster.data === null ? (
              <p className="muted">This NiFi runs standalone (not clustered).</p>
            ) : cluster.error ? (
              <p className="muted">{errorText(cluster.error)}</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Node</th>
                    <th>Status</th>
                    <th>Roles</th>
                    <th className="num">Threads</th>
                    <th className="num">Queued</th>
                    <th>Heartbeat</th>
                  </tr>
                </thead>
                <tbody>
                  {(cluster.data ?? []).map((n) => (
                    <tr key={n.nodeId}>
                      <td className="mono">
                        {n.address}:{n.apiPort}
                      </td>
                      <td>
                        <span className={`pill ${n.status === 'CONNECTED' ? 'running' : 'stopped'}`}>{n.status}</span>
                      </td>
                      <td className="small">{(n.roles ?? []).join(', ')}</td>
                      <td className="num mono">{n.activeThreadCount ?? '—'}</td>
                      <td className="num mono">{n.queued ?? '—'}</td>
                      <td className="small muted">{n.heartbeat ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}
    </div>
  )
}
