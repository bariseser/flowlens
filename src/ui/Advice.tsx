import { useState } from 'react'
import type { Advice } from '../lib/runbook'
import { Icon } from './Icon'

/** "Suggested fix" box shown next to errors that match a known problem. */
export function AdviceBox({ advice, compact }: { advice: Advice[]; compact?: boolean }) {
  const [open, setOpen] = useState(!compact)
  if (!advice.length) return null
  return (
    <div className="advice">
      <button className="advice-head" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Icon name="check" size={13} />
        <span>
          Suggested fix{advice.length > 1 ? 'es' : ''}: {advice.map((a) => a.title).join(' · ')}
        </span>
        <span className="muted small">{open ? '▾' : '▸'}</span>
      </button>
      {open &&
        advice.map((a) => (
          <div key={a.id} className="advice-body">
            {advice.length > 1 && <strong>{a.title}</strong>}
            <ol>
              {a.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
        ))}
    </div>
  )
}
