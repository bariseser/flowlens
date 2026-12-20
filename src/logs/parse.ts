export type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE'

export interface LogEntry {
  seq: number
  time?: string
  level?: LogLevel
  thread?: string
  logger?: string
  message: string
  /** continuation lines, e.g. a stack trace */
  extra: string[]
  /** "PutS3Object" and its id when the line is about a component: Type[id=...] */
  component?: { type: string; id: string }
}

// 2026-12-19 13:27:01,123 INFO [Timer-Driven Process Thread-3] o.a.n.p.s.LogAttribute LogAttribute[id=…] message
const LINE = /^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}[,.]\d{3})\s+(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL)\s+\[(.*?)\]\s+(\S+)\s?(.*)$/
const COMPONENT = /\b([A-Z][A-Za-z0-9]+)\[id=([0-9a-fA-F-]{8,}|[\w.-]+)\]/

let seq = 0

/** Groups raw log lines into entries; lines that don't start a new entry belong to the previous one. */
export function parseLines(lines: string[], into: LogEntry[] = []): LogEntry[] {
  for (const raw of lines) {
    if (raw === '') continue
    const m = LINE.exec(raw)
    if (m) {
      const level = (m[2] === 'WARNING' ? 'WARN' : m[2] === 'FATAL' ? 'ERROR' : m[2]) as LogLevel
      const message = m[5]
      const c = COMPONENT.exec(message)
      into.push({ seq: seq++, time: m[1], level, thread: m[3], logger: m[4], message, extra: [], component: c ? { type: c[1], id: c[2] } : undefined })
    } else if (into.length && (/^\s/.test(raw) || /^(Caused by|[\w$.]+(Exception|Error)\b)/.test(raw) || /^\.\.\. \d+ more/.test(raw))) {
      into[into.length - 1].extra.push(raw)
    } else {
      into.push({ seq: seq++, message: raw, extra: [] })
    }
  }
  return into
}

/** "org.apache.nifi.processors.standard.LogAttribute" -> "o.a.n.p.s.LogAttribute" */
export function shortLogger(l: string | undefined): string {
  if (!l) return ''
  const parts = l.split('.')
  return parts.map((p, i) => (i < parts.length - 1 ? p[0] : p)).join('.')
}
