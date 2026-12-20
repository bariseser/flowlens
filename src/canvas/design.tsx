// Building flows: add components, connect them, import flow definitions.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ConnectableRef, Position, ProcessGroupFlowEntity, PortEntity } from '../api/types'
import type { ProcessorTypeInfo } from '../api/opsTypes'
import type { NiFiClient } from '../api/client'
import { errorText, useClient, useToast } from '../lib/hooks'
import { shortType } from '../lib/format'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'

let typesCache: { client: NiFiClient; types: ProcessorTypeInfo[] } | null = null

/** Searchable list of every processor type NiFi has installed. */
export function ProcessorPicker({ onPick, onClose }: { onPick: (t: ProcessorTypeInfo) => Promise<void>; onClose: () => void }) {
  const client = useClient()
  const [types, setTypes] = useState<ProcessorTypeInfo[] | null>(typesCache?.client === client ? typesCache.types : null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [active, setActive] = useState(0)
  const [busy, setBusy] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (types) return
    client
      .getProcessorTypes()
      .then((t) => {
        typesCache = { client, types: t }
        setTypes(t)
      })
      .catch((e) => setError(errorText(e)))
  }, [client, types])

  const topTags = useMemo(() => {
    const count = new Map<string, number>()
    for (const t of types ?? []) for (const g of t.tags ?? []) count.set(g.toLowerCase(), (count.get(g.toLowerCase()) ?? 0) + 1)
    return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([g]) => g)
  }, [types])

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase()
    const list = (types ?? []).filter((t) => (!tag || (t.tags ?? []).some((g) => g.toLowerCase() === tag)) && !t.deprecationReason)
    if (!term) return list.slice().sort((a, b) => shortType(a.type).localeCompare(shortType(b.type)))
    // name matches first, then tags, then description
    const score = (t: ProcessorTypeInfo) => {
      const n = shortType(t.type).toLowerCase()
      if (n === term) return 0
      if (n.startsWith(term)) return 1
      if (n.includes(term)) return 2
      if ((t.tags ?? []).some((g) => g.toLowerCase().includes(term))) return 3
      if ((t.description ?? '').toLowerCase().includes(term)) return 4
      return 9
    }
    return list
      .map((t) => [t, score(t)] as const)
      .filter(([, s]) => s < 9)
      .sort((a, b) => a[1] - b[1] || shortType(a[0].type).localeCompare(shortType(b[0].type)))
      .map(([t]) => t)
  }, [types, q, tag])

  useEffect(() => setActive(0), [q, tag])
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = async (t: ProcessorTypeInfo | undefined) => {
    if (!t || busy) return
    setBusy(true)
    try {
      await onPick(t)
    } finally {
      setBusy(false)
    }
  }
  const current = shown[active]

  return (
    <Modal wide title="Add processor" subtitle={types ? `${types.length} processor types installed` : 'Loading types…'} onClose={onClose}>
      {error && <div className="callout bad">{error}</div>}
      <div className="picker">
        <div className="picker-left">
          <input
            autoFocus
            placeholder="Search by name, tag or description… e.g. kafka, s3, json, http"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(shown.length - 1, a + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(0, a - 1))
              } else if (e.key === 'Enter') pick(current)
            }}
          />
          <div className="chips tag-chips">
            {topTags.map((g) => (
              <button key={g} className={`chip clickable ${tag === g ? 'chip-strong' : ''}`} onClick={() => setTag(tag === g ? null : g)}>
                {g}
              </button>
            ))}
          </div>
          <ul className="picker-list" ref={listRef}>
            {shown.map((t, i) => (
              <li key={t.type} className={i === active ? 'active' : ''} onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} onDoubleClick={() => pick(t)}>
                <strong>{shortType(t.type)}</strong>
                <span className="muted small">{t.bundle.artifact.replace(/^nifi-|-nar$/g, '')}</span>
                {t.restricted && <span className="tag">restricted</span>}
              </li>
            ))}
            {types && !shown.length && <li className="muted">No processor matches.</li>}
          </ul>
        </div>
        <div className="picker-right">
          {current ? (
            <>
              <h3>{shortType(current.type)}</h3>
              <div className="muted small mono">{current.type}</div>
              <div className="muted small">
                {current.bundle.group} · {current.bundle.artifact} · {current.bundle.version}
              </div>
              <p>{current.description || 'No description.'}</p>
              <div className="chips">
                {(current.tags ?? []).map((g) => (
                  <span key={g} className="chip">
                    {g}
                  </span>
                ))}
              </div>
              <button className="btn primary" disabled={busy} onClick={() => pick(current)}>
                {busy ? 'Adding…' : `Add ${shortType(current.type)}`}
              </button>
              <p className="muted small">Tip: ↑ ↓ to move, Enter to add. New processors start stopped.</p>
            </>
          ) : (
            <p className="muted">{types ? 'Pick a processor on the left.' : 'Loading…'}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}

export function NameDialog({ title, label, initial = '', confirm, onSubmit, onClose }: { title: string; label: string; initial?: string; confirm: string; onSubmit: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      await onSubmit(name.trim())
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!name.trim() || busy} onClick={submit}>
            {confirm}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{label}</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
    </Modal>
  )
}

export function ImportDialog({ onSubmit, onClose }: { onSubmit: (name: string, definition: string) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)
  const [file, setFile] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const read = async (f: File | undefined) => {
    if (!f) return
    setError(null)
    const t = await f.text()
    try {
      const doc = JSON.parse(t)
      if (!doc.flowContents) throw new Error('This file is not a NiFi flow definition (no "flowContents"). Export one from NiFi or Flowlens first.')
      setName((n) => n || doc.flowContents.name || f.name.replace(/\.json$/i, ''))
      setText(t)
      setFile(f.name)
    } catch (e) {
      setText(null)
      setError(e instanceof SyntaxError ? 'The file is not valid JSON.' : (e as Error).message)
    }
  }
  return (
    <Modal
      title="Import flow definition"
      subtitle="Creates a new process group from a NiFi flow definition JSON (exported from NiFi, Flowlens or the CLI)."
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn primary"
            disabled={!text || !name.trim() || busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onSubmit(name.trim(), text!)
              } finally {
                setBusy(false)
              }
            }}
          >
            {busy ? 'Importing…' : 'Import'}
          </button>
        </>
      }
    >
      <div className="form">
        <label className="field">
          <span>File</span>
          <input type="file" accept=".json,application/json" onChange={(e) => read(e.target.files?.[0])} />
          {file && <small className="muted">{file}</small>}
        </label>
        <label className="field">
          <span>Process group name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <div className="callout bad">{error}</div>}
        <p className="muted small">Imported components start stopped. Controller services referenced by the flow are created too; check them under Admin → Controller services before starting.</p>
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- connections

type End = { label: string; ref?: ConnectableRef; ports?: PortEntity[]; portGroupId?: string; error?: string; relationships?: string[] }

function describeEnd(flow: ProcessGroupFlowEntity, id: string, role: 'source' | 'destination'): End {
  const cur = flow.processGroupFlow.id
  const f = flow.processGroupFlow.flow
  const p = f.processors.find((x) => x.id === id)
  if (p) return { label: p.component.name, ref: { id, groupId: cur, type: 'PROCESSOR', name: p.component.name }, relationships: (p.component.relationships ?? []).map((r) => r.name) }
  const fun = f.funnels.find((x) => x.id === id)
  if (fun) return { label: 'Funnel', ref: { id, groupId: cur, type: 'FUNNEL' } }
  const ip = f.inputPorts.find((x) => x.id === id)
  if (ip) return role === 'source' ? { label: ip.component.name, ref: { id, groupId: cur, type: 'INPUT_PORT', name: ip.component.name } } : { label: ip.component.name, error: 'An input port can only send data into this group, not receive it here.' }
  const op = f.outputPorts.find((x) => x.id === id)
  if (op) return role === 'destination' ? { label: op.component.name, ref: { id, groupId: cur, type: 'OUTPUT_PORT', name: op.component.name } } : { label: op.component.name, error: 'An output port can only receive data here and send it to the parent group.' }
  const g = f.processGroups.find((x) => x.id === id)
  if (g) return { label: g.component.name, portGroupId: g.id }
  return { label: id, error: 'This component cannot be connected here.' }
}

export function ConnectDialog({ flow, fromId, toId, onClose, onCreated }: { flow: ProcessGroupFlowEntity; fromId: string; toId: string; onClose: () => void; onCreated: () => void }) {
  const client = useClient()
  const toast = useToast()
  const [from, setFrom] = useState<End>(() => describeEnd(flow, fromId, 'source'))
  const [to, setTo] = useState<End>(() => describeEnd(flow, toId, 'destination'))
  const [rels, setRels] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const existing = flow.processGroupFlow.flow.connections.filter((c) => c.sourceId === fromId).flatMap((c) => c.component?.selectedRelationships ?? [])

  // groups: list their ports so the user can pick which one to connect
  useEffect(() => {
    const load = async (end: End, set: (e: End) => void, kind: 'outputPorts' | 'inputPorts') => {
      if (!end.portGroupId || end.ports) return
      try {
        const child = await client.getFlow(end.portGroupId)
        const ports = child.processGroupFlow.flow[kind]
        set({ ...end, ports, error: ports.length ? undefined : `“${end.label}” has no ${kind === 'outputPorts' ? 'output' : 'input'} ports. Add one inside the group first.` })
      } catch (e) {
        set({ ...end, error: errorText(e) })
      }
    }
    load(from, setFrom, 'outputPorts')
    load(to, setTo, 'inputPorts')
  }, [client]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (from.relationships && !rels.length) setRels([from.relationships.find((r) => !existing.includes(r)) ?? from.relationships[0]].filter(Boolean))
  }, [from.relationships]) // eslint-disable-line react-hooks/exhaustive-deps

  const pickPort = (end: End, set: (e: End) => void, id: string, type: 'INPUT_PORT' | 'OUTPUT_PORT') => {
    const port = end.ports?.find((p) => p.id === id)
    set({ ...end, ref: port ? { id: port.id, groupId: end.portGroupId!, type, name: port.component.name } : undefined })
  }

  const ready = from.ref && to.ref && !from.error && !to.error && (!from.relationships || rels.length > 0)
  const create = async () => {
    if (!from.ref || !to.ref) return
    setBusy(true)
    try {
      await client.createConnection(flow.processGroupFlow.id, from.ref, to.ref, from.relationships ? rels : [])
      toast.push('ok', `Connected ${from.ref.name ?? from.label} → ${to.ref.name ?? to.label}`)
      onCreated()
      onClose()
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const portSelect = (end: End, set: (e: End) => void, type: 'INPUT_PORT' | 'OUTPUT_PORT') =>
    end.portGroupId &&
    end.ports?.length ? (
      <select value={end.ref?.id ?? ''} onChange={(e) => pickPort(end, set, e.target.value, type)}>
        <option value="">Choose {type === 'INPUT_PORT' ? 'input' : 'output'} port…</option>
        {end.ports.map((p) => (
          <option key={p.id} value={p.id}>
            {p.component.name}
          </option>
        ))}
      </select>
    ) : end.portGroupId && !end.ports && !end.error ? (
      <span className="muted small">Loading ports…</span>
    ) : null

  return (
    <Modal
      title="New connection"
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!ready || busy} onClick={create}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </>
      }
    >
      <div className="connect-ends">
        <div>
          <div className="eyebrow">From</div>
          <strong>{from.label}</strong>
          {portSelect(from, setFrom, 'OUTPUT_PORT')}
          {from.error && <div className="warn-text small">{from.error}</div>}
        </div>
        <Icon name="chevron" size={18} className="muted" />
        <div>
          <div className="eyebrow">To</div>
          <strong>{to.label}</strong>
          {portSelect(to, setTo, 'INPUT_PORT')}
          {to.error && <div className="warn-text small">{to.error}</div>}
        </div>
      </div>
      {from.relationships && (
        <div className="field">
          <span>Relationships to send</span>
          <div className="rel-picks">
            {from.relationships.map((r) => (
              <label key={r} className="check">
                <input type="checkbox" checked={rels.includes(r)} onChange={(e) => setRels((x) => (e.target.checked ? [...x, r] : x.filter((y) => y !== r)))} />
                {r}
                {existing.includes(r) && <span className="muted small"> (already connected)</span>}
              </label>
            ))}
          </div>
        </div>
      )}
    </Modal>
  )
}

/** Where to drop a new component: the centre of what's on screen, moved down until it overlaps nothing. */
export function freeSpot(center: Position, size: { w: number; h: number }, taken: { x: number; y: number; w: number; h: number }[]): Position {
  const gap = 24
  const p = { x: Math.round(center.x / 8) * 8, y: Math.round(center.y / 8) * 8 }
  const hits = () => taken.some((t) => p.x < t.x + t.w + gap && p.x + size.w + gap > t.x && p.y < t.y + t.h + gap && p.y + size.h + gap > t.y)
  for (let i = 0; i < 40 && hits(); i++) {
    // walk down a column, then start a new column to the right
    if (i % 8 === 7) {
      p.x += size.w + gap * 2
      p.y = Math.round(center.y / 8) * 8
    } else p.y += Math.max(size.h, 48) + gap
  }
  return p
}
