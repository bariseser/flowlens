import { describe, expect, it } from 'vitest'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { DemoNiFiClient } from '../api/demo'
import { diffFlows, normalize } from '../../cli/flowdiff.mjs'

const demo = () => new DemoNiFiClient({ latency: 0 })

async function ingestExport(c: DemoNiFiClient) {
  const root = await c.getFlow('root')
  const ingest = root.processGroupFlow.flow.processGroups.find((g) => g.component.name.startsWith('Ingest'))!
  return { id: ingest.id, text: await c.exportFlow(ingest.id) }
}

describe('flow definitions', () => {
  it('round-trips through export and import without semantic changes', async () => {
    const c = demo()
    const { text } = await ingestExport(c)
    const imported = await c.importFlow('root', 'Ingest copy', text, { x: 0, y: 900 })
    const again = JSON.parse(await c.exportFlow(imported.id))
    const changes = diffFlows(JSON.parse(text), again).filter((x) => !x.detail.startsWith('renamed') && !x.detail.startsWith('scheduledState'))
    expect(changes).toEqual([])
    const flow = await c.getFlow(imported.id)
    expect(flow.processGroupFlow.flow.processors).toHaveLength(4)
    expect(flow.processGroupFlow.flow.connections).toHaveLength(4)
  })

  it('reports added, removed and changed components', async () => {
    const { text } = await ingestExport(demo())
    const a = JSON.parse(text)
    const b = JSON.parse(text)
    const kafka = b.flowContents.processors.find((p: { name: string }) => p.name === 'Consume orders.v1')
    kafka.properties.Topics = 'orders.v2'
    kafka.concurrentlySchedulableTaskCount = 4
    b.flowContents.processors.push({ identifier: 'new-1', name: 'Dedupe', type: 'org.apache.nifi.processors.standard.DetectDuplicate', properties: {} })
    b.flowContents.connections = b.flowContents.connections.filter((c: { selectedRelationships: string[] }) => !c.selectedRelationships.includes('invalid'))
    const changes = diffFlows(a, b)
    expect(changes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'changed', detail: 'property “Topics”: "orders.v1" → "orders.v2"' }),
        expect.objectContaining({ kind: 'changed', detail: 'concurrentlySchedulableTaskCount: "2" → "4"' }),
        expect.objectContaining({ kind: 'added', path: expect.stringContaining('Dedupe (DetectDuplicate)') }),
        expect.objectContaining({ kind: 'removed', path: expect.stringContaining('Validate order schema → Log invalid orders [failure, invalid]') }),
      ]),
    )
    expect(changes).toHaveLength(4)
  })

  it('normalises for stable Git diffs', () => {
    const n = normalize({ b: 1, instanceIdentifier: 'x', a: [{ name: 'z', identifier: '2' }, { name: 'a', identifier: '1' }] })
    expect(JSON.stringify(n)).toBe('{"a":[{"identifier":"1","name":"a"},{"identifier":"2","name":"z"}],"b":1}')
  })

  it('CLI exports from NiFi and diffs against files', async () => {
    const c = demo()
    const { id, text } = await ingestExport(c)
    const server = http.createServer((req, res) => {
      if (req.url === '/nifi-api/access/token') return res.writeHead(201, { 'content-type': 'text/plain' }), res.end('tok')
      if (req.headers.authorization !== 'Bearer tok') return res.writeHead(401), res.end()
      if (req.url?.startsWith(`/nifi-api/process-groups/${id}/download`)) return res.writeHead(200, { 'content-type': 'application/json' }), res.end(text)
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-'))
    const out = path.join(dir, 'ingest.json')
    const run = (args: string[]) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
        execFile(process.execPath, ['cli/flowlens.mjs', ...args], { env: { ...process.env, NIFI_URL: url, NIFI_USERNAME: 'u', NIFI_PASSWORD: 'p', NO_COLOR: '1' }, cwd: process.cwd() }, (err, stdout, stderr) => resolve({ code: err ? (err.code as number) : 0, stdout, stderr })),
      )
    try {
      expect((await run(['export', id, '-o', out])).code).toBe(0)
      expect(JSON.parse(fs.readFileSync(out, 'utf8')).flowContents.name).toBe('Ingest · Kafka orders')
      const same = await run(['diff', out, '--live', id])
      expect(same.code).toBe(0)
      expect(same.stdout).toContain('No differences.')
      const edited = JSON.parse(fs.readFileSync(out, 'utf8'))
      edited.flowContents.processors.find((p: { name: string }) => p.name === 'Log invalid orders').properties['Log Level'] = 'error'
      const other = path.join(dir, 'edited.json')
      fs.writeFileSync(other, JSON.stringify(edited))
      const changed = await run(['diff', out, other])
      expect(changed.code).toBe(1)
      expect(changed.stdout).toContain('~ Ingest · Kafka orders / Log invalid orders (LogAttribute)')
    } finally {
      server.close()
    }
  })
})
