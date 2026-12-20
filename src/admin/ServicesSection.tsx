import { useMemo, useState } from 'react'
import type { ProcessGroupStatusSnapshot } from '../api/types'
import type { ControllerServiceEntity, ServiceState } from '../api/adminTypes'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { navigate } from '../lib/route'
import { shortType } from '../lib/format'
import { Icon } from '../ui/Icon'

export function groupPaths(root: ProcessGroupStatusSnapshot | null): Map<string, string> {
  const m = new Map<string, string>()
  if (!root) return m
  const walk = (g: ProcessGroupStatusSnapshot, path: string[]) => {
    m.set(g.id, path.length ? path.join(' / ') : 'Root group')
    for (const c of g.processGroupStatusSnapshots ?? []) walk(c.processGroupStatusSnapshot, [...path, c.processGroupStatusSnapshot.name])
  }
  walk(root, [])
  return m
}

const STATE_TONE: Record<ServiceState, string> = { ENABLED: 'running', ENABLING: 'validating', DISABLED: 'stopped', DISABLING: 'validating' }

function serviceTone(s: ControllerServiceEntity) {
  if (s.component.validationStatus === 'INVALID' && s.component.state === 'DISABLED') return 'invalid'
  return STATE_TONE[s.component.state] ?? 'stopped'
}

export function ServicesSection({ select }: { select?: string }) {
  const client = useClient()
  const toast = useToast()
  const services = usePolling(() => client.getControllerServices(), [client], 8000)
  const tree = usePolling(() => client.getGroupStatus('root', true), [client], 60_000)
  const paths = useMemo(() => groupPaths(tree.data), [tree.data])
  const [filter, setFilter] = useState('')
  const [state, setState] = useState<'all' | 'ENABLED' | 'DISABLED' | 'invalid'>('all')
  const [busy, setBusy] = useState(false)

  const list = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return (services.data ?? [])
      .filter((s) => !f || s.component.name.toLowerCase().includes(f) || s.component.type.toLowerCase().includes(f))
      .filter((s) => (state === 'all' ? true : state === 'invalid' ? s.component.validationStatus === 'INVALID' : s.component.state === state))
      .sort((a, b) => a.component.name.localeCompare(b.component.name))
  }, [services.data, filter, state])

  const selected = (services.data ?? []).find((s) => s.id === select)
  const counts = useMemo(() => {
    const all = services.data ?? []
    return { all: all.length, ENABLED: all.filter((s) => s.component.state === 'ENABLED').length, DISABLED: all.filter((s) => s.component.state === 'DISABLED').length, invalid: all.filter((s) => s.component.validationStatus === 'INVALID').length }
  }, [services.data])

  const scope = (s: ControllerServiceEntity) => (s.parentGroupId ?? s.component.parentGroupId ? (paths.get((s.parentGroupId ?? s.component.parentGroupId)!) ?? 'Process group') : 'Controller (management)')

  const toggle = async (s: ControllerServiceEntity) => {
    const target = s.component.state === 'ENABLED' ? 'DISABLED' : 'ENABLED'
    setBusy(true)
    try {
      await client.setControllerServiceState(s.id, s.revision, target)
      toast.push('ok', `${target === 'ENABLED' ? 'Enabling' : 'Disabling'} “${s.component.name}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
      services.refresh()
    }
  }

  return (
    <div className="admin-page split">
      <div className="split-main">
        <header className="page-head">
          <div>
            <h1>Controller services</h1>
            <p className="muted">Shared connections, record readers/writers and credentials used by processors, across every process group.</p>
          </div>
        </header>
        <div className="dash-filters">
          <input className="filter small wide" placeholder="Filter by name or type…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <div className="seg">
            {(['all', 'ENABLED', 'DISABLED', 'invalid'] as const).map((k) => (
              <button key={k} className={state === k ? 'on' : ''} aria-pressed={state === k} onClick={() => setState(k)}>
                {k === 'all' ? 'All' : k === 'invalid' ? 'Invalid' : k[0] + k.slice(1).toLowerCase()} {counts[k]}
              </button>
            ))}
          </div>
        </div>
        {services.error && <div className="callout bad">{errorText(services.error)}</div>}
        <section className="card">
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Scope</th>
                <th className="num">Used by</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.id} className={`clickable ${select === s.id ? 'row-selected' : ''}`} onClick={() => navigate({ view: 'admin', section: 'services', select: s.id }, true)}>
                  <td>
                    <strong>{s.component.name}</strong>
                    {s.component.validationStatus === 'INVALID' && (
                      <span className="warn-text small">
                        {' '}
                        <Icon name="warn" size={11} /> invalid
                      </span>
                    )}
                  </td>
                  <td className="small">{shortType(s.component.type)}</td>
                  <td className="small muted">{scope(s)}</td>
                  <td className="num mono">{s.component.referencingComponents?.length ?? 0}</td>
                  <td>
                    <span className={`pill ${serviceTone(s)}`}>{s.component.state.toLowerCase()}</span>
                  </td>
                </tr>
              ))}
              {!list.length && (
                <tr>
                  <td colSpan={5} className="muted">
                    {services.loading ? 'Loading…' : 'No controller services match.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      {selected && (
        <aside className="detail-pane">
          <div className="inspector-top">
            <span className="eyebrow">Controller service</span>
            <span className="spacer" />
            <button className="icon-btn" title="Close" onClick={() => navigate({ view: 'admin', section: 'services' }, true)}>
              <Icon name="x" size={15} />
            </button>
          </div>
          <div className="inspector-body">
            <div>
              <h3 className="insp-h">{selected.component.name}</h3>
              <div className="muted small">
                {shortType(selected.component.type)} · {selected.component.bundle?.artifact} {selected.component.bundle?.version}
              </div>
              <div className="muted small">{scope(selected)}</div>
            </div>
            <div className="insp-actions">
              <button className={`btn ${selected.component.state === 'ENABLED' ? '' : 'primary'}`} disabled={busy || selected.component.state === 'ENABLING' || selected.component.state === 'DISABLING'} onClick={() => toggle(selected)}>
                {selected.component.state === 'ENABLED' ? 'Disable' : 'Enable'}
              </button>
              <span className="spacer" />
              <span className={`pill ${serviceTone(selected)}`}>{selected.component.state.toLowerCase()}</span>
            </div>
            {selected.component.validationErrors?.length ? (
              <div className="callout warn">
                <strong>Why it can't be enabled</strong>
                <ul>
                  {selected.component.validationErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {selected.component.state === 'ENABLED' && (selected.component.referencingComponents ?? []).some((r) => r.component.state === 'RUNNING') && (
              <div className="callout info">Disabling requires stopping the processors that use it first.</div>
            )}
            <h4 className="sub-h">Used by {selected.component.referencingComponents?.length ?? 0}</h4>
            <ul className="list compact">
              {(selected.component.referencingComponents ?? []).map((r) => (
                <li key={r.id} className={r.component.groupId ? 'clickable' : ''} onClick={() => r.component.groupId && navigate({ view: 'flow', groupId: r.component.groupId, select: r.id })}>
                  <span className={`state-chip ${r.component.state === 'RUNNING' ? 'running' : 'stopped'}`}>
                    <Icon name={r.component.state === 'RUNNING' ? 'play' : 'stop'} size={11} />
                  </span>
                  <div>
                    <div>{r.component.name}</div>
                    <div className="muted small">{r.component.referenceType}</div>
                  </div>
                </li>
              ))}
              {!selected.component.referencingComponents?.length && <li className="muted">Nothing uses this service.</li>}
            </ul>
            <h4 className="sub-h">Properties</h4>
            <dl className="kv props-kv">
              {Object.entries(selected.component.properties ?? {}).map(([k, v]) => {
                const desc = selected.component.descriptors?.[k]
                return [
                  <dt key={k + 't'} title={desc?.description}>
                    {desc?.displayName ?? k}
                  </dt>,
                  <dd key={k + 'd'} className="mono">
                    {v == null ? <span className="muted">not set</span> : desc?.sensitive ? '••••••' : v}
                  </dd>,
                ]
              })}
            </dl>
            <p className="muted small">Editing service properties is coming next; use NiFi's UI for that for now.</p>
          </div>
        </aside>
      )}
    </div>
  )
}
