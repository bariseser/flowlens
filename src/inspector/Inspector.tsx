import { useState } from 'react'
import type { ConnectionEntity, ProcessGroupEntity, ProcessGroupFlowEntity, PortEntity } from '../api/types'
import { ProcessorInspector } from './ProcessorInspector'
import { errorText, useClient, useToast } from '../lib/hooks'
import { Icon } from '../ui/Icon'
import { fillLevel, formatBytes, formatCount, splitCountSize } from '../lib/format'
import { queueFill } from '../canvas/mapFlow'
import { portState, STATE_LABEL } from '../lib/status'
import type { ComponentKind, Revision } from '../api/types'
import { ConfirmDialog } from '../ui/Modal'
import { QueueModal } from '../ops/QueueModal'
import { AdviceBox } from '../ui/Advice'
import { adviseFor } from '../lib/runbook'
import { downloadText, safeFileName } from '../lib/download'

interface Props {
  flow: ProcessGroupFlowEntity
  selected: string
  onClose: () => void
  onSelect: (id: string) => void
  onOpenGroup: (id: string) => void
  onChanged: () => void
}

export function Inspector({ flow, selected, onClose, onSelect, onOpenGroup, onChanged }: Props) {
  const f = flow.processGroupFlow.flow
  const processor = f.processors.find((x) => x.id === selected)
  const connection = f.connections.find((x) => x.id === selected)
  const group = f.processGroups.find((x) => x.id === selected)
  const port = [...f.inputPorts, ...f.outputPorts].find((x) => x.id === selected)
  const funnel = f.funnels.find((x) => x.id === selected)
  const kind = processor ? 'Processor' : connection ? 'Connection' : group ? 'Process group' : port ? (port.portType === 'INPUT_PORT' ? 'Input port' : 'Output port') : funnel ? 'Funnel' : f.labels.some((x) => x.id === selected) ? 'Label' : null
  if (!kind) return null
  const del: { kind: ComponentKind; revision: Revision; name: string; blocked?: string } | null = processor
    ? { kind: 'processor', revision: processor.revision, name: processor.component.name, blocked: processor.component.state === 'RUNNING' ? 'Stop the processor before deleting it.' : f.connections.some((c) => c.sourceId === processor.id || c.destinationId === processor.id) ? 'Delete its connections first.' : undefined }
    : connection
      ? { kind: 'connection', revision: connection.revision, name: `${connection.component?.source.name} → ${connection.component?.destination.name}`, blocked: (connection.status?.aggregateSnapshot.flowFilesQueued ?? 0) > 0 ? 'Empty the queue before deleting the connection.' : undefined }
      : group
        ? { kind: 'group', revision: group.revision, name: group.component.name, blocked: group.runningCount > 0 ? 'Stop everything in the group first.' : undefined }
        : port
          ? { kind: port.portType === 'INPUT_PORT' ? 'inputPort' : 'outputPort', revision: port.revision, name: port.component.name }
          : funnel
            ? { kind: 'funnel', revision: funnel.revision, name: 'Funnel' }
            : null

  return (
    <aside className="inspector" aria-label={`${kind} details`}>
      <div className="inspector-top">
        <span className="eyebrow">{kind}</span>
        <span className="spacer" />
        <button className="icon-btn" title="Copy ID" onClick={() => navigator.clipboard?.writeText(selected).catch(() => {})}>
          <Icon name="copy" size={14} />
        </button>
        <button className="icon-btn" title="Close (Esc)" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>
      {processor && <ProcessorInspector key={processor.id} entity={processor} connections={f.connections} onChanged={onChanged} onSelect={onSelect} />}
      {connection && <ConnectionInspector c={connection} onSelect={onSelect} currentGroup={flow.processGroupFlow.id} onOpenGroup={onOpenGroup} onChanged={onChanged} />}
      {group && <GroupInspector g={group} onOpen={() => onOpenGroup(group.id)} onChanged={onChanged} />}
      {port && <PortInspector p={port} />}
      {funnel && (
        <div className="inspector-body">
          <p className="muted">Funnels merge several connections into one, so the next component has a single input.</p>
        </div>
      )}
      {del && <DeleteZone id={selected} {...del} onDeleted={() => { onClose(); onChanged() }} />}
      <div className="insp-id mono muted small">{selected}</div>
    </aside>
  )
}

function DeleteZone({ id, kind, revision, name, blocked, onDeleted }: { id: string; kind: ComponentKind; revision: Revision; name: string; blocked?: string; onDeleted: () => void }) {
  const client = useClient()
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const label = kind === 'group' ? 'process group' : kind === 'inputPort' ? 'input port' : kind === 'outputPort' ? 'output port' : kind
  const run = async () => {
    setBusy(true)
    try {
      await client.deleteComponent(kind, id, revision)
      toast.push('ok', `Deleted ${label} “${name}”`)
      setConfirm(false)
      onDeleted()
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="delete-zone">
      <button className="btn ghost small danger-text" disabled={!!blocked} title={blocked} onClick={() => setConfirm(true)}>
        <Icon name="x" size={12} /> Delete {label}
      </button>
      {blocked && <span className="muted small">{blocked}</span>}
      {confirm && (
        <ConfirmDialog
          title={`Delete ${label}?`}
          danger
          busy={busy}
          confirmLabel={`Delete ${label}`}
          onClose={() => setConfirm(false)}
          onConfirm={run}
          body={
            <p>
              “<strong>{name}</strong>” will be removed from NiFi{kind === 'group' ? ' together with everything inside it' : ''}. This cannot be undone; export the flow first if you might need it again.
            </p>
          }
        />
      )}
    </div>
  )
}

function Gauge({ label, pct, detail }: { label: string; pct: number; detail: string }) {
  return (
    <div className="gauge">
      <div className="gauge-top">
        <span>{label}</span>
        <span className="mono">{pct}%</span>
      </div>
      <div className={`bar level-${fillLevel(pct)}`}>
        <span style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <div className="muted small">{detail}</div>
    </div>
  )
}

function ConnectionInspector({ c, onSelect, currentGroup, onOpenGroup, onChanged }: { c: ConnectionEntity; onSelect: (id: string) => void; currentGroup: string; onOpenGroup: (id: string) => void; onChanged: () => void }) {
  const s = c.status?.aggregateSnapshot
  const comp = c.component
  const endpoint = (id: string, groupId: string, name?: string) =>
    groupId === currentGroup ? (
      <button className="link" onClick={() => onSelect(id)}>
        {name ?? id}
      </button>
    ) : (
      <button className="link" onClick={() => onOpenGroup(groupId)} title="Open the group containing this port">
        {name ?? id} ↗
      </button>
    )
  const fill = queueFill(c)
  const client = useClient()
  const toast = useToast()
  const [listing, setListing] = useState(false)
  const [confirmEmpty, setConfirmEmpty] = useState(false)
  const [emptying, setEmptying] = useState<number | null>(null)
  const count = s?.flowFilesQueued ?? 0
  const empty = async () => {
    setEmptying(0)
    try {
      const dropped = await client.emptyQueue(c.id, (p) => setEmptying(p))
      toast.push('ok', `Emptied the queue${dropped ? `: dropped ${dropped}` : ''}`)
      setConfirmEmpty(false)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setEmptying(null)
      onChanged()
    }
  }
  return (
    <div className="inspector-body">
      {listing && <QueueModal connection={c} onClose={() => setListing(false)} />}
      {confirmEmpty && (
        <ConfirmDialog
          title="Empty this queue?"
          danger
          busy={emptying != null}
          confirmLabel={emptying != null ? `Dropping… ${emptying}%` : `Drop ${formatCount(count)} flowfiles`}
          onClose={() => setConfirmEmpty(false)}
          onConfirm={empty}
          body={
            <>
              <p>
                All <strong>{formatCount(count)}</strong> flowfiles ({formatBytes(s?.bytesQueued ?? 0)}) waiting between <strong>{comp?.source.name}</strong> and <strong>{comp?.destination.name}</strong> will be permanently dropped.
              </p>
              <p className="muted small">Their content stays in the content repository archive only as long as archiving keeps it. Data that arrives while dropping is not affected.</p>
            </>
          }
        />
      )}
      <div className="route">
        {endpoint(c.sourceId, c.sourceGroupId, comp?.source.name)}
        <span className="muted">→</span>
        {endpoint(c.destinationId, c.destinationGroupId, comp?.destination.name)}
      </div>
      {comp?.selectedRelationships?.length ? (
        <div className="chips">
          {comp.selectedRelationships.map((r) => (
            <span key={r} className="chip">
              {r}
            </span>
          ))}
        </div>
      ) : null}
      <div className={`big-number level-${fillLevel(fill)}`}>
        <span>{formatCount(s?.flowFilesQueued ?? 0)}</span>
        <small>flowfiles queued · {formatBytes(s?.bytesQueued ?? 0)}</small>
      </div>
      <Gauge label="Object threshold" pct={s?.percentUseCount ?? 0} detail={`${formatCount(s?.flowFilesQueued ?? 0)} of ${formatCount(comp?.backPressureObjectThreshold ?? 0)}`} />
      <Gauge label="Size threshold" pct={s?.percentUseBytes ?? 0} detail={`${formatBytes(s?.bytesQueued ?? 0)} of ${comp?.backPressureDataSizeThreshold ?? '—'}`} />
      <div className="insp-actions">
        <button className="btn small" onClick={() => setListing(true)} disabled={count === 0} title={count === 0 ? 'The queue is empty' : 'See the flowfiles waiting in this queue'}>
          <Icon name="queue" size={13} /> List queue
        </button>
        <button className="btn ghost small danger-text" onClick={() => setConfirmEmpty(true)} disabled={count === 0}>
          Empty queue…
        </button>
      </div>
      {fill >= 100 && (
        <>
          <div className="callout bad">Back pressure is active: the upstream component is no longer scheduled until this queue drains.</div>
          <AdviceBox advice={[adviseFor('Back pressure is active')!]} compact />
        </>
      )}
      <dl className="kv">
        <dt>In (5 min)</dt>
        <dd className="mono">{s?.input ?? '—'}</dd>
        <dt>Out (5 min)</dt>
        <dd className="mono">{s?.output ?? '—'}</dd>
        <dt>FlowFile expiration</dt>
        <dd>{comp?.flowFileExpiration ?? '—'}</dd>
        <dt>Load balancing</dt>
        <dd>{(comp?.loadBalanceStrategy ?? '—').replace(/_/g, ' ').toLowerCase()}</dd>
      </dl>
    </div>
  )
}

function GroupInspector({ g, onOpen, onChanged }: { g: ProcessGroupEntity; onOpen: () => void; onChanged: () => void }) {
  const client = useClient()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const agg = g.status?.aggregateSnapshot
  const exportIt = async () => {
    try {
      downloadText(`${safeFileName(g.component.name)}.json`, await client.exportFlow(g.id))
      toast.push('ok', `Exported “${g.component.name}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    }
  }
  const act = async (state: 'RUNNING' | 'STOPPED') => {
    setBusy(true)
    try {
      await client.setGroupState(g.id, state)
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} all components in “${g.component.name}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
      onChanged()
    }
  }
  return (
    <div className="inspector-body">
      <h3 className="insp-h">{g.component.name}</h3>
      {g.component.comments && <p className="muted">{g.component.comments}</p>}
      <div className="insp-actions">
        <button className="btn primary" onClick={onOpen}>
          Open
        </button>
        <button className="btn" disabled={busy} onClick={() => act('RUNNING')}>
          <Icon name="play" size={13} /> Start all
        </button>
        <button className="btn" disabled={busy} onClick={() => act('STOPPED')}>
          <Icon name="stop" size={13} /> Stop all
        </button>
        <button className="btn ghost" disabled={busy} title="Download as a NiFi flow definition (JSON)" onClick={exportIt}>
          Export
        </button>
      </div>
      <div className="count-grid">
        <div className="running">
          <b>{g.runningCount}</b> running
        </div>
        <div className="stopped">
          <b>{g.stoppedCount}</b> stopped
        </div>
        <div className={`invalid ${g.invalidCount ? 'on' : ''}`}>
          <b>{g.invalidCount}</b> invalid
        </div>
        <div className="disabled">
          <b>{g.disabledCount}</b> disabled
        </div>
      </div>
      <dl className="kv">
        {(
          [
            ['Queued', agg?.queued],
            ['In (5 min)', agg?.input],
            ['Out (5 min)', agg?.output],
          ] as const
        ).map(([k, v]) => {
          const { count, size } = splitCountSize(v)
          return [
            <dt key={k + 't'}>{k}</dt>,
            <dd key={k + 'd'} className="mono">
              {count} <span className="muted">{size}</span>
            </dd>,
          ]
        })}
      </dl>
    </div>
  )
}

function PortInspector({ p }: { p: PortEntity }) {
  const st = portState(p)
  return (
    <div className="inspector-body">
      <h3 className="insp-h">{p.component.name}</h3>
      <span className={`pill ${st}`}>{STATE_LABEL[st]}</span>
      {p.component.comments && <p className="muted">{p.component.comments}</p>}
      <p className="muted small">Ports move data between a process group and its parent. Start or stop them together with their group.</p>
    </div>
  )
}
