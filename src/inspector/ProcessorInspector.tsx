import { useEffect, useMemo, useState } from 'react'
import type { ConnectionEntity, ProcessorEntity, PropertyDescriptor } from '../api/types'
import { NiFiError, type ProcessorPatch } from '../api/client'
import { errorText, useClient, useToast } from '../lib/hooks'
import { processorState, STATE_ICON, STATE_LABEL } from '../lib/status'
import { shortType, splitCountSize } from '../lib/format'
import { Icon } from '../ui/Icon'
import { ProvenanceTab } from './ProvenanceTab'
import { AdviceBox } from '../ui/Advice'
import { adviseForAll } from '../lib/runbook'
import { timeAgo } from '../lib/format'

type Tab = 'properties' | 'scheduling' | 'relationships' | 'provenance'

interface Draft {
  properties: Record<string, string | null>
  scheduling: Partial<{
    schedulingStrategy: string
    schedulingPeriod: string
    concurrentlySchedulableTaskCount: number
    penaltyDuration: string
    yieldDuration: string
    bulletinLevel: string
    comments: string
  }>
  autoTerminate?: string[]
  name?: string
}

const emptyDraft = (): Draft => ({ properties: {}, scheduling: {} })
const isDirty = (d: Draft) => Object.keys(d.properties).length > 0 || Object.keys(d.scheduling).length > 0 || d.autoTerminate !== undefined || d.name !== undefined

interface Props {
  entity: ProcessorEntity // from the latest flow poll (status + revision)
  connections: ConnectionEntity[]
  onChanged: () => void
  onSelect: (id: string) => void
}

export function ProcessorInspector({ entity, connections, onChanged, onSelect }: Props) {
  const client = useClient()
  const toast = useToast()
  const [full, setFull] = useState<ProcessorEntity | null>(null)
  const [draft, setDraft] = useState<Draft>(emptyDraft)
  const [tab, setTab] = useState<Tab>('properties')
  const [busy, setBusy] = useState(false)
  const dirty = isDirty(draft)

  // (Re)load the full processor when it is opened or changed elsewhere, unless the user is editing.
  const serverVersion = entity.revision.version
  useEffect(() => {
    if (full && full.id === entity.id && (full.revision.version === serverVersion || dirty)) return
    let cancelled = false
    client
      .getProcessor(entity.id)
      .then((p) => {
        if (!cancelled) setFull(p)
      })
      .catch((e) => toast.push('error', errorText(e)))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.id, serverVersion])

  useEffect(() => {
    setDraft(emptyDraft())
  }, [entity.id])

  const p = full && full.id === entity.id ? { ...full, status: entity.status, bulletins: entity.bulletins, component: { ...full.component, state: entity.component.state, validationErrors: entity.component.validationErrors, validationStatus: entity.component.validationStatus } } : entity
  const st = processorState(p)
  const running = p.component.state === 'RUNNING'
  const s = p.status?.aggregateSnapshot

  async function run(action: () => Promise<unknown>, ok?: string) {
    setBusy(true)
    try {
      await action()
      if (ok) toast.push('ok', ok)
    } catch (e) {
      toast.push('error', errorText(e))
      if (e instanceof NiFiError && e.status === 409) setFull(await client.getProcessor(entity.id).catch(() => full))
    } finally {
      setBusy(false)
      onChanged()
    }
  }

  const rev = () => full?.revision ?? entity.revision

  const setState = (state: 'RUNNING' | 'STOPPED' | 'DISABLED') =>
    run(async () => {
      const r = await client.setProcessorState(entity.id, rev(), state)
      setFull((f) => (f ? { ...f, revision: r.revision, component: { ...f.component, state: r.component.state } } : f))
    })

  const save = () =>
    run(async () => {
      const patch: ProcessorPatch = { id: entity.id }
      if (draft.name !== undefined) patch.name = draft.name
      const config: ProcessorPatch['config'] = { ...draft.scheduling }
      if (Object.keys(draft.properties).length) config.properties = draft.properties
      if (draft.autoTerminate) config.autoTerminatedRelationships = draft.autoTerminate
      if (Object.keys(config).length) patch.config = config
      const updated = await client.updateProcessor(rev(), patch)
      setFull(updated)
      setDraft(emptyDraft())
    }, 'Configuration saved')

  const editable = !running && !busy

  return (
    <div className="inspector-body">
      <div className="insp-head">
        <span className={`state-chip big ${st}`}>
          <Icon name={STATE_ICON[st]} size={14} />
        </span>
        <div className="insp-title">
          <input
            className="title-input"
            value={draft.name ?? p.component.name}
            disabled={busy}
            onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value === p.component.name ? undefined : e.target.value }))}
            aria-label="Processor name"
          />
          <div className="muted small">
            {shortType(p.component.type)} {p.component.bundle && `· ${p.component.bundle.artifact} ${p.component.bundle.version}`}
          </div>
        </div>
      </div>

      <div className="insp-actions">
        {running ? (
          <button className="btn" disabled={busy} onClick={() => setState('STOPPED')}>
            <Icon name="stop" size={13} /> Stop
          </button>
        ) : (
          <button className="btn primary" disabled={busy || st === 'invalid' || st === 'disabled'} onClick={() => setState('RUNNING')} title={st === 'invalid' ? 'Fix validation errors first' : ''}>
            <Icon name="play" size={13} /> Start
          </button>
        )}
        {st === 'disabled' ? (
          <button className="btn" disabled={busy} onClick={() => setState('STOPPED')}>
            Enable
          </button>
        ) : (
          !running && (
            <button className="btn ghost" disabled={busy} onClick={() => setState('DISABLED')}>
              <Icon name="ban" size={13} /> Disable
            </button>
          )
        )}
        <span className="spacer" />
        <span className={`pill ${st}`}>{STATE_LABEL[st]}</span>
      </div>

      {p.component.validationErrors?.length ? (
        <div className="callout warn">
          <strong>Why it can't run</strong>
          <ul>
            {p.component.validationErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <AdviceBox advice={adviseForAll(p.component.validationErrors)} compact />
        </div>
      ) : null}

      {(p.bulletins?.length ?? 0) > 0 && (
        <div className="callout bad bulletin-box">
          <strong>Recent bulletins</strong>
          <ul className="plain">
            {p.bulletins!
              .slice(-2)
              .reverse()
              .map((b) => (
                <li key={b.id}>
                  <span className="muted small">{timeAgo(b.bulletin?.timestamp ?? b.timestamp)} · {b.bulletin?.level}</span>
                  <div className="small">{b.bulletin?.message}</div>
                </li>
              ))}
          </ul>
          <AdviceBox advice={adviseForAll(p.bulletins!.map((b) => b.bulletin?.message))} compact />
        </div>
      )}

      {running && (
        <div className="callout info">
          Configuration is read-only while the processor runs.{' '}
          <button className="link" onClick={() => setState('STOPPED')} disabled={busy}>
            Stop to edit
          </button>
        </div>
      )}

      <div className="mini-stats">
        {(
          [
            ['In', s?.input],
            ['Out', s?.output],
            ['Read', s?.read],
            ['Written', s?.written],
            ['Tasks', s?.tasks],
            ['Task time', s?.tasksDuration],
          ] as const
        ).map(([k, v]) => {
          const { count, size } = splitCountSize(v)
          return (
            <div key={k}>
              <div className="muted small">{k}</div>
              <div className="mono">
                {count} {size && <span className="muted">{size}</span>}
              </div>
            </div>
          )
        })}
      </div>

      <div className="tabs" role="tablist">
        {(['properties', 'scheduling', 'relationships', 'provenance'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {tab === 'provenance' ? (
        <ProvenanceTab processorId={entity.id} />
      ) : !full ? (
        <div className="muted pad">Loading configuration…</div>
      ) : tab === 'properties' ? (
        <PropertiesEditor processor={full} draft={draft} setDraft={setDraft} editable={editable} />
      ) : tab === 'scheduling' ? (
        <SchedulingEditor processor={full} draft={draft} setDraft={setDraft} editable={editable} />
      ) : (
        <RelationshipsEditor processor={full} draft={draft} setDraft={setDraft} editable={editable} connections={connections} onSelect={onSelect} />
      )}

      {dirty && (
        <div className="save-bar">
          <span>
            {Object.keys(draft.properties).length + Object.keys(draft.scheduling).length + (draft.autoTerminate ? 1 : 0) + (draft.name !== undefined ? 1 : 0)} unsaved change(s)
          </span>
          <span className="spacer" />
          <button className="btn ghost" onClick={() => setDraft(emptyDraft())} disabled={busy}>
            Discard
          </button>
          <button className="btn primary" onClick={save} disabled={busy || (running && (Object.keys(draft.properties).length > 0 || Object.keys(draft.scheduling).length > 0 || !!draft.autoTerminate))}>
            <Icon name="check" size={13} /> Apply
          </button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- properties

function PropertiesEditor({ processor, draft, setDraft, editable }: { processor: ProcessorEntity; draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft>>; editable: boolean }) {
  const [filter, setFilter] = useState('')
  const [newName, setNewName] = useState('')
  const { properties, descriptors } = processor.component.config
  const names = useMemo(() => {
    const all = Array.from(new Set([...Object.keys(descriptors), ...Object.keys(properties), ...Object.keys(draft.properties)]))
    const f = filter.trim().toLowerCase()
    return all.filter((n) => {
      if (!f) return true
      const dsc = descriptors[n]
      const v = draft.properties[n] ?? properties[n] ?? ''
      return n.toLowerCase().includes(f) || (dsc?.displayName ?? '').toLowerCase().includes(f) || String(v).toLowerCase().includes(f)
    })
  }, [descriptors, properties, draft.properties, filter])

  const set = (name: string, value: string | null) =>
    setDraft((d) => {
      const next = { ...d.properties }
      const original = properties[name] ?? null
      if (value === original) delete next[name]
      else next[name] = value
      return { ...d, properties: next }
    })

  return (
    <div className="props">
      <input className="filter" placeholder="Filter properties…" value={filter} onChange={(e) => setFilter(e.target.value)} />
      {names.map((n) => (
        <PropertyRow
          key={n}
          name={n}
          descriptor={descriptors[n]}
          value={n in draft.properties ? draft.properties[n] : (properties[n] ?? null)}
          dirty={n in draft.properties}
          editable={editable}
          onChange={(v) => set(n, v)}
          onRevert={() =>
            setDraft((d) => {
              const next = { ...d.properties }
              delete next[n]
              return { ...d, properties: next }
            })
          }
        />
      ))}
      {editable && (
        <form
          className="add-prop"
          onSubmit={(e) => {
            e.preventDefault()
            const n = newName.trim()
            if (!n || n in descriptors || n in draft.properties) return
            set(n, '')
            setNewName('')
          }}
        >
          <input placeholder="Add dynamic property…" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button className="btn ghost" type="submit" disabled={!newName.trim()}>
            Add
          </button>
        </form>
      )}
    </div>
  )
}

function PropertyRow({ name, descriptor, value, dirty, editable, onChange, onRevert }: { name: string; descriptor?: PropertyDescriptor; value: string | null; dirty: boolean; editable: boolean; onChange: (v: string | null) => void; onRevert: () => void }) {
  const label = descriptor?.displayName ?? name
  const def = descriptor?.defaultValue
  const allow = descriptor?.allowableValues
  const sensitive = descriptor?.sensitive
  const long = (value ?? '').length > 48 || (value ?? '').includes('\n')
  const missing = descriptor?.required && (value === null || value === '') && !def
  return (
    <div className={`prop ${dirty ? 'dirty' : ''} ${missing ? 'missing' : ''}`}>
      <div className="prop-label">
        <span title={descriptor?.description ?? ''}>{label}</span>
        {descriptor?.required && <span className="req" title="Required">*</span>}
        {(descriptor?.supportsEl || (descriptor?.expressionLanguageScope && descriptor.expressionLanguageScope !== 'NONE')) && (
          <span className="tag" title="Supports Expression Language">EL</span>
        )}
        {descriptor?.identifiesControllerService && (
          <span className="tag" title={descriptor.identifiesControllerService}>
            Service
          </span>
        )}
        {(descriptor?.dynamic || !descriptor) && <span className="tag">dynamic</span>}
        {dirty && (
          <button className="link small" onClick={onRevert}>
            revert
          </button>
        )}
      </div>
      {allow ? (
        <select disabled={!editable} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}>
          <option value="">{def ? `Default (${def})` : '— not set —'}</option>
          {allow.map((a) => (
            <option key={a.allowableValue.value} value={a.allowableValue.value} title={a.allowableValue.description}>
              {a.allowableValue.displayName}
            </option>
          ))}
        </select>
      ) : sensitive ? (
        <input type="password" disabled={!editable} placeholder={value ? 'Sensitive value set' : 'No value set'} value={dirty ? (value ?? '') : ''} onChange={(e) => onChange(e.target.value)} autoComplete="new-password" />
      ) : long ? (
        <textarea disabled={!editable} value={value ?? ''} placeholder={def ? `Default: ${def}` : 'No value set'} rows={Math.min(8, Math.max(2, (value ?? '').split('\n').length + 1))} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      ) : (
        <input disabled={!editable} value={value ?? ''} placeholder={def ? `Default: ${def}` : 'No value set'} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      )}
    </div>
  )
}

// ---------------------------------------------------------------- scheduling

function SchedulingEditor({ processor, draft, setDraft, editable }: { processor: ProcessorEntity; draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft>>; editable: boolean }) {
  const cfg = processor.component.config
  const val = <K extends keyof Draft['scheduling']>(k: K) => (k in draft.scheduling ? draft.scheduling[k] : (cfg[k as keyof typeof cfg] as Draft['scheduling'][K]))
  const set = <K extends keyof Draft['scheduling']>(k: K, v: Draft['scheduling'][K]) =>
    setDraft((d) => {
      const next = { ...d.scheduling }
      if (v === cfg[k as keyof typeof cfg]) delete next[k]
      else next[k] = v
      return { ...d, scheduling: next }
    })
  const field = (k: keyof Draft['scheduling'], label: string, hint?: string) => (
    <label className={`field ${k in draft.scheduling ? 'dirty' : ''}`}>
      <span>{label}</span>
      <input disabled={!editable} value={String(val(k) ?? '')} onChange={(e) => set(k, (k === 'concurrentlySchedulableTaskCount' ? Number(e.target.value) || 1 : e.target.value) as never)} />
      {hint && <small className="muted">{hint}</small>}
    </label>
  )
  return (
    <div className="form">
      <label className={`field ${'schedulingStrategy' in draft.scheduling ? 'dirty' : ''}`}>
        <span>Scheduling strategy</span>
        <select disabled={!editable} value={val('schedulingStrategy')} onChange={(e) => set('schedulingStrategy', e.target.value)}>
          <option value="TIMER_DRIVEN">Timer driven</option>
          <option value="CRON_DRIVEN">CRON driven</option>
        </select>
      </label>
      {field('schedulingPeriod', 'Run schedule', val('schedulingStrategy') === 'CRON_DRIVEN' ? 'Quartz cron, e.g. 0 0/5 * * * ?' : 'e.g. 0 sec, 30 sec, 5 min')}
      {field('concurrentlySchedulableTaskCount', 'Concurrent tasks')}
      {field('penaltyDuration', 'Penalty duration')}
      {field('yieldDuration', 'Yield duration')}
      <label className={`field ${'bulletinLevel' in draft.scheduling ? 'dirty' : ''}`}>
        <span>Bulletin level</span>
        <select disabled={!editable} value={val('bulletinLevel')} onChange={(e) => set('bulletinLevel', e.target.value)}>
          {['DEBUG', 'INFO', 'WARN', 'ERROR', 'NONE'].map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </label>
      <label className={`field ${'comments' in draft.scheduling ? 'dirty' : ''}`}>
        <span>Comments</span>
        <textarea disabled={!editable} rows={3} value={val('comments') ?? ''} onChange={(e) => set('comments', e.target.value)} />
      </label>
    </div>
  )
}

// ---------------------------------------------------------------- relationships

function RelationshipsEditor({ processor, draft, setDraft, editable, connections, onSelect }: { processor: ProcessorEntity; draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft>>; editable: boolean; connections: ConnectionEntity[]; onSelect: (id: string) => void }) {
  const rels = processor.component.relationships ?? []
  const current = draft.autoTerminate ?? rels.filter((r) => r.autoTerminate).map((r) => r.name)
  const original = rels.filter((r) => r.autoTerminate).map((r) => r.name)
  const toggle = (name: string, on: boolean) => {
    const next = on ? [...new Set([...current, name])] : current.filter((n) => n !== name)
    const same = next.length === original.length && next.every((n) => original.includes(n))
    setDraft((d) => ({ ...d, autoTerminate: same ? undefined : next }))
  }
  return (
    <div className="rels">
      {rels.map((r) => {
        const conns = connections.filter((c) => c.sourceId === processor.id && c.component?.selectedRelationships?.includes(r.name))
        const auto = current.includes(r.name)
        const dangling = !auto && conns.length === 0
        return (
          <div key={r.name} className={`rel ${dangling ? 'missing' : ''}`}>
            <div className="rel-head">
              <strong>{r.name}</strong>
              <label className="check">
                <input type="checkbox" disabled={!editable} checked={auto} onChange={(e) => toggle(r.name, e.target.checked)} /> auto-terminate
              </label>
            </div>
            {r.description && <div className="muted small">{r.description}</div>}
            <div className="small">
              {conns.length ? (
                conns.map((c) => (
                  <button key={c.id} className="link" onClick={() => onSelect(c.id)}>
                    → {c.component?.destination.name ?? c.destinationId}
                  </button>
                ))
              ) : auto ? (
                <span className="muted">Dropped (auto-terminated)</span>
              ) : (
                <span className="warn-text">Not connected and not auto-terminated</span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
