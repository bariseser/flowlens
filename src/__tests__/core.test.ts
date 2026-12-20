import { describe, expect, it } from 'vitest'
import { endpointNodeId, flowToGraph, pickSides } from '../canvas/mapFlow'
import { flattenStatus, needsAttention } from '../ops/flatten'
import { countAndSize, formatBytes, parseDataSize, splitCountSize } from '../lib/format'
import { parseRoute, routeToHash } from '../lib/route'
import { DemoNiFiClient } from '../api/demo'
import { NiFiError } from '../api/client'

const demo = () => new DemoNiFiClient({ latency: 0 })

describe('format', () => {
  it('formats bytes and counts like NiFi', () => {
    expect(formatBytes(0)).toBe('0 bytes')
    expect(formatBytes(1536)).toBe('1.50 KB')
    expect(countAndSize(1234, 5 * 1024 * 1024)).toBe('1,234 (5.00 MB)')
    expect(splitCountSize('1,234 (5.6 MB)')).toEqual({ count: '1,234', size: '5.6 MB' })
    expect(parseDataSize('1 GB')).toBe(1024 ** 3)
  })
})

describe('routes', () => {
  it('round-trips', () => {
    const r = { view: 'flow' as const, groupId: 'abc', select: 'x y' }
    expect(parseRoute(routeToHash(r))).toEqual(r)
    expect(parseRoute('')).toEqual({ view: 'overview' })
  })
})

describe('canvas mapping', () => {
  it('attaches child-group ports to the group box', () => {
    expect(endpointNodeId('root', 'port1', 'child')).toBe('child')
    expect(endpointNodeId('root', 'proc1', 'root')).toBe('proc1')
  })
  it('chooses facing sides', () => {
    expect(pickSides({ x: 0, y: 0, w: 100, h: 50 }, { x: 0, y: 300, w: 100, h: 50 })).toEqual(['bottom', 'top'])
    expect(pickSides({ x: 0, y: 0, w: 100, h: 50 }, { x: 600, y: 10, w: 100, h: 50 })).toEqual(['right', 'left'])
  })
  it('maps every connection of the demo flow to an edge with existing endpoints', async () => {
    const c = demo()
    const root = await c.getFlow('root')
    for (const g of [root, ...(await Promise.all(root.processGroupFlow.flow.processGroups.map((g) => c.getFlow(g.id))))]) {
      const { nodes, edges } = flowToGraph(g)
      const ids = new Set(nodes.map((n) => n.id))
      expect(edges.length).toBe(g.processGroupFlow.flow.connections.length)
      for (const e of edges) {
        expect(ids.has(e.source)).toBe(true)
        expect(ids.has(e.target)).toBe(true)
      }
    }
  })
})

describe('demo NiFi behaves like NiFi', () => {
  it('refuses config changes while running and on stale revisions', async () => {
    const c = demo()
    const ingest = (await c.getFlow('root')).processGroupFlow.flow.processGroups[0]
    const flow = await c.getFlow(ingest.id)
    const p = flow.processGroupFlow.flow.processors.find((x) => x.component.state === 'RUNNING')!
    await expect(c.updateProcessor(p.revision, { id: p.id, config: { properties: { x: 'y' } } })).rejects.toBeInstanceOf(NiFiError)
    const stopped = await c.setProcessorState(p.id, p.revision, 'STOPPED')
    await expect(c.setProcessorState(p.id, p.revision, 'RUNNING')).rejects.toMatchObject({ status: 409 })
    const updated = await c.updateProcessor(stopped.revision, { id: p.id, config: { schedulingPeriod: '5 sec' } })
    expect(updated.component.config.schedulingPeriod).toBe('5 sec')
  })

  it('cannot start an invalid processor until it is fixed', async () => {
    const c = demo()
    const res = await c.search('Upsert into orders')
    const hit = res.processorResults![0]
    let p = await c.getProcessor(hit.id)
    expect(p.component.validationStatus).toBe('INVALID')
    await expect(c.setProcessorState(p.id, p.revision, 'RUNNING')).rejects.toMatchObject({ status: 409 })
    p = await c.updateProcessor(p.revision, {
      id: p.id,
      config: { properties: { 'Database Connection Pooling Service': 'pg-orders' }, autoTerminatedRelationships: ['success', 'failure'] },
    })
    expect(p.component.validationErrors).toBeUndefined()
    p = await c.setProcessorState(p.id, p.revision, 'RUNNING')
    expect(p.component.state).toBe('RUNNING')
  })

  it('search finds processors by property value', async () => {
    const r = await demo().search('orders.v1')
    expect(r.processorResults!.some((x) => x.name === 'Consume orders.v1')).toBe(true)
  })

  it('overview flattening finds queues and stuck processors', async () => {
    const c = demo()
    const { queues, processors } = flattenStatus(await c.getGroupStatus('root', true))
    expect(queues.length).toBeGreaterThan(10)
    expect(queues.every((q) => q.groupId)).toBe(true)
    const att = needsAttention(processors)
    expect(att.map((a) => a.name)).toEqual(expect.arrayContaining(['Upsert into orders table', 'Log invalid orders']))
  })
})

import { isErrorPath } from '../canvas/mapFlow'
import { defaultViewMode } from '../lib/viewMode'

describe('readability helpers', () => {
  it('classifies failure routes', () => {
    expect(isErrorPath(['failure', 'unmatched'])).toBe(true)
    expect(isErrorPath(['Failure', 'No Retry', 'Retry'])).toBe(true)
    expect(isErrorPath(['success', 'failure'])).toBe(false)
    expect(isErrorPath([])).toBe(false)
  })
  it('opens container groups as cards and processor groups as canvas', async () => {
    const c = demo()
    const root = (await c.getFlow('root')).processGroupFlow.flow
    expect(defaultViewMode(root, null)).toBe('cards')
    expect(defaultViewMode(root, 'canvas')).toBe('canvas')
    const ingest = (await c.getFlow(root.processGroups[0].id)).processGroupFlow.flow
    expect(defaultViewMode(ingest, null)).toBe('canvas')
  })
})

import { forecast } from '../lib/capacity'
import { adviseFor } from '../lib/runbook'

describe('capacity forecast', () => {
  const day = 86_400_000
  it('waits for enough history', () => {
    expect(forecast([{ t: 0, used: 1, total: 10 }]).state).toBe('collecting')
  })
  it('projects days until full from a steady trend', () => {
    const s = Array.from({ length: 50 }, (_, i) => ({ t: i * (day / 10), used: 100 + i * 2, total: 1000 }))
    const f = forecast(s)
    expect(f.state).toBe('growing')
    expect(f.perDay).toBeCloseTo(20, 5)
    expect(f.daysToFull).toBeCloseTo((1000 - 198) / 20, 3)
  })
})

describe('runbook', () => {
  it('recognises common NiFi failures', () => {
    expect(adviseFor('Please reduce your request rate. (Status Code: 503, Error Code: SlowDown)')?.id).toBe('throttled')
    expect(adviseFor("'Password' is invalid because Password is required")?.id).toBe('required')
    expect(adviseFor('java.net.ConnectException: Connection refused')?.id).toBe('unreachable')
    expect(adviseFor('all good')).toBeNull()
  })
})
