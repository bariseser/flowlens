import type { ConnectionStatusSnapshot, ProcessGroupStatusSnapshot, ProcessorStatusSnapshot } from '../api/types'

export interface QueueRow extends ConnectionStatusSnapshot {
  groupId: string
  path: string[]
  fill: number
}

export interface ProcessorRow extends ProcessorStatusSnapshot {
  id: string
  groupId: string
  path: string[]
  backlog: number
}

/** Walks a recursive group status snapshot into flat queue / processor lists with group paths. */
export function flattenStatus(root: ProcessGroupStatusSnapshot): { queues: QueueRow[]; processors: ProcessorRow[] } {
  const queues: QueueRow[] = []
  const processors: ProcessorRow[] = []
  const walk = (g: ProcessGroupStatusSnapshot, path: string[]) => {
    for (const c of g.connectionStatusSnapshots ?? []) {
      const s = c.connectionStatusSnapshot
      queues.push({ ...s, groupId: s.groupId ?? g.id, path, fill: Math.max(s.percentUseCount ?? 0, s.percentUseBytes ?? 0) })
    }
    for (const p of g.processorStatusSnapshots ?? []) {
      const s = p.processorStatusSnapshot
      processors.push({ ...s, id: s.id ?? p.id, groupId: s.groupId ?? g.id, path, backlog: 0 })
    }
    for (const child of g.processGroupStatusSnapshots ?? []) walk(child.processGroupStatusSnapshot, [...path, child.processGroupStatusSnapshot.name])
  }
  walk(root, [])
  const backlog = new Map<string, number>()
  for (const q of queues) if (q.destinationId) backlog.set(q.destinationId, (backlog.get(q.destinationId) ?? 0) + q.flowFilesQueued)
  for (const p of processors) p.backlog = backlog.get(p.id) ?? 0
  return { queues, processors }
}

/** Processors an operator should look at: invalid ones, and stopped ones with work waiting. */
export function needsAttention(processors: ProcessorRow[]): (ProcessorRow & { reason: string })[] {
  const out: (ProcessorRow & { reason: string })[] = []
  for (const p of processors) {
    if (p.runStatus === 'Invalid') out.push({ ...p, reason: 'Invalid configuration' })
    else if (p.runStatus === 'Stopped' && p.backlog > 0) out.push({ ...p, reason: `Stopped with ${p.backlog.toLocaleString('en-US')} queued` })
  }
  return out.sort((a, b) => b.backlog - a.backlog)
}
