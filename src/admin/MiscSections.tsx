import { useState } from 'react'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { shortType } from '../lib/format'
import { Icon } from '../ui/Icon'

export function ReportingSection() {
  const client = useClient()
  const toast = useToast()
  const tasks = usePolling(() => client.getReportingTasks(), [client], 10_000)
  const [busy, setBusy] = useState<string | null>(null)

  const act = async (id: string, state: 'RUNNING' | 'STOPPED') => {
    const t = tasks.data?.find((x) => x.id === id)
    if (!t) return
    setBusy(id)
    try {
      await client.setReportingTaskState(id, t.revision, state)
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} “${t.component.name}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(null)
      tasks.refresh()
    }
  }

  return (
    <div className="admin-page">
      <header className="page-head">
        <div>
          <h1>Reporting tasks</h1>
          <p className="muted">Background tasks that export NiFi's metrics and events to other systems.</p>
        </div>
      </header>
      {tasks.error && <div className="callout bad">{errorText(tasks.error)}</div>}
      <section className="card">
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Schedule</th>
              <th>State</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(tasks.data ?? []).map((t) => {
              const invalid = !!t.component.validationErrors?.length
              const running = t.component.state === 'RUNNING'
              return (
                <tr key={t.id}>
                  <td>
                    <strong>{t.component.name}</strong>
                    {invalid && <div className="warn-text small">{t.component.validationErrors![0]}</div>}
                  </td>
                  <td className="small">{shortType(t.component.type)}</td>
                  <td className="small mono">{t.component.schedulingPeriod}</td>
                  <td>
                    <span className={`pill ${running ? 'running' : invalid ? 'invalid' : 'stopped'}`}>{running ? 'running' : invalid ? 'invalid' : t.component.state.toLowerCase()}</span>
                  </td>
                  <td className="num">
                    {running ? (
                      <button className="btn small" disabled={busy === t.id} onClick={() => act(t.id, 'STOPPED')}>
                        <Icon name="stop" size={12} /> Stop
                      </button>
                    ) : (
                      <button className="btn small" disabled={busy === t.id || invalid || t.component.state === 'DISABLED'} onClick={() => act(t.id, 'RUNNING')}>
                        <Icon name="play" size={12} /> Start
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
            {!tasks.data?.length && (
              <tr>
                <td colSpan={5} className="muted">
                  {tasks.loading ? 'Loading…' : 'No reporting tasks configured.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </div>
  )
}

export function RegistrySection() {
  const client = useClient()
  const regs = usePolling(() => client.getRegistryClients(), [client], 60_000)
  return (
    <div className="admin-page">
      <header className="page-head">
        <div>
          <h1>Registry clients</h1>
          <p className="muted">Where versioned process groups are committed (NiFi Registry, GitHub, GitLab, Bitbucket…).</p>
        </div>
      </header>
      {regs.error && <div className="callout bad">{errorText(regs.error)}</div>}
      <div className="card-grid">
        {(regs.data ?? []).map((r) => (
          <section key={r.id} className="card pad-card">
            <h2>{r.component.name}</h2>
            <div className="muted small">{shortType(r.component.type)}</div>
            {r.component.description && <p>{r.component.description}</p>}
            <dl className="kv">
              {Object.entries(r.component.properties ?? {}).map(([k, v]) => [
                <dt key={k + 't'}>{k}</dt>,
                <dd key={k + 'd'} className="mono small">
                  {v ?? <span className="muted">not set</span>}
                </dd>,
              ])}
            </dl>
            {r.component.validationErrors?.length ? <div className="callout warn small">{r.component.validationErrors[0]}</div> : null}
          </section>
        ))}
        {!regs.data?.length && <p className="muted">{regs.loading ? 'Loading…' : 'No registry clients configured.'}</p>}
      </div>
    </div>
  )
}

const ACTION_LABEL: Record<string, string> = { read: 'view', write: 'modify' }

export function UsersSection() {
  const client = useClient()
  const tenants = usePolling(() => client.getTenants(), [client], 60_000)
  const [filter, setFilter] = useState('')
  const data = tenants.data
  const f = filter.trim().toLowerCase()

  return (
    <div className="admin-page">
      <header className="page-head">
        <div>
          <h1>Users & policies</h1>
          <p className="muted">Identities NiFi knows about, their groups and the access policies granted to them.</p>
        </div>
      </header>
      {tenants.error && <div className="callout bad">{errorText(tenants.error)}</div>}
      {data && 'unsupported' in data && <div className="callout info">{data.unsupported}</div>}
      {data && 'users' in data && (
        <>
          <div className="dash-filters">
            <input className="filter small wide" placeholder="Filter users, groups or resources…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <span className="muted small">
              {data.users.length} users · {data.groups.length} groups
            </span>
          </div>
          <div className="admin-grid">
            <section className="card span-2">
              <header>
                <h2>Users</h2>
              </header>
              <table className="table">
                <thead>
                  <tr>
                    <th>Identity</th>
                    <th>Groups</th>
                    <th>Direct policies</th>
                  </tr>
                </thead>
                <tbody>
                  {data.users
                    .filter((u) => !f || u.component.identity.toLowerCase().includes(f) || (u.component.userGroups ?? []).some((g) => g.component.identity.toLowerCase().includes(f)) || (u.component.accessPolicies ?? []).some((p) => p.component.resource.includes(f)))
                    .map((u) => (
                      <tr key={u.id}>
                        <td>
                          <span className="avatar small">{u.component.identity.slice(0, 1).toUpperCase()}</span> {u.component.identity}
                          {u.component.configurable === false && <span className="tag">from provider</span>}
                        </td>
                        <td>
                          <div className="chips">
                            {(u.component.userGroups ?? []).map((g) => (
                              <span key={g.id} className="chip">
                                {g.component.identity}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className="chips">
                            {(u.component.accessPolicies ?? []).map((p) => (
                              <span key={p.id} className={`chip ${p.component.action === 'write' ? 'chip-strong' : ''}`} title={`${p.component.action} ${p.component.resource}`}>
                                {ACTION_LABEL[p.component.action] ?? p.component.action} {p.component.resource}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </section>
            <section className="card">
              <header>
                <h2>Groups</h2>
              </header>
              <ul className="list">
                {data.groups.map((g) => (
                  <li key={g.id}>
                    <div>
                      <strong>{g.component.identity}</strong>
                      <div className="muted small">{(g.component.users ?? []).map((u) => u.component.identity).join(', ') || 'no members'}</div>
                      <div className="chips">
                        {(g.component.accessPolicies ?? []).map((p) => (
                          <span key={p.id} className={`chip ${p.component.action === 'write' ? 'chip-strong' : ''}`}>
                            {ACTION_LABEL[p.component.action] ?? p.component.action} {p.component.resource}
                          </span>
                        ))}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <p className="muted small">Read-only for now. Adding users and editing policies is on the roadmap.</p>
        </>
      )}
    </div>
  )
}
