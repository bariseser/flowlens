import type { FlowDTO } from '../api/types'

export type ViewMode = 'cards' | 'canvas'

const KEY = 'flowlens.view.'

export function loadViewMode(groupId: string): ViewMode | null {
  try {
    const v = localStorage.getItem(KEY + groupId)
    return v === 'cards' || v === 'canvas' ? v : null
  } catch {
    return null
  }
}

export function saveViewMode(groupId: string, mode: ViewMode) {
  try {
    localStorage.setItem(KEY + groupId, mode)
  } catch {
    /* storage unavailable: choice lasts for this visit only */
  }
}

/**
 * A group that is mostly a container of sub-flows opens as cards; one with its own
 * processors opens as a canvas. An explicit choice for the group always wins.
 */
export function defaultViewMode(flow: FlowDTO, stored: ViewMode | null): ViewMode {
  if (stored) return stored
  const groups = flow.processGroups.length + (flow.remoteProcessGroups?.length ?? 0)
  if (groups === 0) return 'canvas'
  return flow.processors.length === 0 ? 'cards' : 'canvas'
}
