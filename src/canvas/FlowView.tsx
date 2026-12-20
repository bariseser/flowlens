import { useEffect, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { FlowCanvas } from './FlowCanvas'
import { GroupCards } from './GroupCards'
import { defaultViewMode, loadViewMode, saveViewMode, type ViewMode } from '../lib/viewMode'
import { Inspector } from '../inspector/Inspector'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { navigate } from '../lib/route'
import type { BreadcrumbEntity } from '../api/types'
import { Icon } from '../ui/Icon'
import type { Revision } from '../api/types'
import { downloadText, safeFileName } from '../lib/download'

function crumbs(b: BreadcrumbEntity | undefined): { id: string; name: string }[] {
  const out: { id: string; name: string }[] = []
  while (b) {
    out.unshift({ id: b.id, name: b.breadcrumb?.name ?? b.id })
    b = b.parentBreadcrumb
  }
  return out
}

function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
}

export function FlowView({ groupId, select }: { groupId: string; select?: string }) {
  const client = useClient()
  const toast = useToast()
  const { data: flow, error, refresh } = usePolling(() => client.getFlow(groupId), [client, groupId])
  const [busy, setBusy] = useState(false)
  const [multi, setMulti] = useState<Set<string>>(new Set())
  useEffect(() => setMulti(new Set()), [groupId])

  const pg = flow?.processGroupFlow
  const realId = pg?.id ?? groupId
  const path = crumbs(pg?.breadcrumb)

  // Cards or canvas: remembered per group, otherwise chosen from what the group contains.
  const [modeByGroup, setModeByGroup] = useState<Record<string, ViewMode>>({})
  const hasGroups = !!pg && pg.flow.processGroups.length > 0
  const chosen = pg ? (modeByGroup[pg.id] ?? defaultViewMode(pg.flow, loadViewMode(pg.id))) : 'canvas'
  // anything other than a sub-flow (a processor from search, a queue from the overview) lives on the canvas
  const selectedIsGroup = !select || !!pg?.flow.processGroups.some((g) => g.id === select)
  const mode: ViewMode = hasGroups && chosen === 'cards' && selectedIsGroup ? 'cards' : 'canvas'
  const setMode = (m: ViewMode) => {
    if (!pg) return
    saveViewMode(pg.id, m)
    setModeByGroup((x) => ({ ...x, [pg.id]: m }))
  }

  const setSelect = (id: string | undefined) => navigate({ view: 'flow', groupId, select: id }, true)
  const openGroup = (id: string) => navigate({ view: 'flow', groupId: id })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey) return
      if (e.key === 'Escape' && select) setSelect(undefined)
      else if ((e.key === 'Backspace' || (e.altKey && e.key === 'ArrowUp')) && pg?.parentGroupId) {
        e.preventDefault()
        navigate({ view: 'flow', groupId: pg.parentGroupId, select: pg.id })
      } else if (e.key === 'Enter' && select && pg?.flow.processGroups.some((g) => g.id === select)) openGroup(select)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const groupAction = async (state: 'RUNNING' | 'STOPPED') => {
    setBusy(true)
    try {
      await client.setGroupState(realId, state)
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} everything in “${path.at(-1)?.name ?? 'this group'}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }

  // bulk start/stop for shift-selected processors and ports (one NiFi call)
  const bulk = async (state: 'RUNNING' | 'STOPPED') => {
    if (!pg) return
    const revs: Record<string, Revision> = {}
    const groups: string[] = []
    for (const id of multi) {
      const e = pg.flow.processors.find((x) => x.id === id) ?? [...pg.flow.inputPorts, ...pg.flow.outputPorts].find((x) => x.id === id)
      if (e) revs[id] = e.revision
      else if (pg.flow.processGroups.some((g) => g.id === id)) groups.push(id)
    }
    setBusy(true)
    try {
      if (Object.keys(revs).length) await client.setComponentsState(realId, revs, state)
      for (const g of groups) await client.setGroupState(g, state)
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} ${multi.size} selected component${multi.size > 1 ? 's' : ''}`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const exportGroup = async () => {
    try {
      downloadText(`${safeFileName(path.at(-1)?.name ?? 'flow')}.json`, await client.exportFlow(realId))
      toast.push('ok', `Exported “${path.at(-1)?.name}” as a flow definition`)
    } catch (e) {
      toast.push('error', errorText(e))
    }
  }

  return (
    <div className="flow-view">
      <div className="subbar">
        <nav className="breadcrumb" aria-label="Process group path">
          {path.length === 0 && <span className="muted">Loading…</span>}
          {path.map((c, i) => (
            <span key={c.id} className="crumb">
              {i > 0 && <Icon name="chevron" size={12} className="muted" />}
              {i === path.length - 1 ? <strong>{c.name}</strong> : <button onClick={() => navigate({ view: 'flow', groupId: c.id })}>{c.name}</button>}
            </span>
          ))}
        </nav>
        <span className="spacer" />
        {hasGroups && (
          <div className="seg view-toggle" role="group" aria-label="Layout">
            <button className={mode === 'cards' ? 'on' : ''} aria-pressed={mode === 'cards'} onClick={() => setMode('cards')} title="Sub-flows as cards">
              <Icon name="grid" size={13} /> Cards
            </button>
            <button className={mode === 'canvas' ? 'on' : ''} aria-pressed={mode === 'canvas'} onClick={() => setMode('canvas')} title="Full canvas">
              <Icon name="canvas" size={13} /> Canvas
            </button>
          </div>
        )}
        {pg?.parentGroupId && (
          <button className="btn ghost small" onClick={() => navigate({ view: 'flow', groupId: pg.parentGroupId!, select: pg.id })} title="Up one level (Backspace)">
            <Icon name="up" size={13} /> Up
          </button>
        )}
        <button className="btn ghost small" disabled={busy || !pg} onClick={() => groupAction('RUNNING')} title="Start all components in this group">
          <Icon name="play" size={12} /> Start group
        </button>
        <button className="btn ghost small" disabled={busy || !pg} onClick={() => groupAction('STOPPED')} title="Stop all components in this group">
          <Icon name="stop" size={12} /> Stop group
        </button>
        <button className="btn ghost small" disabled={!pg} onClick={exportGroup} title="Download this group as a NiFi flow definition (JSON), e.g. to keep in Git">
          Export
        </button>
        {pg?.lastRefreshed && <span className="muted small refreshed">Updated {pg.lastRefreshed}</span>}
      </div>
      <div className={`flow-main ${select ? 'has-inspector' : ''}`}>
        {error && !flow && <div className="empty">Could not load this process group: {errorText(error)}</div>}
        {flow && mode === 'cards' && <GroupCards flow={flow} selected={select} onSelect={setSelect} onOpenGroup={openGroup} onChanged={refresh} onShowCanvas={() => setMode('canvas')} />}
        {flow && mode === 'canvas' && (
          <ReactFlowProvider>
            <FlowCanvas flow={flow} selected={select} onSelect={setSelect} onOpenGroup={openGroup} onChanged={refresh} multi={multi} onMultiChange={setMulti} />
          </ReactFlowProvider>
        )}
        {flow && select && <Inspector flow={flow} selected={select} onClose={() => setSelect(undefined)} onSelect={setSelect} onOpenGroup={openGroup} onChanged={refresh} />}
        {multi.size > 0 && mode === 'canvas' && (
          <div className="bulk-bar" role="toolbar" aria-label="Selected components">
            <strong>{multi.size} selected</strong>
            <span className="muted small">shift-click to add or remove</span>
            <button className="btn small" disabled={busy} onClick={() => bulk('RUNNING')}>
              <Icon name="play" size={12} /> Start
            </button>
            <button className="btn small" disabled={busy} onClick={() => bulk('STOPPED')}>
              <Icon name="stop" size={12} /> Stop
            </button>
            <button className="btn ghost small" onClick={() => setMulti(new Set())}>
              Clear
            </button>
          </div>
        )}
        {error && flow && <div className="stale-banner">Connection problem — showing last known state. {errorText(error)}</div>}
      </div>
    </div>
  )
}
