// Flowlens log service.
//
// NiFi's REST API doesn't expose its log files, so this small service reads them either
// from NiFi's log directory (NIFI_LOG_DIR) or from a Docker container (NIFI_DOCKER_CONTAINER)
// and serves them under /flowlens-api/logs. Every request is authorised by asking NiFi itself
// (GET /nifi-api/flow/current-user) with the caller's own Authorization header / cookies,
// so only people signed in to NiFi can read logs. No dependencies; Node 18+.

import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import http from 'node:http'
import https from 'node:https'
import { spawn } from 'node:child_process'

const MAX_TAIL_LINES = 20000
const MAX_TAIL_BYTES = 16 * 1024 * 1024
const AUTH_TTL_MS = 30_000

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Asks NiFi whether the caller is signed in. Results are cached briefly per credential. */
function makeAuthorizer(nifiUrl) {
  const cache = new Map()
  const base = new URL(nifiUrl)
  const agent = base.protocol === 'https:' ? new https.Agent({ rejectUnauthorized: false }) : undefined
  return async function authorize(req) {
    const authorization = req.headers['authorization'] ?? ''
    const cookie = req.headers['cookie'] ?? ''
    const key = authorization + '|' + cookie
    const hit = cache.get(key)
    if (hit && hit.until > Date.now()) return hit.ok
    const status = await new Promise((resolve) => {
      const lib = base.protocol === 'https:' ? https : http
      const r = lib.request(
        new URL('/nifi-api/flow/current-user', base),
        { method: 'GET', agent, headers: { ...(authorization && { authorization }), ...(cookie && { cookie }), accept: 'application/json' }, timeout: 8000 },
        (resp) => {
          resp.resume()
          resolve(resp.statusCode ?? 0)
        },
      )
      r.on('error', () => resolve(0))
      r.on('timeout', () => r.destroy())
      r.end()
    })
    if (status === 0) return 'unreachable'
    const ok = status >= 200 && status < 300
    cache.set(key, { ok, until: Date.now() + AUTH_TTL_MS })
    if (cache.size > 500) cache.delete(cache.keys().next().value)
    return ok
  }
}

// ------------------------------------------------------------------ directory source

function dirSource(dir) {
  const isLog = (n) => /\.log$/.test(n) || /\.log\.\d+$/.test(n)
  async function files() {
    const names = (await fsp.readdir(dir)).filter(isLog)
    const stats = await Promise.all(
      names.map(async (name) => {
        const s = await fsp.stat(path.join(dir, name)).catch(() => null)
        return s?.isFile() ? { name, size: s.size, modified: s.mtime.toISOString(), m: s.mtimeMs } : null
      }),
    )
    // current files first (nifi-app.log, nifi-user.log, …), then rotated ones by date
    return stats
      .filter(Boolean)
      .sort((a, b) => Number(/_\d{4}-/.test(a.name)) - Number(/_\d{4}-/.test(b.name)) || b.m - a.m)
      .slice(0, 40)
      .map(({ m, ...f }) => f)
  }
  async function resolve(name) {
    // only plain names of log files that exist in the directory: no paths, no traversal
    if (!name || name !== path.basename(name) || !isLog(name)) return null
    const list = await files()
    return list.some((f) => f.name === name) ? path.join(dir, name) : null
  }
  async function tail(name, lines) {
    const file = await resolve(name)
    if (!file) return null
    const fh = await fsp.open(file, 'r')
    try {
      const { size } = await fh.stat()
      const chunk = 64 * 1024
      let pos = size
      let buf = Buffer.alloc(0)
      let count = 0
      while (pos > 0 && count <= lines && size - pos < MAX_TAIL_BYTES) {
        const len = Math.min(chunk, pos)
        pos -= len
        const b = Buffer.alloc(len)
        await fh.read(b, 0, len, pos)
        buf = Buffer.concat([b, buf])
        count = buf.toString('utf8').split('\n').length - 1
      }
      const all = buf.toString('utf8').split('\n')
      if (all.at(-1) === '') all.pop()
      return all.slice(-lines)
    } finally {
      await fh.close()
    }
  }
  async function stream(name, send, onEnd) {
    const file = await resolve(name)
    if (!file) return null
    let offset = (await fsp.stat(file)).size
    let partial = ''
    let busy = false
    const t = setInterval(async () => {
      if (busy) return
      busy = true
      try {
        const s = await fsp.stat(file).catch(() => null)
        if (!s) return
        if (s.size < offset) offset = 0 // rotated or truncated
        if (s.size > offset) {
          const len = Math.min(s.size - offset, 4 * 1024 * 1024)
          const fh = await fsp.open(file, 'r')
          const b = Buffer.alloc(len)
          await fh.read(b, 0, len, offset)
          await fh.close()
          offset += len
          const text = partial + b.toString('utf8')
          const parts = text.split('\n')
          partial = parts.pop() ?? ''
          if (parts.length) send(parts)
        }
      } catch (e) {
        onEnd(e)
      } finally {
        busy = false
      }
    }, 1000)
    return () => clearInterval(t)
  }
  return { kind: 'directory', detail: dir, files, tail, stream, check: () => fs.existsSync(dir) }
}

// ------------------------------------------------------------------ docker source

function dockerSource(container) {
  const valid = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(container)
  const files = async () => [{ name: container }]
  const ok = (name) => valid && name === container
  function tail(name, lines) {
    if (!ok(name)) return Promise.resolve(null)
    return new Promise((resolve, reject) => {
      const p = spawn('docker', ['logs', '--tail', String(lines), container])
      let out = ''
      p.stdout.on('data', (d) => (out += d))
      p.stderr.on('data', (d) => (out += d))
      p.on('error', reject)
      p.on('close', (code) => (code === 0 ? resolve(out.split('\n').filter((l, i, a) => !(i === a.length - 1 && l === ''))) : reject(new Error(out.trim() || `docker logs exited with ${code}`))))
    })
  }
  async function stream(name, send, onEnd) {
    if (!ok(name)) return null
    const p = spawn('docker', ['logs', '-f', '--tail', '0', container])
    let partial = ''
    let pending = []
    const onData = (d) => {
      const parts = (partial + d.toString('utf8')).split('\n')
      partial = parts.pop() ?? ''
      pending.push(...parts)
    }
    p.stdout.on('data', onData)
    p.stderr.on('data', onData)
    p.on('error', onEnd)
    p.on('close', () => onEnd(new Error('docker logs stopped')))
    const t = setInterval(() => {
      if (pending.length) {
        send(pending)
        pending = []
      }
    }, 300)
    return () => {
      clearInterval(t)
      p.kill()
    }
  }
  return { kind: 'docker', detail: `docker logs ${container}`, files, tail, stream, check: () => valid }
}

// ------------------------------------------------------------------ HTTP handler

/**
 * Returns a connect-style handler for /flowlens-api/logs/*. Pass the options from env:
 *   { dir: NIFI_LOG_DIR, container: NIFI_DOCKER_CONTAINER, nifiUrl: NIFI_URL }
 */
export function createLogService({ dir, container, nifiUrl }) {
  const source = dir ? dirSource(dir) : container ? dockerSource(container) : null
  const authorize = makeAuthorizer(nifiUrl || 'https://localhost:8443')

  return async function handle(req, res, next) {
    const url = new URL(req.url ?? '/', 'http://local')
    if (!url.pathname.startsWith('/flowlens-api/logs')) return next?.()
    const route = url.pathname.slice('/flowlens-api/logs'.length) || '/'

    if (!source) return json(res, 200, { available: false, files: [], detail: 'Set NIFI_LOG_DIR or NIFI_DOCKER_CONTAINER to enable the log service.' })

    const auth = await authorize(req)
    if (auth === 'unreachable') return json(res, 502, { message: `Cannot reach NiFi at ${nifiUrl} to check your session.` })
    if (!auth) return json(res, 401, { message: 'Sign in to NiFi to read its logs.' })

    try {
      if (route === '/source') {
        if (!source.check()) return json(res, 200, { available: false, files: [], detail: `${source.detail} not found` })
        return json(res, 200, { available: true, kind: source.kind, detail: source.detail, files: await source.files() })
      }
      const file = url.searchParams.get('file') ?? ''
      if (route === '/tail') {
        const n = Math.max(1, Math.min(MAX_TAIL_LINES, Number(url.searchParams.get('lines')) || 1000))
        const lines = await source.tail(file, n)
        return lines ? json(res, 200, { lines }) : json(res, 404, { message: 'No such log file.' })
      }
      if (route === '/stream') {
        let closed = false
        let started = false
        const pending = []
        // start watching first, so nothing written after "connected" can be missed
        const stop = await source.stream(
          file,
          (lines) => {
            if (closed) return
            if (!started) pending.push(...lines)
            else res.write(`data: ${JSON.stringify(lines)}\n\n`)
          },
          () => {
            if (!closed && started) res.end()
          },
        )
        if (!stop) return json(res, 404, { message: 'No such log file.' })
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
        res.write(': connected\n\n')
        started = true
        if (pending.length) res.write(`data: ${JSON.stringify(pending)}\n\n`)
        const ping = setInterval(() => res.write(': ping\n\n'), 15000)
        req.on('close', () => {
          closed = true
          clearInterval(ping)
          stop()
        })
        return
      }
      return json(res, 404, { message: 'Unknown log endpoint.' })
    } catch (e) {
      return json(res, 500, { message: String(e?.message ?? e) })
    }
  }
}
