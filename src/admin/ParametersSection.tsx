import { useEffect, useMemo, useState } from 'react'
import type { ParameterChange } from '../api/client'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { navigate } from '../lib/route'
import { Icon } from '../ui/Icon'

interface Draft {
  [name: string]: ParameterChange
}

export function ParametersSection({ select }: { select?: string }) {
  const client = useClient()
  const toast = useToast()
  const contexts = usePolling(() => client.getParameterContexts(), [client], 15_000)
  const list = (contexts.data ?? []).slice().sort((a, b) => a.component.name.localeCompare(b.component.name))
  const ctx = list.find((c) => c.id === select) ?? list[0]
  const [draft, setDraft] = useState<Draft>({})
  const [filter, setFilter] = useState('')
  const [adding, setAdding] = useState({ name: '', value: '', sensitive: false })
  const [progress, setProgress] = useState<{ pct: number; step: string } | null>(null)

  useEffect(() => {
    setDraft({})
    setFilter('')
  }, [ctx?.id])

  const params = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return (ctx?.component.parameters ?? [])
      .map((p) => p.parameter)
      .filter((p) => !f || p.name.toLowerCase().includes(f) || (p.description ?? '').toLowerCase().includes(f) || (!p.sensitive && (p.value ?? '').toLowerCase().includes(f)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [ctx, filter])
  const changes = Object.values(draft)

  const apply = async () => {
    if (!ctx) return
    setProgress({ pct: 0, step: 'Submitting' })
    try {
      await client.updateParameters(ctx, changes, (pct, step) => setProgress({ pct, step }))
      toast.push('ok', `Updated ${changes.length} parameter(s) in “${ctx.component.name}”`)
      setDraft({})
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setProgress(null)
      contexts.refresh()
    }
  }

  return (
    <div className="admin-page">
      <header className="page-head">
        <div>
          <h1>Parameter contexts</h1>
          <p className="muted">Environment-specific settings and secrets that processors reference as #{'{'}name{'}'}.</p>
        </div>
      </header>
      {contexts.error && <div className="callout bad">{errorText(contexts.error)}</div>}
      <div className="params-layout">
        <ul className="ctx-list">
          {list.map((c) => (
            <li key={c.id}>
              <button className={ctx?.id === c.id ? 'on' : ''} onClick={() => navigate({ view: 'admin', section: 'parameters', select: c.id }, true)}>
                <strong>{c.component.name}</strong>
                <small className="muted">
                  {c.component.parameters.length} parameters · {c.component.boundProcessGroups?.length ?? 0} groups
                </small>
              </button>
            </li>
          ))}
          {!list.length && <li className="muted pad">{contexts.loading ? 'Loading…' : 'No parameter contexts.'}</li>}
        </ul>

        {ctx && (
          <section className="card ctx-detail">
            <header>
              <div>
                <h2>{ctx.component.name}</h2>
                {ctx.component.description && <div className="muted small">{ctx.component.description}</div>}
              </div>
              <span className="spacer" />
              <input className="filter small" placeholder="Filter parameters…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </header>
            <div className="chips pad-chips">
              <span className="muted small">Used by</span>
              {(ctx.component.boundProcessGroups ?? []).map((g) => (
                <button key={g.id} className="chip clickable" onClick={() => navigate({ view: 'flow', groupId: g.id })}>
                  <Icon name="folder" size={11} /> {g.component?.name ?? g.id}
                </button>
              ))}
              {!ctx.component.boundProcessGroups?.length && <span className="muted small">no process group</span>}
            </div>
            <table className="table params-table">
              <thead>
                <tr>
                  <th style={{ width: '28%' }}>Name</th>
                  <th>Value</th>
                  <th style={{ width: '30%' }}>Description</th>
                </tr>
              </thead>
              <tbody>
                {params.map((p) => {
                  const d = draft[p.name]
                  return (
                    <tr key={p.name} className={d ? 'dirty-row' : ''}>
                      <td>
                        <code>{p.name}</code>
                        {p.sensitive && <span className="tag">sensitive</span>}
                        {p.inherited && <span className="tag">inherited</span>}
                      </td>
                      <td>
                        <input
                          type={p.sensitive ? 'password' : 'text'}
                          value={d ? (d.value ?? '') : p.sensitive ? '' : (p.value ?? '')}
                          placeholder={p.sensitive ? (p.value ? 'Value set · type to replace' : 'No value') : 'No value'}
                          disabled={!!progress || p.inherited}
                          autoComplete="new-password"
                          spellCheck={false}
                          onChange={(e) => {
                            const v = e.target.value
                            setDraft((x) => {
                              const n = { ...x }
                              if (!p.sensitive && v === (p.value ?? '')) delete n[p.name]
                              else n[p.name] = { name: p.name, value: v, sensitive: p.sensitive }
                              return n
                            })
                          }}
                        />
                      </td>
                      <td className="small muted">{p.description}</td>
                    </tr>
                  )
                })}
                <tr className="add-row">
                  <td>
                    <input placeholder="new.parameter" value={adding.name} disabled={!!progress} onChange={(e) => setAdding((a) => ({ ...a, name: e.target.value }))} />
                  </td>
                  <td>
                    <div className="inline">
                      <input type={adding.sensitive ? 'password' : 'text'} placeholder="value" value={adding.value} disabled={!!progress} onChange={(e) => setAdding((a) => ({ ...a, value: e.target.value }))} autoComplete="new-password" />
                      <label className="check">
                        <input type="checkbox" checked={adding.sensitive} onChange={(e) => setAdding((a) => ({ ...a, sensitive: e.target.checked }))} /> sensitive
                      </label>
                    </div>
                  </td>
                  <td>
                    <button
                      className="btn small"
                      disabled={!adding.name.trim() || ctx.component.parameters.some((p) => p.parameter.name === adding.name.trim()) || !!progress}
                      onClick={() => {
                        const name = adding.name.trim()
                        setDraft((x) => ({ ...x, [name]: { name, value: adding.value, sensitive: adding.sensitive } }))
                        setAdding({ name: '', value: '', sensitive: false })
                      }}
                    >
                      Add
                    </button>
                  </td>
                </tr>
                {changes
                  .filter((c) => !ctx.component.parameters.some((p) => p.parameter.name === c.name))
                  .map((c) => (
                    <tr key={'new' + c.name} className="dirty-row">
                      <td>
                        <code>{c.name}</code> <span className="tag">new</span>
                      </td>
                      <td className="mono small">{c.sensitive ? '••••••' : c.value}</td>
                      <td />
                    </tr>
                  ))}
              </tbody>
            </table>
            {(changes.length > 0 || progress) && (
              <div className="save-bar static">
                {progress ? (
                  <>
                    <div className="progress">
                      <div className="bar">
                        <span style={{ width: `${progress.pct}%` }} />
                      </div>
                      <span className="small">{progress.step || 'Applying'}…</span>
                    </div>
                  </>
                ) : (
                  <>
                    <span>{changes.length} change(s). NiFi stops and restarts the components that use these parameters while applying.</span>
                    <span className="spacer" />
                    <button className="btn ghost" onClick={() => setDraft({})}>
                      Discard
                    </button>
                    <button className="btn primary" onClick={apply}>
                      <Icon name="check" size={13} /> Apply
                    </button>
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
