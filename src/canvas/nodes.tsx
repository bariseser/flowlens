import { memo } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import type { FunnelNode, GroupNode, LabelNode, PortNode, ProcessorNode, RemoteGroupNode } from './mapFlow'
import { NODE_SIZE } from './mapFlow'
import { Icon } from '../ui/Icon'
import { portState, processorState, STATE_ICON, STATE_LABEL } from '../lib/status'
import { shortType, splitCountSize } from '../lib/format'

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const

function Handles() {
  return (
    <>
      {SIDES.map(([s, p]) => (
        <Handle key={s + 's'} id={`${s}-s`} type="source" position={p} isConnectable className="handle src" title="Drag to connect" />
      ))}
      {SIDES.map(([s, p]) => (
        <Handle key={s + 't'} id={`${s}-t`} type="target" position={p} isConnectable={false} className="handle" />
      ))}
    </>
  )
}

function Stat({ label, value, countOnly }: { label: string; value: string | undefined; countOnly?: boolean }) {
  const split = splitCountSize(value)
  const count = split.count
  const size = countOnly ? '' : split.size
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">
        {count}
        {size && <span className="stat-size"> {size}</span>}
      </span>
    </div>
  )
}

function BulletinDot({ count, error }: { count: number; error: boolean }) {
  if (!count) return null
  return (
    <span className={`bulletin-dot ${error ? 'error' : 'warn'}`} title={`${count} recent bulletin${count > 1 ? 's' : ''}`}>
      <Icon name="bell" size={12} />
    </span>
  )
}

export const ProcessorNodeView = memo(function ProcessorNodeView({ data, selected }: NodeProps<ProcessorNode>) {
  const p = data.entity
  const st = processorState(p)
  const s = p.status?.aggregateSnapshot
  const bulletins = p.bulletins ?? []
  const threads = s?.activeThreadCount ?? 0
  return (
    <div className={`node processor state-${st} ${selected ? 'selected' : ''}`} style={{ width: NODE_SIZE.processor.w, height: NODE_SIZE.processor.h }}>
      <Handles />
      <div className="node-head">
        <span className={`state-chip ${st}`} title={STATE_LABEL[st]}>
          <Icon name={STATE_ICON[st]} size={12} />
        </span>
        <div className="node-title">
          <div className="node-name" title={p.component.name}>
            {p.component.name}
          </div>
          <div className="node-sub">
            {shortType(p.component.type)}
            {p.component.bundle && <span className="muted"> · {p.component.bundle.artifact.replace(/^nifi-|-nar$/g, '')}</span>}
          </div>
        </div>
        {threads > 0 && <span className="threads" title="Active threads">{threads}</span>}
        <BulletinDot count={bulletins.length} error={bulletins.some((b) => b.bulletin?.level === 'ERROR')} />
      </div>
      <div className="node-stats three" title={s ? `Last 5 min · In ${s.input} · Out ${s.output} · Read ${s.read} · Written ${s.written} · Tasks ${s.tasks}` : ''}>
        <Stat label="In · 5m" value={s?.input} countOnly />
        <Stat label="Out · 5m" value={s?.output} countOnly />
        <Stat label="Tasks" value={s?.tasks} />
      </div>
    </div>
  )
})

export const GroupNodeView = memo(function GroupNodeView({ data, selected }: NodeProps<GroupNode>) {
  const g = data.entity
  const agg = g.status?.aggregateSnapshot
  const bulletins = g.bulletins ?? []
  return (
    <div className={`node group ${selected ? 'selected' : ''}`} style={{ width: NODE_SIZE.group.w }} title="Double-click to open">
      <Handles />
      <div className="node-head">
        <span className="group-icon">
          <Icon name="folder" size={16} />
        </span>
        <div className="node-title">
          <div className="node-name">{g.component.name}</div>
          {g.component.comments && <div className="node-sub muted">{g.component.comments}</div>}
        </div>
        <BulletinDot count={bulletins.length} error={bulletins.some((b) => b.bulletin?.level === 'ERROR')} />
      </div>
      <div className="counts">
        <span className="count running" title="Running">
          <Icon name="play" size={11} /> {g.runningCount}
        </span>
        <span className="count stopped" title="Stopped">
          <Icon name="stop" size={11} /> {g.stoppedCount}
        </span>
        <span className={`count invalid ${g.invalidCount ? 'on' : ''}`} title="Invalid">
          <Icon name="warn" size={11} /> {g.invalidCount}
        </span>
        <span className="count disabled" title="Disabled">
          <Icon name="ban" size={11} /> {g.disabledCount}
        </span>
      </div>
      <div className="node-stats three">
        <Stat label="Queued" value={agg?.queued} />
        <Stat label="In" value={agg?.input} />
        <Stat label="Out" value={agg?.output} />
      </div>
    </div>
  )
})

export const RemoteGroupNodeView = memo(function RemoteGroupNodeView({ data, selected }: NodeProps<RemoteGroupNode>) {
  const g = data.entity
  return (
    <div className={`node group remote ${selected ? 'selected' : ''}`} style={{ width: NODE_SIZE.remoteGroup.w }}>
      <Handles />
      <div className="node-head">
        <span className="group-icon">
          <Icon name="external" size={16} />
        </span>
        <div className="node-title">
          <div className="node-name">{g.component.name}</div>
          <div className="node-sub muted">{g.component.targetUri}</div>
        </div>
      </div>
      <div className="node-sub pad muted">{g.component.transmitting ? 'Transmitting' : 'Not transmitting'}</div>
    </div>
  )
})

export const PortNodeView = memo(function PortNodeView({ data, selected, type }: NodeProps<PortNode>) {
  const p = data.entity
  const st = portState(p)
  return (
    <div className={`node port state-${st} ${selected ? 'selected' : ''}`} style={{ width: NODE_SIZE.inputPort.w }}>
      <Handles />
      <span className={`state-chip ${st}`} title={STATE_LABEL[st]}>
        <Icon name={STATE_ICON[st]} size={11} />
      </span>
      <Icon name={type === 'inputPort' ? 'in' : 'out'} size={15} className="muted" />
      <span className="node-name">{p.component.name}</span>
    </div>
  )
})

export const FunnelNodeView = memo(function FunnelNodeView({ selected }: NodeProps<FunnelNode>) {
  return (
    <div className={`node funnel ${selected ? 'selected' : ''}`} title="Funnel">
      <Handles />
      <Icon name="funnel" size={20} />
    </div>
  )
})

export const LabelNodeView = memo(function LabelNodeView({ data, selected, width, height }: NodeProps<LabelNode>) {
  const l = data.entity.component
  const bg = l.style?.['background-color'] ?? '#fff7d6'
  return (
    <div className={`node label ${selected ? 'selected' : ''}`} style={{ width, height, background: bg, fontSize: l.style?.['font-size'] }}>
      {l.label}
    </div>
  )
})

export const nodeTypes = {
  processor: ProcessorNodeView,
  processGroup: GroupNodeView,
  remoteGroup: RemoteGroupNodeView,
  inputPort: PortNodeView,
  outputPort: PortNodeView,
  funnel: FunnelNodeView,
  label: LabelNodeView,
}
