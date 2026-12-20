import { useEffect, useMemo, useRef, useState } from 'react'
import { useClient } from '../lib/hooks'
import { navigate } from '../lib/route'
import type { SearchResults } from '../api/types'
import { Icon } from './Icon'

interface Item {
  key: string
  title: string
  subtitle?: string
  kind: string
  icon: string
  run: () => void
}

const GROUPS: [keyof SearchResults, string, string][] = [
  ['processorResults', 'Processor', 'play'],
  ['processGroupResults', 'Process group', 'folder'],
  ['connectionResults', 'Connection', 'queue'],
  ['inputPortResults', 'Input port', 'in'],
  ['outputPortResults', 'Output port', 'out'],
  ['remoteProcessGroupResults', 'Remote group', 'external'],
  ['funnelResults', 'Funnel', 'funnel'],
  ['labelResults', 'Label', 'canvas'],
]

export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Omit<Item, 'key'>[] }) {
  const client = useClient()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Item[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQ('')
      setResults([])
      setActive(0)
      setTimeout(() => input.current?.focus(), 0)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const term = q.trim()
    if (term.length < 2) {
      setResults([])
      return
    }
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const r = await client.search(term)
        const items: Item[] = []
        for (const [key, kind, icon] of GROUPS) {
          for (const hit of (r[key] ?? []).slice(0, 20)) {
            items.push({
              key: `${key}:${hit.id}`,
              title: hit.name || hit.id,
              subtitle: [hit.parentGroup?.name, hit.matches?.[0]].filter(Boolean).join(' · '),
              kind,
              icon,
              run: () => navigate({ view: 'flow', groupId: hit.groupId, select: hit.id }),
            })
          }
        }
        setResults(items)
        setActive(0)
      } catch {
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 200)
    return () => clearTimeout(t)
  }, [q, open, client])

  const cmdMatches = useMemo(() => {
    const term = q.trim().toLowerCase()
    return commands.filter((c) => !term || c.title.toLowerCase().includes(term)).map((c, i) => ({ ...c, key: `cmd${i}` }))
  }, [q, commands])
  const items = [...results, ...cmdMatches]

  if (!open) return null

  const choose = (it: Item | undefined) => {
    if (!it) return
    onClose()
    it.run()
  }

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search and commands" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Icon name="search" size={16} className="muted" />
          <input
            ref={input}
            value={q}
            placeholder="Search processors, properties, queues, IDs… or type a command"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              else if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(items.length - 1, a + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(0, a - 1))
              } else if (e.key === 'Enter') choose(items[active])
            }}
          />
          {loading && <span className="spinner" />}
        </div>
        <ul className="palette-list">
          {items.map((it, i) => (
            <li key={it.key} className={i === active ? 'active' : ''} onMouseEnter={() => setActive(i)} onClick={() => choose(it)}>
              <Icon name={it.icon} size={14} className="muted" />
              <div className="pl-text">
                <div className="ellipsis">{it.title}</div>
                {it.subtitle && <div className="muted small ellipsis">{it.subtitle}</div>}
              </div>
              <span className="kind">{it.kind}</span>
            </li>
          ))}
          {!items.length && <li className="muted none">{q.trim().length < 2 ? 'Type at least 2 characters to search the whole flow' : loading ? 'Searching…' : 'No matches'}</li>}
        </ul>
        <div className="palette-foot muted small">
          <kbd>↑</kbd>
          <kbd>↓</kbd> navigate <kbd>Enter</kbd> open <kbd>Esc</kbd> close
        </div>
      </div>
    </div>
  )
}
