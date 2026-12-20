// Recent provenance events of a processor, with details and replay.
import { useEffect, useState } from 'react'
import type { ProvenanceEvent } from '../api/opsTypes'
import { errorText, useClient, useToast } from '../lib/hooks'

const TYPE_TONE: Record<string, string> = { RECEIVE: 'info', SEND: 'ok', DROP: 'muted', ROUTE: 'info', CONTENT_MODIFIED: 'info', ATTRIBUTES_MODIFIED: 'info', FORK: 'info', JOIN: 'info', CLONE: 'info', FETCH: 'info', CREATE: 'info', EXPIRE: 'bad' }

export function ProvenanceTab({ processorId }: { processorId: string }) {
  const client = useClient()
  const toast = useToast()
  const [events, setEvents] = useState<ProvenanceEvent[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [onlyFailures, setOnlyFailures] = useState(false)
  const [busy, setBusy] = useState<number | null>(null)

  const load = () => {
    setEvents(null)
    setError(null)
    client
      .searchProvenance(processorId, 100)
      .then(setEvents)
      .catch((e) => setError(errorText(e)))
  }
  useEffect(load, [client, processorId]) // eslint-disable-line react-hooks/exhaustive-deps

  const replay = async (e: ProvenanceEvent) => {
    setBusy(e.eventId)
    try {
      await client.replayEvent(e.eventId)
      toast.push('ok', `Replayed flowfile ${e.flowFileUuid.slice(0, 8)}… into this processor's queue`)
    } catch (err) {
      toast.push('error', errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const shown = (events ?? []).filter((e) => !onlyFailures || /fail|retry|unmatched|invalid/i.test(e.relationship ?? '') || e.eventType === 'EXPIRE')

  return (
    <div className="prov">
      <div className="inline">
        <label className="check">
          <input type="checkbox" checked={onlyFailures} onChange={(e) => setOnlyFailures(e.target.checked)} /> Failures only
        </label>
        <span className="spacer" />
        <button className="link small" onClick={load}>
          Refresh
        </button>
      </div>
      {error && <div className="callout bad">{error}</div>}
      {!events && !error && <p className="muted">Searching provenance…</p>}
      {events && !shown.length && <p className="muted">No events{onlyFailures ? ' routed to failure' : ''} in the provenance repository for this processor.</p>}
      <ul className="prov-list">
        {shown.map((e) => (
          <li key={e.id} className={open === e.id ? 'open' : ''}>
            <button className="prov-row" onClick={() => setOpen(open === e.id ? null : e.id)}>
              <span className={`prov-type t-${TYPE_TONE[e.eventType] ?? 'info'}`}>{e.eventType}</span>
              <span className="mono small ellipsis">{e.flowFileUuid}</span>
              <span className="muted small">{e.relationship && `→ ${e.relationship}`}</span>
              <span className="muted small prov-time">{e.eventTime.split(' ').at(-1)}</span>
            </button>
            {open === e.id && (
              <div className="prov-detail">
                <dl className="kv">
                  <dt>Time</dt>
                  <dd>{e.eventTime}</dd>
                  <dt>Size</dt>
                  <dd>{e.fileSize}</dd>
                  {e.details && (
                    <>
                      <dt>Details</dt>
                      <dd>{e.details}</dd>
                    </>
                  )}
                </dl>
                {e.attributes?.length ? (
                  <table className="table compact attrs-table">
                    <thead>
                      <tr>
                        <th>Attribute</th>
                        <th>Value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {e.attributes.map((a) => (
                        <tr key={a.name} className={a.previousValue !== undefined && a.previousValue !== a.value ? 'changed' : ''}>
                          <td className="mono small">{a.name}</td>
                          <td className="mono small">
                            {a.value ?? <span className="muted">removed</span>}
                            {a.previousValue != null && a.previousValue !== a.value && <div className="muted">was {a.previousValue}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : null}
                <div className="inline">
                  <button className="btn small" disabled={!e.replayAvailable || busy === e.eventId} onClick={() => replay(e)} title={e.replayAvailable ? 'Send this flowfile through the processor again' : e.replayExplanation}>
                    Replay
                  </button>
                  {!e.replayAvailable && <span className="muted small">{e.replayExplanation ?? 'Replay not available'}</span>}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
