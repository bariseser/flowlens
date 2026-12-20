import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesInitialized,
  useNodesState,
  useReactFlow,
  type Node,
  type NodeMouseHandler,
  type OnNodeDrag,
} from '@xyflow/react'
import type { ComponentKind, ProcessGroupFlowEntity, Revision } from '../api/types'
import { flowToGraph, kindOfNode, NODE_SIZE, type FlowNode } from './mapFlow'
import { nodeTypes } from './nodes'
import { edgeTypes } from './QueueEdge'
import { processorState } from '../lib/status'
import { errorText, useClient, useToast } from '../lib/hooks'
import { Icon } from '../ui/Icon'
import { ConnectDialog, ImportDialog, NameDialog, ProcessorPicker, freeSpot } from './design'

type ErrorPaths = 'show' | 'dim' | 'hide'
type Labels = 'busy' | 'all'
const PREFS_KEY = 'flowlens.canvas'
function loadPrefs(): { errors: ErrorPaths; labels: Labels } {
  try {
    const v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')
    return { errors: ['show', 'dim', 'hide'].includes(v.errors) ? v.errors : 'dim', labels: v.labels === 'all' ? 'all' : 'busy' }
  } catch {
    return { errors: 'dim', labels: 'busy' }
  }
}

interface Props {
  flow: ProcessGroupFlowEntity
  selected?: string
  onSelect: (id: string | undefined) => void
  onOpenGroup: (id: string) => void
  onChanged: () => void
  /** shift-click multi-selection for bulk actions */
  multi: Set<string>
  onMultiChange: (s: Set<string>) => void
}

type Dialog = { kind: 'processor' } | { kind: 'group' } | { kind: 'port'; port: 'INPUT_PORT' | 'OUTPUT_PORT' } | { kind: 'import' } | { kind: 'connect'; from: string; to: string } | null

// leave room for the inspector overlay on the right
const SIDE_PAD = { top: '18%', bottom: '18%', left: '12%', right: '460px' } as const

const MINIMAP_COLORS: Record<string, string> = {
  running: 'var(--ok)',
  stopped: 'var(--bad)',
  invalid: 'var(--warn)',
  disabled: 'var(--muted)',
  validating: 'var(--muted)',
}

export function FlowCanvas({ flow, selected, onSelect, onOpenGroup, onChanged, multi, onMultiChange }: Props) {
  const client = useClient()
  const toast = useToast()
  const rf = useReactFlow()
  const graph = useMemo(() => flowToGraph(flow), [flow])
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([])
  const dragging = useRef<string | null>(null)
  const clicked = useRef<string | undefined>(undefined)
  const fittedFor = useRef<string | null>(null)
  const groupId = flow.processGroupFlow.id
  const initialized = useNodesInitialized()

  // Merge fresh server data into local node state without fighting an in-progress drag.
  useEffect(() => {
    setNodes((prev) => {
      const prevById = new Map(prev.map((n) => [n.id, n]))
      return graph.nodes.map((n) => {
        const old = prevById.get(n.id)
        const pos = old && dragging.current === n.id ? old.position : n.position
        return { ...n, position: pos, selected: n.id === selected || multi.has(n.id) } as FlowNode
      })
    })
  }, [graph, selected, multi, setNodes])

  // Readability: hide empty queue labels until hovered, dim or hide failure routes.
  const [prefs, setPrefs] = useState(loadPrefs)
  const [hovered, setHovered] = useState<string | null>(null)
  const updatePrefs = (p: Partial<typeof prefs>) =>
    setPrefs((old) => {
      const next = { ...old, ...p }
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next))
      } catch {
        /* ignore */
      }
      return next
    })
  const errorCount = graph.edges.filter((e) => e.data!.error).length
  const edges = useMemo(
    () =>
      graph.edges
        .filter((e) => !(prefs.errors === 'hide' && e.data!.error && e.id !== selected && (e.data!.entity.status?.aggregateSnapshot.flowFilesQueued ?? 0) === 0))
        .map((e) => {
          const count = e.data!.entity.status?.aggregateSnapshot.flowFilesQueued ?? 0
          const sel = e.id === selected
          return {
            ...e,
            selected: sel,
            data: { ...e.data!, dim: prefs.errors === 'dim' && e.data!.error, showLabel: prefs.labels === 'all' || count > 0 || sel || e.id === hovered },
            markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
            zIndex: e.data!.error ? 0 : 1,
          }
        }),
    [graph, selected, prefs, hovered],
  )
  const hiddenErrors = prefs.errors === 'hide' ? graph.edges.length - edges.length : 0

  // ---- building: add components where the user is looking
  const [dialog, setDialog] = useState<Dialog>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dropPoint = (w = 352, h = 112) => {
    const r = wrapRef.current?.getBoundingClientRect()
    const c = r ? rf.screenToFlowPosition({ x: r.left + (r.width - (selected ? 420 : 0)) / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 }
    const boxes = nodes.map((n) => {
      const sz = NODE_SIZE[kindOfNode(n.type) as Exclude<ComponentKind, 'connection'>] ?? { w: 100, h: 100 }
      return { x: n.position.x, y: n.position.y, w: n.width ?? sz.w, h: n.height ?? sz.h }
    })
    return freeSpot({ x: c.x - w / 2, y: c.y - h / 2 }, { w, h }, boxes)
  }
  const afterCreate = (id: string, what: string) => {
    toast.push('ok', `Added ${what}`)
    setDialog(null)
    onChanged()
    clicked.current = id
    onSelect(id)
  }
  const guard = async (fn: () => Promise<void>) => {
    try {
      await fn()
    } catch (e) {
      toast.push('error', errorText(e))
    }
  }

  // Fit once per group (the canvas remounts per group), then center on anything selected
  // from outside the canvas (search, overview links).
  const initialSelect = useRef(selected)
  useEffect(() => {
    if (!nodes.length || !initialized) return
    if (fittedFor.current !== groupId) {
      fittedFor.current = groupId
      clicked.current = selected
      const t = initialSelect.current
      setTimeout(() => {
        if (t && nodes.some((n) => n.id === t)) rf.fitView({ nodes: [{ id: t }], padding: SIDE_PAD, maxZoom: 1 })
        else if (t && graph.edges.some((e) => e.id === t)) {
          const e = graph.edges.find((x) => x.id === t)!
          rf.fitView({ nodes: [{ id: e.source }, { id: e.target }], padding: SIDE_PAD, maxZoom: 1 })
        } else rf.fitView({ padding: '6%', maxZoom: 1 })
      }, 30)
      return
    }
    if (selected && selected !== clicked.current) {
      clicked.current = selected
      const node = nodes.find((n) => n.id === selected)
      const edge = graph.edges.find((e) => e.id === selected)
      const ids = node ? [node.id] : edge ? [edge.source, edge.target] : []
      if (ids.length) rf.fitView({ nodes: ids.map((id) => ({ id })), padding: SIDE_PAD, maxZoom: 1, duration: 400 })
    }
  }, [groupId, nodes, selected, graph.edges, rf, initialized])

  const select = useCallback(
    (id: string | undefined) => {
      clicked.current = id
      onSelect(id)
      if (!id) return
      // keep the clicked component visible next to the inspector overlay
      requestAnimationFrame(() => {
        const el = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
        const pane = document.querySelector('.canvas')
        if (!el || !pane) return
        const r = el.getBoundingClientRect()
        const p = pane.getBoundingClientRect()
        const overlap = r.right - (p.right - 440)
        if (overlap > 0) {
          const vp = rf.getViewport()
          rf.setViewport({ ...vp, x: vp.x - overlap - 24 }, { duration: 250 })
        }
      })
    },
    [onSelect, rf],
  )

  const pendingClick = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onNodeClick: NodeMouseHandler<FlowNode> = (ev, n) => {
    if (pendingClick.current) clearTimeout(pendingClick.current)
    if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
      // build a multi-selection for bulk start/stop; the current single selection joins it
      const next = new Set(multi)
      if (selected && !next.size && selected !== n.id && nodes.some((x) => x.id === selected)) next.add(selected)
      if (next.has(n.id)) next.delete(n.id)
      else next.add(n.id)
      onMultiChange(next)
      return
    }
    if (multi.size) onMultiChange(new Set())
    // Groups open on double-click, so wait a moment before showing their details.
    if (n.type === 'processGroup') pendingClick.current = setTimeout(() => select(n.id), 220)
    else select(n.id)
  }
  const onNodeDoubleClick: NodeMouseHandler<FlowNode> = (_, n) => {
    if (pendingClick.current) clearTimeout(pendingClick.current)
    if (n.type === 'processGroup') onOpenGroup(n.id)
  }
  const onNodeDragStart: OnNodeDrag<FlowNode> = (_, n) => {
    dragging.current = n.id
  }
  const onNodeDragStop: OnNodeDrag<FlowNode> = async (_, n) => {
    dragging.current = null
    const entity = (n.data as { entity: { revision: Revision; position: { x: number; y: number } } }).entity
    const pos = { x: Math.round(n.position.x), y: Math.round(n.position.y) }
    if (pos.x === Math.round(entity.position.x) && pos.y === Math.round(entity.position.y)) return
    try {
      await client.moveComponent(kindOfNode(n.type), n.id, entity.revision, pos)
    } catch (e) {
      toast.push('error', `Could not move component: ${errorText(e)}`)
    }
    onChanged()
  }

  // Queue labels live outside the SVG; route clicks on them to edge selection.
  const onWrapperClick = (ev: React.MouseEvent) => {
    const el = (ev.target as HTMLElement).closest('[data-edge-id]') as HTMLElement | null
    if (el?.dataset.edgeId) select(el.dataset.edgeId)
  }

  const miniColor = (n: Node) => {
    const fn = n as FlowNode
    if (fn.type === 'processor') return MINIMAP_COLORS[processorState(fn.data.entity)]
    if (fn.type === 'processGroup') return 'var(--accent)'
    if (fn.type === 'label') return 'transparent'
    return 'var(--muted)'
  }

  return (
    <div className="canvas" onClick={onWrapperClick} ref={wrapRef}>
      {dialog?.kind === 'processor' && (
        <ProcessorPicker
          onClose={() => setDialog(null)}
          onPick={(t) =>
            guard(async () => {
              const p = await client.createProcessor(groupId, t, dropPoint())
              afterCreate(p.id, `${p.component.name}`)
            })
          }
        />
      )}
      {dialog?.kind === 'group' && (
        <NameDialog
          title="Add process group"
          label="Name"
          confirm="Add group"
          onClose={() => setDialog(null)}
          onSubmit={(name) =>
            guard(async () => {
              const g = await client.createProcessGroup(groupId, name, dropPoint(384, 176))
              afterCreate(g.id, `group “${name}”`)
            })
          }
        />
      )}
      {dialog?.kind === 'port' && (
        <NameDialog
          title={dialog.port === 'INPUT_PORT' ? 'Add input port' : 'Add output port'}
          label="Port name"
          confirm="Add port"
          onClose={() => setDialog(null)}
          onSubmit={(name) =>
            guard(async () => {
              const p = await client.createPort(groupId, dialog.port, name, dropPoint(240, 48))
              afterCreate(p.id, `port “${name}”`)
            })
          }
        />
      )}
      {dialog?.kind === 'import' && (
        <ImportDialog
          onClose={() => setDialog(null)}
          onSubmit={(name, def) =>
            guard(async () => {
              const g = await client.importFlow(groupId, name, def, dropPoint(384, 176))
              afterCreate(g.id, `“${name}” from the flow definition`)
            })
          }
        />
      )}
      {dialog?.kind === 'connect' && <ConnectDialog flow={flow} fromId={dialog.from} toId={dialog.to} onClose={() => setDialog(null)} onCreated={onChanged} />}
      <ReactFlow<FlowNode>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={onNodeClick}
        onNodeDoubleClick={onNodeDoubleClick}
        onEdgeClick={(_, e) => select(e.id)}
        onEdgeMouseEnter={(_, e) => setHovered(e.id)}
        onEdgeMouseLeave={() => setHovered(null)}
        onPaneClick={() => {
          select(undefined)
          if (multi.size) onMultiChange(new Set())
        }}
        onConnectEnd={(event, state) => {
          const from = state.fromNode?.id
          const pt = 'changedTouches' in event ? event.changedTouches[0] : event
          const el = document.elementFromPoint(pt.clientX, pt.clientY)?.closest('.react-flow__node') as HTMLElement | null
          const to = el?.dataset.id ?? state.toNode?.id
          if (from && to) setDialog({ kind: 'connect', from, to })
        }}
        connectionRadius={30}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        nodesConnectable
        deleteKeyCode={null}
        selectionKeyCode={null}
        multiSelectionKeyCode={null}
        snapToGrid
        snapGrid={[8, 8]}
        minZoom={0.1}
        maxZoom={2}
        zoomOnDoubleClick={false}
        defaultEdgeOptions={{ type: 'queue' }}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
        <Panel position="top-right" className="add-bar">
          <span className="seg-label">Add</span>
          <button onClick={() => setDialog({ kind: 'processor' })} title="Add a processor">
            <Icon name="play" size={11} /> Processor
          </button>
          <button onClick={() => setDialog({ kind: 'group' })} title="Add a process group">
            <Icon name="folder" size={12} /> Group
          </button>
          <button onClick={() => setDialog({ kind: 'port', port: 'INPUT_PORT' })} title="Add an input port">
            <Icon name="in" size={12} /> In
          </button>
          <button onClick={() => setDialog({ kind: 'port', port: 'OUTPUT_PORT' })} title="Add an output port">
            <Icon name="out" size={12} /> Out
          </button>
          <button
            onClick={() =>
              guard(async () => {
                const f = await client.createFunnel(groupId, dropPoint(48, 48))
                afterCreate(f.id, 'a funnel')
              })
            }
            title="Add a funnel"
          >
            <Icon name="funnel" size={12} /> Funnel
          </button>
          <button onClick={() => setDialog({ kind: 'import' })} title="Import a flow definition (JSON) as a new group">
            <Icon name="up" size={12} /> Import
          </button>
        </Panel>
        <Panel position="top-left" className="canvas-prefs">
          {errorCount > 0 && (
            <div className="seg" role="group" aria-label="Failure routes">
              <span className="seg-label">Failure routes</span>
              {(['show', 'dim', 'hide'] as ErrorPaths[]).map((v) => (
                <button key={v} className={prefs.errors === v ? 'on' : ''} aria-pressed={prefs.errors === v} onClick={() => updatePrefs({ errors: v })}>
                  {v === 'show' ? 'Show' : v === 'dim' ? 'Dim' : 'Hide'}
                </button>
              ))}
            </div>
          )}
          <div className="seg" role="group" aria-label="Queue labels">
            <span className="seg-label">Queue labels</span>
            <button className={prefs.labels === 'busy' ? 'on' : ''} aria-pressed={prefs.labels === 'busy'} onClick={() => updatePrefs({ labels: 'busy' })} title="Only queues with flowfiles; hover a connection to see the rest">
              Non-empty
            </button>
            <button className={prefs.labels === 'all' ? 'on' : ''} aria-pressed={prefs.labels === 'all'} onClick={() => updatePrefs({ labels: 'all' })}>
              All
            </button>
          </div>
          {hiddenErrors > 0 && (
            <span className="muted small hidden-note">
              <Icon name="ban" size={11} /> {hiddenErrors} empty failure route{hiddenErrors > 1 ? 's' : ''} hidden
            </span>
          )}
        </Panel>
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          nodeColor={miniColor}
          nodeStrokeWidth={0}
          nodeBorderRadius={4}
          maskColor="var(--minimap-mask)"
          style={{ width: 180, height: 120 }}
        />
      </ReactFlow>
    </div>
  )
}

export { NODE_SIZE }
