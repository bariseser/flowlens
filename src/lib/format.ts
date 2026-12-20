const UNITS = ['bytes', 'KB', 'MB', 'GB', 'TB', 'PB']

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 bytes'
  let i = 0
  let v = n
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024
    i++
  }
  return i === 0 ? `${Math.round(v)} bytes` : `${v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2)} ${UNITS[i]}`
}

export function formatCount(n: number): string {
  return Math.round(n || 0).toLocaleString('en-US')
}

/** NiFi's "1,234 (5.6 MB)" convention. */
export function countAndSize(count: number, bytes: number): string {
  return `${formatCount(count)} (${formatBytes(bytes)})`
}

/** Parses NiFi data size strings such as "1 GB" or "512 MB" into bytes. */
export function parseDataSize(s: string | undefined): number {
  if (!s) return 0
  const m = /^\s*([\d.]+)\s*(B|bytes?|KB|MB|GB|TB|PB)\s*$/i.exec(s)
  if (!m) return 0
  const unit = m[2].toUpperCase()
  const idx = unit.startsWith('B') ? 0 : ['KB', 'MB', 'GB', 'TB', 'PB'].indexOf(unit) + 1
  return parseFloat(m[1]) * 1024 ** idx
}

/** Splits "1,234 (5.6 MB)" into its parts. */
export function splitCountSize(s: string | undefined): { count: string; size: string } {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(s ?? '')
  return m ? { count: m[1], size: m[2] } : { count: s ?? '0', size: '' }
}

export function shortType(type: string): string {
  const i = type.lastIndexOf('.')
  return i >= 0 ? type.slice(i + 1) : type
}

export function timeAgo(ts: string | undefined, now = Date.now()): string {
  if (!ts) return ''
  const t = Date.parse(ts)
  if (Number.isNaN(t)) return ts
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function fillLevel(pct: number): 'ok' | 'warn' | 'full' {
  if (pct >= 100) return 'full'
  if (pct >= 60) return 'warn'
  return 'ok'
}
