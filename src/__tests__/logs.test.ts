import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { parseLines, shortLogger } from '../logs/parse'
import { createLogService } from '../../server/logs.mjs'

describe('log parsing', () => {
  it('groups stack traces under their entry and finds components', () => {
    const e = parseLines([
      '2026-12-19 13:27:01,123 ERROR [Timer-Driven Process Thread-3] o.a.nifi.processors.aws.s3.PutS3Object PutS3Object[id=0193abcd-1000-4000-8000-000000000001] Failed to put',
      'software.amazon.awssdk.services.s3.model.S3Exception: SlowDown',
      '\tat x.y.Z.method(Z.java:1)',
      '2026-12-19 13:27:02,000 INFO [main] org.apache.nifi.NiFi Started',
    ])
    expect(e).toHaveLength(2)
    expect(e[0].level).toBe('ERROR')
    expect(e[0].extra).toHaveLength(2)
    expect(e[0].component).toEqual({ type: 'PutS3Object', id: '0193abcd-1000-4000-8000-000000000001' })
    expect(e[1].thread).toBe('main')
    expect(shortLogger('org.apache.nifi.NiFi')).toBe('o.a.n.NiFi')
  })
})

describe('log service', () => {
  let nifi: http.Server
  let svc: http.Server
  let base = ''
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nifi-logs-'))

  beforeAll(async () => {
    fs.writeFileSync(path.join(dir, 'nifi-app.log'), Array.from({ length: 50 }, (_, i) => `2026-12-19 13:00:${String(i).padStart(2, '0')},000 INFO [main] a.B line ${i}`).join('\n') + '\n')
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'nope')
    // fake NiFi: only "Bearer good" is signed in
    nifi = http.createServer((req, res) => {
      res.writeHead(req.headers.authorization === 'Bearer good' ? 200 : 401)
      res.end('{}')
    })
    await new Promise<void>((r) => nifi.listen(0, '127.0.0.1', () => r()))
    const nifiUrl = `http://127.0.0.1:${(nifi.address() as AddressInfo).port}`
    const handle = createLogService({ dir, nifiUrl })
    svc = http.createServer((req, res) => handle(req, res, () => { res.writeHead(404); res.end() }))
    await new Promise<void>((r) => svc.listen(0, '127.0.0.1', () => r()))
    base = `http://127.0.0.1:${(svc.address() as AddressInfo).port}/flowlens-api/logs`
  })
  afterAll(() => {
    nifi.close()
    svc.close()
  })

  const get = (p: string, token = 'good') => fetch(base + p, { headers: { authorization: `Bearer ${token}` } })

  it('refuses callers who are not signed in to NiFi', async () => {
    expect((await get('/source', 'bad')).status).toBe(401)
  })
  it('lists only log files and tails them', async () => {
    const src = await (await get('/source')).json()
    expect(src.available).toBe(true)
    expect(src.files.map((f: { name: string }) => f.name)).toEqual(['nifi-app.log'])
    const t = await (await get('/tail?file=nifi-app.log&lines=5')).json()
    expect(t.lines).toHaveLength(5)
    expect(t.lines.at(-1)).toContain('line 49')
  })
  it('rejects paths outside the log directory and non-log files', async () => {
    expect((await get('/tail?file=../../etc/passwd&lines=5')).status).toBe(404)
    expect((await get('/tail?file=secret.txt&lines=5')).status).toBe(404)
    expect((await get(`/tail?file=${encodeURIComponent(path.join(dir, 'nifi-app.log'))}&lines=5`)).status).toBe(404)
  })
  it('streams appended lines', async () => {
    const ctrl = new AbortController()
    const res = await fetch(base + '/stream?file=nifi-app.log', { headers: { authorization: 'Bearer good' }, signal: ctrl.signal })
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    await reader.read() // ": connected"
    fs.appendFileSync(path.join(dir, 'nifi-app.log'), '2026-12-19 13:01:00,000 WARN [main] a.B appended\n')
    let text = ''
    while (!text.includes('appended')) text += (await reader.read()).value
    ctrl.abort()
    expect(text).toContain('data: ["2026-12-19 13:01:00,000 WARN [main] a.B appended"]')
  })
})
