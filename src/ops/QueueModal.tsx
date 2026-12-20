// List a connection's queue, inspect a FlowFile's attributes and content.
import { useEffect, useMemo, useState } from 'react'
import type { ConnectionEntity } from '../api/types'
import type { FlowFileContent, FlowFileDetail, FlowFileSummary } from '../api/opsTypes'
import { errorText, useClient } from '../lib/hooks'
import { formatBytes, formatCount } from '../lib/format'
import { Modal } from '../ui/Modal'
import { Icon } from '../ui/Icon'

const MAX_CONTENT = 256 * 1024

function dur(ms?: number) {
  if (ms == null) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function pretty(c: FlowFileContent) {
  if (c.binary) return null
  const t = c.text.trim()
  if (!c.truncated && (t.startsWith('{') || t.startsWith('['))) {
    try {
      return JSON.stringify(JSON.parse(t), null, 2)
    } catch {
      /* not JSON after all */
    }
  }
  return c.text
}

export function QueueModal({ connection, onClose }: { connection: ConnectionEntity; onClose: () => void }) {
  const client = useClient()
  const [list, setList] = useState<{ summaries: FlowFileSummary[]; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [detail, setDetail] = useState<FlowFileDetail | null>(null)
  const [content, setContent] = useState<FlowFileContent | null>(null)
  const [loadingContent, setLoadingContent] = useState(false)
  const [attrFilter, setAttrFilter] = useState('')
  const [tab, setTab] = useState<'attributes' | 'content'>('attributes')

  const load = () => {
    setError(null)
    setList(null)
    client
      .listQueue(connection.id)
      .then((l) => {
        setList(l)
        if (l.summaries[0]) setSel(l.summaries[0].uuid)
      })
      .catch((e) => setError(errorText(e)))
  }
  useEffect(load, [client, connection.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setDetail(null)
    setContent(null)
    if (!sel) return
    client
      .getFlowFile(connection.id, sel)
      .then(setDetail)
      .catch((e) => setError(errorText(e)))
  }, [client, connection.id, sel])

  const loadContent = async () => {
    if (!sel) return
    setLoadingContent(true)
    try {
      setContent(await client.getFlowFileContent(connection.id, sel, MAX_CONTENT))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setLoadingContent(false)
    }
  }
  useEffect(() => {
    if (tab === 'content' && sel && !content && !loadingContent) loadContent()
  }, [tab, sel]) // eslint-disable-line react-hooks/exhaustive-deps

  const attrs = useMemo(() => {
    const f = attrFilter.trim().toLowerCase()
    return Object.entries(detail?.attributes ?? {})
      .filter(([k, v]) => !f || k.toLowerCase().includes(f) || v.toLowerCase().includes(f))
      .sort(([a], [b]) => a.localeCompare(b))
  }, [detail, attrFilter])

  const c = connection.component
  return (
    <Modal
      wide
      onClose={onClose}
      title={
        <>
          Queue · {c?.source.name} <span className="muted">→</span> {c?.destination.name}
        </>
      }
      subtitle={list ? `Showing ${formatCount(list.summaries.length)} of ${formatCount(list.total)} flowfiles, oldest first. NiFi lists at most 100 at a time.` : 'Listing…'}
      footer={
        <>
          <button className="btn ghost small" onClick={load}>
            <Icon name="refresh" size={13} /> Refresh
          </button>
          <span className="spacer" />
          <span className="muted small">Listing is read-only and doesn't change the queue.</span>
        </>
      }
    >
      {error && <div className="callout bad">{error}</div>}
      <div className="queue-split">
        <div className="ff-list">
          <table className="table compact">
            <thead>
              <tr>
                <th>#</th>
                <th>Filename</th>
                <th className="num">Size</th>
                <th className="num">Queued</th>
              </tr>
            </thead>
            <tbody>
              {(list?.summaries ?? []).map((f) => (
                <tr key={f.uuid} className={`clickable ${sel === f.uuid ? 'row-selected' : ''}`} onClick={() => setSel(f.uuid)}>
                  <td className="mono muted">{f.position}</td>
                  <td className="ellipsis mono small" title={f.filename}>
                    {f.penalized && (
                      <span className="tag" title="Penalized: waiting before it can be retried">
                        penalized
                      </span>
                    )}{' '}
                    {f.filename}
                  </td>
                  <td className="num mono small">{formatBytes(f.size)}</td>
                  <td className="num mono small">{dur(f.queuedDuration)}</td>
                </tr>
              ))}
              {list && !list.summaries.length && (
                <tr>
                  <td colSpan={4} className="muted">
                    The queue is empty.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="ff-detail">
          {!sel ? (
            <p className="muted">Select a flowfile.</p>
          ) : !detail ? (
            <p className="muted">Loading…</p>
          ) : (
            <>
              <div className="ff-head">
                <div className="mono small">{detail.uuid}</div>
                <div className="muted small">
                  {formatBytes(detail.size)} · {detail.mimeType ?? 'unknown type'} · in flow for {dur(detail.lineageDuration)}
                </div>
              </div>
              <div className="tabs">
                <button className={tab === 'attributes' ? 'on' : ''} onClick={() => setTab('attributes')}>
                  Attributes {Object.keys(detail.attributes).length}
                </button>
                <button className={tab === 'content' ? 'on' : ''} onClick={() => setTab('content')}>
                  Content
                </button>
              </div>
              {tab === 'attributes' ? (
                <>
                  <input className="filter small" placeholder="Filter attributes…" value={attrFilter} onChange={(e) => setAttrFilter(e.target.value)} />
                  <dl className="kv attrs">
                    {attrs.map(([k, v]) => [
                      <dt key={k + 't'} className="mono">
                        {k}
                      </dt>,
                      <dd key={k + 'd'} className="mono">
                        {v}
                      </dd>,
                    ])}
                  </dl>
                </>
              ) : loadingContent ? (
                <p className="muted">Loading content…</p>
              ) : content ? (
                content.binary ? (
                  <p className="muted">Binary content ({formatBytes(detail.size)}). It can't be previewed as text.</p>
                ) : (
                  <>
                    {content.truncated && <div className="callout info small">Showing the first {formatBytes(MAX_CONTENT)} of {formatBytes(detail.size)}.</div>}
                    <pre className="content-view">{pretty(content)}</pre>
                  </>
                )
              ) : null}
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
