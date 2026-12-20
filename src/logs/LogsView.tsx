import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { errorText, useClient, usePolling, useToast } from '../lib/hooks'
import { navigate } from '../lib/route'
import { parseLines, shortLogger, type LogEntry, type LogLevel } from './parse'
import { formatBytes } from '../lib/format'
import { Icon } from '../ui/Icon'
import { AdviceBox } from '../ui/Advice'
import { adviseFor } from '../lib/runbook'

const LEVELS: LogLevel[] = ['ERROR', 'WARN', 'INFO', 'DEBUG']
const KEEP = 5000
const SHOW = 1500

export function LogsView({ file: fileParam }: { file?: string }) {
  const client = useClient()
  const toast = useToast()
  const source = usePolling(() => client.getLogSource(), [client], 30_000)
  const files = source.data?.files ?? []
  const file = fileParam && files.some((f) => f.name === fileParam) ? fileParam : (files.find((f) => f.name === 'nifi-app.log')?.name ?? files[0]?.name)

  const [entries, setEntries] = useState<LogEntry[]>([])
  const [levels, setLevels] = useState<Set<LogLevel>>(new Set(['ERROR', 'WARN', 'INFO']))
  const [query, setQuery] = useState('')
  const [regex, setRegex] = useState(false)
  const [follow, setFollow] = useState(true)
  const [lines, setLines] = useState(1000)
  const [streamError, setStreamError] = useState<string | null>(null)
  const [open, setOpen] = useState<Set<number>>(new Set())
  const listRef = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)

  // Load the tail, then stream new lines while following.
  useEffect(() => {
    if (!file) return
    let stop = () => {}
    let cancelled = false
    setStreamError(null)
    client
      .tailLog(file, lines)
      .then((initial) => {
        if (cancelled) return
        setEntries(parseLines(initial))
        if (!follow) return
        stop = client.streamLog(
          file,
          (more) =>
            setEntries((prev) => {
              const next = parseLines(more, prev.slice())
              return next.length > KEEP ? next.slice(next.length - KEEP) : next
            }),
          (e) => setStreamError(errorText(e)),
        )
      })
      .catch((e) => setStreamError(errorText(e)))
    return () => {
      cancelled = true
      stop()
    }
  }, [client, file, lines, follow])

  const matcher = useMemo(() => {
    const q = query.trim()
    if (!q) return null
    if (regex) {
      try {
        const r = new RegExp(q, 'i')
        return (s: string) => r.test(s)
      } catch {
        return null
      }
    }
    const lq = q.toLowerCase()
    return (s: string) => s.toLowerCase().includes(lq)
  }, [query, regex])
  const badRegex = regex && query.trim() !== '' && matcher === null

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const e of entries) if (e.level) c[e.level] = (c[e.level] ?? 0) + 1
    return c
  }, [entries])

  const visible = useMemo(() => {
    const out = entries.filter((e) => (!e.level || levels.has(e.level) || (e.level === 'TRACE' && levels.has('DEBUG'))) && (!matcher || matcher(`${e.message}\n${e.logger ?? ''}\n${e.thread ?? ''}\n${e.extra.join('\n')}`)))
    return out.length > SHOW ? out.slice(out.length - SHOW) : out
  }, [entries, levels, matcher])

  // Stick to the bottom while following, unless the reader scrolled up.
  useEffect(() => {
    const el = listRef.current
    if (el && follow && atBottom.current) el.scrollTop = el.scrollHeight
  }, [visible, follow])

  const openComponent = useCallback(
    async (id: string) => {
      try {
        const r = await client.search(id)
        const hit = [...(r.processorResults ?? []), ...(r.processGroupResults ?? []), ...(r.connectionResults ?? []), ...(r.inputPortResults ?? []), ...(r.outputPortResults ?? [])].find((x) => x.id === id)
        if (hit) navigate({ view: 'flow', groupId: hit.groupId, select: hit.id })
        else {
          const services = await client.getControllerServices()
          if (services.some((s) => s.id === id)) navigate({ view: 'admin', section: 'services', select: id })
          else toast.push('info', 'That component no longer exists in the flow.')
        }
      } catch (e) {
        toast.push('error', errorText(e))
      }
    },
    [client, toast],
  )

  const copyVisible = () =>
    navigator.clipboard
      ?.writeText(visible.map((e) => [e.time && `${e.time} ${e.level} [${e.thread}] ${e.logger} ${e.message}`, !e.time && e.message, ...e.extra].filter(Boolean).join('\n')).join('\n'))
      .then(() => toast.push('ok', `Copied ${visible.length} entries`))
      .catch(() => toast.push('error', 'Clipboard is not available here'))

  if (source.data && !source.data.available) {
    return (
      <div className="overview">
        <div className="page-head">
          <div>
            <h1>Logs</h1>
            <p className="muted">NiFi doesn't serve its log files over the REST API, so Flowlens reads them through its own small log service.</p>
          </div>
        </div>
        <section className="card pad-card setup">
          <h2>Turn on the log service</h2>
          <p>Add one of these to your <code>.env</code> and restart <code>npm run dev</code>:</p>
          <pre>{`# NiFi installed on this machine
NIFI_LOG_DIR=/opt/nifi/nifi-current/logs

# or NiFi running in Docker
NIFI_DOCKER_CONTAINER=nifi`}</pre>
          <p className="muted small">The service only shows logs to someone signed in to NiFi: every request is checked against NiFi with the caller's own session. For production, run <code>npm run log-server</code> next to NiFi (see the README).</p>
          {source.data.detail && <p className="muted small">{source.data.detail}</p>}
        </section>
      </div>
    )
  }

  return (
    <div className="logs">
      <div className="logs-bar">
        <select className="small-select" value={file ?? ''} onChange={(e) => navigate({ view: 'logs', file: e.target.value }, true)} aria-label="Log file">
          {files.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name}
              {f.size != null ? ` · ${formatBytes(f.size)}` : ''}
            </option>
          ))}
        </select>
        <div className="seg" role="group" aria-label="Levels">
          {LEVELS.map((l) => (
            <button
              key={l}
              className={levels.has(l) ? `on lv-${l.toLowerCase()}` : ''}
              aria-pressed={levels.has(l)}
              onClick={() =>
                setLevels((s) => {
                  const n = new Set(s)
                  if (n.has(l)) n.delete(l)
                  else n.add(l)
                  return n
                })
              }
            >
              {l} <span className="muted">{counts[l] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className={`search-box ${badRegex ? 'bad' : ''}`}>
          <Icon name="search" size={14} className="muted" />
          <input placeholder={regex ? 'Regular expression…' : 'Search messages, loggers, threads…'} value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
          <button className={`mini ${regex ? 'on' : ''}`} onClick={() => setRegex((r) => !r)} title="Regular expression" aria-pressed={regex}>
            .*
          </button>
        </div>
        <span className="spacer" />
        <select className="small-select" value={lines} onChange={(e) => setLines(Number(e.target.value))} aria-label="History">
          {[500, 1000, 2000, 5000].map((n) => (
            <option key={n} value={n}>
              Last {n.toLocaleString('en-US')} lines
            </option>
          ))}
        </select>
        <button className={`btn small ${follow ? 'primary' : ''}`} onClick={() => setFollow((f) => !f)} title="Stream new lines as they are written">
          <span className={`live-dot ${follow ? 'on' : ''}`} /> {follow ? 'Live' : 'Paused'}
        </button>
        <button className="icon-btn" onClick={copyVisible} title="Copy visible entries">
          <Icon name="copy" size={15} />
        </button>
      </div>
      {source.data && (
        <div className="logs-meta muted small">
          {source.data.kind === 'docker' ? 'Docker' : source.data.kind === 'demo' ? 'Demo' : 'Directory'} · {source.data.detail} · showing {visible.length.toLocaleString('en-US')} of {entries.length.toLocaleString('en-US')} entries
          {streamError && <span className="bad-text"> · {streamError}</span>}
        </div>
      )}
      <div
        className="log-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
        }}
      >
        {visible.map((e) => {
          const expanded = open.has(e.seq)
          return (
            <div key={e.seq} className={`log-row lv-${(e.level ?? 'none').toLowerCase()}`}>
              <span className="log-time mono">{e.time?.slice(11) ?? ''}</span>
              <span className={`log-level lv-${(e.level ?? 'none').toLowerCase()}`}>{e.level ?? ''}</span>
              <div className="log-main">
                <div className="log-msg">
                  {e.message}
                  {e.component && (
                    <button className="link small comp-link" onClick={() => openComponent(e.component!.id)} title={`Show ${e.component.type} in the flow`}>
                      <Icon name="external" size={11} /> {e.component.type}
                    </button>
                  )}
                </div>
                <div className="log-sub muted">
                  {shortLogger(e.logger)} {e.thread && <span>· {e.thread}</span>}
                  {e.extra.length > 0 && (
                    <button className="link small" onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(e.seq)) n.delete(e.seq); else n.add(e.seq); return n })}>
                      {expanded ? '▾ hide' : `▸ ${e.extra.length} more line${e.extra.length > 1 ? 's' : ''}`}
                    </button>
                  )}
                </div>
                {expanded && <pre className="log-extra">{e.extra.join('\n')}</pre>}
                {e.level === 'ERROR' && adviseFor(`${e.message}\n${e.extra.slice(0, 3).join('\n')}`) && <AdviceBox advice={[adviseFor(`${e.message}\n${e.extra.slice(0, 3).join('\n')}`)!]} compact />}
              </div>
            </div>
          )
        })}
        {!visible.length && <div className="muted pad">{source.loading ? 'Loading…' : entries.length ? 'No entries match these filters.' : 'The log is empty.'}</div>}
      </div>
    </div>
  )
}
