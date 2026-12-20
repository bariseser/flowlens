import type { Edge, Node } from '@xyflow/react'
import type {
  ComponentKind,
  ConnectionEntity,
  FunnelEntity,
  LabelEntity,
  PortEntity,
  ProcessGroupEntity,
  ProcessGroupFlowEntity,
  ProcessorEntity,
  RemoteProcessGroupEntity,
} from '../api/types'

// Sizes roughly match NiFi's own so positions saved by the classic UI still lay out well.
export const NODE_SIZE: Record<Exclude<ComponentKind, 'connection'>, { w: number; h: number }> = {
  processor: { w: 352, h: 112 },
  group: { w: 384, h: 176 },
  remoteGroup: { w: 384, h: 140 },
  inputPort: { w: 240, h: 48 },
  outputPort: { w: 240, h: 48 },
  funnel: { w: 48, h: 48 },
  label: { w: 150, h: 150 },
}

export type ProcessorNode = Node<{ entity: ProcessorEntity }, 'processor'>
export type GroupNode = Node<{ entity: ProcessGroupEntity }, 'processGroup'>
export type RemoteGroupNode = Node<{ entity: RemoteProcessGroupEntity }, 'remoteGroup'>
export type PortNode = Node<{ entity: PortEntity }, 'inputPort' | 'outputPort'>
export type FunnelNode = Node<{ entity: FunnelEntity }, 'funnel'>
export type LabelNode = Node<{ entity: LabelEntity }, 'label'>
export type FlowNode = ProcessorNode | GroupNode | RemoteGroupNode | PortNode | FunnelNode | LabelNode

export type QueueEdge = Edge<
  {
    entity: ConnectionEntity
    selfLoop: boolean
    /** carries only failure-type relationships (failure, unmatched, retry…) */
    error: boolean
    /** set by the canvas: draw the label box (non-empty, hovered or selected) */
    showLabel?: boolean
    dim?: boolean
  },
  'queue'
>

const ERROR_REL = /fail|unmatch|retry|invalid|error|timeout|reject|not.?found|no.?route|unknown|denied/i

/** True when every relationship on a connection is an error/exception route. */
export function isErrorPath(relationships: string[] | undefined): boolean {
  return !!relationships?.length && relationships.every((r) => ERROR_REL.test(r))
}

export type Side = 'top' | 'right' | 'bottom' | 'left'

interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** Picks the facing sides for an edge between two boxes so connectors don't cross the nodes. */
export function pickSides(a: Box, b: Box): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2)
  const dy = b.y + b.h / 2 - (a.y + a.h / 2)
  if (Math.abs(dx) * 0.6 > Math.abs(dy)) return dx > 0 ? ['right', 'left'] : ['left', 'right']
  return dy > 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

/**
 * The canvas node an endpoint attaches to. Endpoints inside a child group (its ports) or a
 * remote group attach to that group's box, exactly like in NiFi.
 */
export function endpointNodeId(currentGroupId: string, endpointId: string, endpointGroupId: string): string {
  return endpointGroupId === currentGroupId ? endpointId : endpointGroupId
}

export function flowToGraph(flowEntity: ProcessGroupFlowEntity): { nodes: FlowNode[]; edges: QueueEdge[] } {
  const { id: groupId, flow } = flowEntity.processGroupFlow
  const nodes: FlowNode[] = []

  for (const e of flow.labels ?? []) {
    const w = e.dimensions?.width ?? e.component.width ?? NODE_SIZE.label.w
    const h = e.dimensions?.height ?? e.component.height ?? NODE_SIZE.label.h
    nodes.push({ id: e.id, type: 'label', position: e.position, data: { entity: e }, width: w, height: h, zIndex: -1, selectable: true })
  }
  for (const e of flow.processGroups ?? []) nodes.push({ id: e.id, type: 'processGroup', position: e.position, data: { entity: e } })
  for (const e of flow.remoteProcessGroups ?? []) nodes.push({ id: e.id, type: 'remoteGroup', position: e.position, data: { entity: e } })
  for (const e of flow.processors ?? []) nodes.push({ id: e.id, type: 'processor', position: e.position, data: { entity: e } })
  for (const e of flow.inputPorts ?? []) nodes.push({ id: e.id, type: 'inputPort', position: e.position, data: { entity: e } })
  for (const e of flow.outputPorts ?? []) nodes.push({ id: e.id, type: 'outputPort', position: e.position, data: { entity: e } })
  for (const e of flow.funnels ?? []) nodes.push({ id: e.id, type: 'funnel', position: e.position, data: { entity: e } })

  const boxes = new Map<string, Box>()
  for (const n of nodes) {
    const size = NODE_SIZE[kindOfNode(n.type) as Exclude<ComponentKind, 'connection'>]
    boxes.set(n.id, { x: n.position.x, y: n.position.y, w: n.width ?? size.w, h: n.height ?? size.h })
  }

  const edges: QueueEdge[] = []
  for (const c of flow.connections ?? []) {
    const source = endpointNodeId(groupId, c.sourceId, c.sourceGroupId)
    const target = endpointNodeId(groupId, c.destinationId, c.destinationGroupId)
    const a = boxes.get(source)
    const b = boxes.get(target)
    if (!a || !b) continue
    const selfLoop = source === target
    const [s, t] = selfLoop ? (['right', 'top'] as [Side, Side]) : pickSides(a, b)
    edges.push({
      id: c.id,
      type: 'queue',
      source,
      target,
      sourceHandle: `${s}-s`,
      targetHandle: `${t}-t`,
      data: { entity: c, selfLoop, error: isErrorPath(c.component?.selectedRelationships) },
    })
  }
  return { nodes, edges }
}

export function kindOfNode(type: string | undefined): ComponentKind {
  if (type === 'processGroup') return 'group'
  return (type as ComponentKind) ?? 'processor'
}

/** Highest of count / size fill for a connection, as NiFi's back-pressure indicator shows. */
export function queueFill(c: ConnectionEntity): number {
  const s = c.status?.aggregateSnapshot
  return Math.max(s?.percentUseCount ?? 0, s?.percentUseBytes ?? 0)
}
