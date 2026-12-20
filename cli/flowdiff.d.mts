export interface FlowChange {
  kind: 'added' | 'removed' | 'changed'
  path: string
  detail: string
}
export function normalize<T>(value: T): T
export function diffFlows(a: unknown, b: unknown): FlowChange[]
export function formatDiff(changes: FlowChange[], color?: boolean): string
