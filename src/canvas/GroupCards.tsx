import { useMemo, useState } from 'react'
import type { ProcessGroupEntity, ProcessGroupFlowEntity } from '../api/types'
import { errorText, useClient, useToast } from '../lib/hooks'
import { splitCountSize } from '../lib/format'
import { Icon } from '../ui/Icon'

type Sort = 'name' | 'queued' | 'problems' | 'position'

interface Props {
  flow: ProcessGroupFlowEntity
  selected?: string
  onSelect: (id: string | undefined) => void
  onOpenGroup: (id: string) => void
  onChanged: () => void
  onShowCanvas: () => void
}

const problemScore = (g: ProcessGroupEntity) => g.invalidCount * 1000 + (g.bulletins?.some((b) => b.bulletin?.level === 'ERROR') ? 500 : 0) + g.stoppedCount

/** Sub-flows of a group laid out as a card grid, left to right, 4–5 per row on a desktop screen. */
export function GroupCards({ flow, selected, onSelect, onOpenGroup, onChanged, onShowCanvas }: Props) {
  const client = useClient()
  const toast = useToast()
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState<Sort>('name')
  const [busy, setBusy] = useState<string | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const togglePick = (id: string) =>
    setPicked((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const bulk = async (state: 'RUNNING' | 'STOPPED') => {
    setBusy('bulk')
    const names: string[] = []
    try {
      for (const id of picked) {
        await client.setGroupState(id, state)
        names.push(f.processGroups.find((g) => g.id === id)?.component.name ?? id)
      }
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} ${names.length} sub-flow${names.length > 1 ? 's' : ''}`)
    } catch (e) {
      toast.push('error', `${errorText(e)}${names.length ? ` (done: ${names.join(', ')})` : ''}`)
    } finally {
      setBusy(null)
      onChanged()
    }
  }
  const f = flow.processGroupFlow.flow

  const groups = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const list = f.processGroups.filter((g) => !q || g.component.name.toLowerCase().includes(q) || (g.component.comments ?? '').toLowerCase().includes(q))
    const by: Record<Sort, (a: ProcessGroupEntity, b: ProcessGroupEntity) => number> = {
      name: (a, b) => a.component.name.localeCompare(b.component.name, undefined, { numeric: true, sensitivity: 'base' }),
      queued: (a, b) => (b.status?.aggregateSnapshot.flowFilesQueued ?? 0) - (a.status?.aggregateSnapshot.flowFilesQueued ?? 0),
      problems: (a, b) => problemScore(b) - problemScore(a) || by.name(a, b),
      // reading order of the canvas: rows of ~200px, then left to right
      position: (a, b) => Math.round(a.position.y / 200) - Math.round(b.position.y / 200) || a.position.x - b.position.x,
    }
    return [...list].sort(by[sort])
  }, [f.processGroups, filter, sort])

  const others = f.processors.length + f.inputPorts.length + f.outputPorts.length + f.funnels.length

  const act = async (g: ProcessGroupEntity, state: 'RUNNING' | 'STOPPED') => {
    setBusy(g.id)
    try {
      await client.setGroupState(g.id, state)
      toast.push('ok', `${state === 'RUNNING' ? 'Started' : 'Stopped'} “${g.component.name}”`)
    } catch (e) {
      toast.push('error', errorText(e))
    } finally {
      setBusy(null)
      onChanged()
    }
  }

  return (
    <div className="cards-view" onClick={(e) => e.target === e.currentTarget && onSelect(undefined)}>
      <div className="cards-tools">
        <input className="filter small" placeholder="Filter sub-flows…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="sort">
          <span className="muted small">Sort</span>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            <option value="name">Name</option>
            <option value="problems">Problems first</option>
            <option value="queued">Most queued</option>
            <option value="position">Canvas order</option>
          </select>
        </label>
        <span className="spacer" />
        {picked.size > 0 ? (
          <div className="inline">
            <strong className="small">{picked.size} selected</strong>
            <button className="btn small" disabled={busy === 'bulk'} onClick={() => bulk('RUNNING')}>
              <Icon name="play" size={12} /> Start
            </button>
            <button className="btn small" disabled={busy === 'bulk'} onClick={() => bulk('STOPPED')}>
              <Icon name="stop" size={12} /> Stop
            </button>
            <button className="btn ghost small" onClick={() => setPicked(new Set())}>
              Clear
            </button>
          </div>
        ) : (
          <button className="link small" onClick={() => setPicked(new Set(groups.map((g) => g.id)))}>
            Select all {groups.length}
          </button>
        )}
        <span className="muted small">
          {groups.length} of {f.processGroups.length} sub-flows
        </span>
      </div>

      <div className="card-grid">
        {groups.map((g) => {
          const agg = g.status?.aggregateSnapshot
          const queued = splitCountSize(agg?.queued)
          const bulletins = g.bulletins ?? []
          const hasError = bulletins.some((b) => b.bulletin?.level === 'ERROR')
          const health = g.invalidCount ? 'invalid' : g.runningCount === 0 && g.stoppedCount > 0 ? 'stopped' : g.stoppedCount > 0 ? 'partial' : 'running'
          return (
            <article
              key={g.id}
              className={`flow-card health-${health} ${selected === g.id ? 'selected' : ''} ${picked.has(g.id) ? 'picked' : ''}`}
              tabIndex={0}
              onClick={() => onSelect(g.id)}
              onDoubleClick={() => onOpenGroup(g.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') onOpenGroup(g.id)
              }}
              aria-label={`${g.component.name}, double-click to open`}
            >
              <header>
                <input type="checkbox" className="card-pick" checked={picked.has(g.id)} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onChange={() => togglePick(g.id)} aria-label={`Select ${g.component.name}`} />
                <span className="group-icon">
                  <Icon name="folder" size={16} />
                </span>
                <h3 title={g.component.name}>{g.component.name}</h3>
                {bulletins.length > 0 && (
                  <span className={`bulletin-dot ${hasError ? 'error' : 'warn'}`} title={`${bulletins.length} recent bulletin(s)`}>
                    <Icon name="bell" size={12} />
                  </span>
                )}
              </header>
              <p className="card-comment">{g.component.comments || <span className="muted">No description</span>}</p>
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
              <dl className="card-stats">
                <div>
                  <dt>Queued</dt>
                  <dd>
                    {queued.count} <small>{queued.size}</small>
                  </dd>
                </div>
                <div>
                  <dt>In · 5 min</dt>
                  <dd>{splitCountSize(agg?.input).count}</dd>
                </div>
                <div>
                  <dt>Out · 5 min</dt>
                  <dd>{splitCountSize(agg?.output).count}</dd>
                </div>
              </dl>
              <footer onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <button className="btn small primary" onClick={() => onOpenGroup(g.id)}>
                  Open
                </button>
                <span className="spacer" />
                <button className="icon-btn" disabled={busy === g.id} title="Start all" onClick={() => act(g, 'RUNNING')}>
                  <Icon name="play" size={14} />
                </button>
                <button className="icon-btn" disabled={busy === g.id} title="Stop all" onClick={() => act(g, 'STOPPED')}>
                  <Icon name="stop" size={14} />
                </button>
              </footer>
            </article>
          )
        })}
        {!groups.length && <div className="muted pad">No sub-flows match “{filter}”.</div>}
      </div>

      {others > 0 && (
        <div className="cards-note muted small">
          This group also has {others} other component{others > 1 ? 's' : ''} (processors, ports, funnels) and the connections between them.{' '}
          <button className="link" onClick={onShowCanvas}>
            Show them on the canvas
          </button>
        </div>
      )}
    </div>
  )
}
