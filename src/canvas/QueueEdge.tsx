import { memo } from 'react'
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react'
import type { QueueEdge } from './mapFlow'
import { queueFill } from './mapFlow'
import { fillLevel, formatCount } from '../lib/format'

export const QueueEdgeView = memo(function QueueEdgeView(props: EdgeProps<QueueEdge>) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, selected, markerEnd } = props
  const c = data!.entity
  const s = c.status?.aggregateSnapshot
  const fill = queueFill(c)
  const level = fillLevel(fill)

  let path: string
  let lx: number
  let ly: number
  if (data!.selfLoop) {
    // a loop that leaves the right side and comes back on top, like NiFi's retry loops
    const r = 70
    path = `M ${sourceX} ${sourceY} C ${sourceX + r * 1.6} ${sourceY}, ${targetX + r * 1.2} ${targetY - r * 1.6}, ${targetX} ${targetY}`
    lx = sourceX + r * 0.9
    ly = targetY - r * 0.7
  } else {
    ;[path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: 0.3 })
  }

  const rels = c.component?.selectedRelationships ?? []
  const name = c.component?.name || rels.join(', ')
  const count = s?.flowFilesQueued ?? 0
  const dim = !!data!.dim && !selected && count === 0
  const pathClass = ['queue-path', `level-${level}`, selected && 'selected', count > 0 && 'busy', data!.error && 'error', dim && 'dim'].filter(Boolean).join(' ')
  const full = count > 0 || fill > 0

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className={pathClass} interactionWidth={18} />
      {data!.showLabel && (
        <EdgeLabelRenderer>
          {full ? (
            <div className={`queue-label level-${level} ${selected ? 'selected' : ''} ${data!.error ? 'error' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }} data-edge-id={id}>
              {name && <div className="queue-rel">{name}</div>}
              <div className="queue-row">
                <span className="queue-count">{formatCount(count)}</span>
                <span className="queue-size">{s?.queued?.replace(/^.*\((.*)\)$/, '$1')}</span>
              </div>
              <div className="queue-bar" title={`Back pressure: ${s?.percentUseCount ?? 0}% objects, ${s?.percentUseBytes ?? 0}% size`}>
                <span style={{ width: `${Math.min(100, fill)}%` }} />
              </div>
            </div>
          ) : (
            <div className={`queue-chip ${selected ? 'selected' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }} data-edge-id={id}>
              {name || 'queue'} · 0
            </div>
          )}
        </EdgeLabelRenderer>
      )}
    </>
  )
})

export const edgeTypes = { queue: QueueEdgeView }
