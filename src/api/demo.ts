// An in-browser simulation of a NiFi 2.x instance. It speaks the same entity shapes as the
// REST API, enforces the same rules the UI has to cope with (revisions, "stop before edit",
// invalid processors cannot start) and makes queues move, so the UI can be tried without a cluster.

import { NiFiError, type NiFiClient, type ParameterChange, type ProcessorPatch } from './client'
import { DemoAdmin, type DemoFlowInfo } from './demoAdmin'
import type { ControllerConfig, ParameterContextEntity, StatusHistory } from './adminTypes'
import type {
  BulletinEntity,
  BulletinLevel,
  ComponentKind,
  ComponentSearchResult,
  ConnectableRef,
  ConnectableType,
  ConnectionEntity,
  ControllerStatus,
  FunnelEntity,
  LabelEntity,
  PortEntity,
  Position,
  ProcessGroupEntity,
  ProcessGroupFlowEntity,
  ProcessGroupStatusSnapshot,
  ProcessorEntity,
  ProcessorStatusSnapshot,
  PropertyDescriptor,
  Revision,
  SearchResults,
} from './types'
import { countAndSize, formatBytes, parseDataSize } from '../lib/format'
import { CATALOG, catalogEntry } from './demoCatalog'
import type { FlowFileContent, FlowFileDetail, FlowFileSummary, ProcessorTypeInfo, ProvenanceEvent } from './opsTypes'

interface Group {
  id: string
  name: string
  parentId: string | null
  position: Position
  revision: Revision
  comments?: string
  processors: ProcessorEntity[]
  inputPorts: PortEntity[]
  outputPorts: PortEntity[]
  connections: ConnectionEntity[]
  funnels: FunnelEntity[]
  labels: LabelEntity[]
  children: string[]
}

interface QueueSim {
  count: number
  avgSize: number
  rate: number // flowfiles/s entering when the source runs
  drain: number // flowfiles/s leaving when the destination runs
  in5m: number
  out5m: number
}

interface ProcSim {
  throughput: number // flowfiles/s while running
  avgSize: number
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
let seq = 0
const uid = (prefix: string) => {
  seq++
  const hex = (seq * 2654435761).toString(16).padStart(8, '0').slice(-8)
  return `${prefix}${hex}-0193-1000-${(seq * 7919).toString(16).padStart(4, '0').slice(-4)}-${(seq * 104729).toString(16).padStart(12, '0').slice(-12)}`
}

function d(name: string, opts: Partial<PropertyDescriptor> = {}): PropertyDescriptor {
  return { name, displayName: opts.displayName ?? name, required: false, sensitive: false, ...opts }
}
function choices(...values: string[]) {
  return values.map((v) => ({ allowableValue: { displayName: v, value: v } }))
}

const ROOT_ID = 'root-0000-0000-0000-000000000000'

export class DemoNiFiClient implements NiFiClient {
  readonly mode = 'demo' as const
  private groups = new Map<string, Group>()
  private queues = new Map<string, QueueSim>()
  private procs = new Map<string, ProcSim>()
  private bulletins: BulletinEntity[] = []
  private bulletinSeq = 1
  private last = Date.now()
  private rng: () => number
  private latency: number

  constructor(opts: { seed?: number; latency?: number } = {}) {
    let s = opts.seed ?? 42
    this.rng = () => {
      s = (s * 1664525 + 1013904223) % 4294967296
      return s / 4294967296
    }
    this.latency = opts.latency ?? 120
    this.build()
    this.admin = new DemoAdmin(() => this.flowInfo(), this.rng)
  }

  private admin: DemoAdmin

  private flowInfo(): DemoFlowInfo {
    const groups = [...this.groups.values()]
    return {
      rootId: ROOT_ID,
      groups: groups.map((g) => ({ id: g.id, name: g.name })),
      processors: groups.flatMap((g) => g.processors.map((p) => ({ id: p.id, name: p.component.name, groupId: g.id, type: p.component.type, properties: p.component.config.properties }))),
    }
  }

  // ---------------------------------------------------------------- building the sample flow

  private group(name: string, parentId: string | null, position: Position, id = uid('')): Group {
    const g: Group = {
      id,
      name,
      parentId,
      position,
      revision: { version: 1 },
      processors: [],
      inputPorts: [],
      outputPorts: [],
      connections: [],
      funnels: [],
      labels: [],
      children: [],
    }
    this.groups.set(id, g)
    if (parentId) this.groups.get(parentId)!.children.push(id)
    return g
  }

  private proc(
    g: Group,
    name: string,
    type: string,
    position: Position,
    descriptors: PropertyDescriptor[],
    values: Record<string, string>,
    rels: string[],
    opts: { state?: 'RUNNING' | 'STOPPED' | 'DISABLED'; autoTerminate?: string[]; throughput?: number; avgSize?: number; period?: string; tasks?: number; comments?: string } = {},
  ): ProcessorEntity {
    const id = uid('')
    const descMap: Record<string, PropertyDescriptor> = {}
    const props: Record<string, string | null> = {}
    for (const ds of descriptors) {
      descMap[ds.name] = ds
      props[ds.name] = values[ds.name] ?? ds.defaultValue ?? null
    }
    const artifact = type.includes('kafka') ? 'nifi-kafka-nar' : type.includes('aws') ? 'nifi-aws-nar' : type.includes('jolt') ? 'nifi-jolt-nar' : 'nifi-standard-nar'
    const p: ProcessorEntity = {
      id,
      revision: { version: 1 },
      position,
      component: {
        id,
        parentGroupId: g.id,
        name,
        type,
        bundle: { group: 'org.apache.nifi', artifact, version: '2.7.0' },
        state: opts.state ?? 'RUNNING',
        relationships: rels.map((r) => ({ name: r, autoTerminate: (opts.autoTerminate ?? []).includes(r) })),
        config: {
          properties: props,
          descriptors: descMap,
          schedulingPeriod: opts.period ?? '0 sec',
          schedulingStrategy: 'TIMER_DRIVEN',
          penaltyDuration: '30 sec',
          yieldDuration: '1 sec',
          bulletinLevel: 'WARN',
          concurrentlySchedulableTaskCount: opts.tasks ?? 1,
          autoTerminatedRelationships: opts.autoTerminate ?? [],
          comments: opts.comments ?? '',
        },
      },
    }
    this.validate(p)
    if (p.component.validationStatus === 'INVALID' && p.component.state === 'RUNNING') p.component.state = 'STOPPED'
    g.processors.push(p)
    this.procs.set(id, { throughput: opts.throughput ?? 30, avgSize: opts.avgSize ?? 2048 })
    return p
  }

  private port(g: Group, kind: 'INPUT_PORT' | 'OUTPUT_PORT', name: string, position: Position, state: 'RUNNING' | 'STOPPED' = 'RUNNING'): PortEntity {
    const id = uid('')
    const p: PortEntity = { id, revision: { version: 1 }, position, portType: kind, component: { id, name, state } }
    ;(kind === 'INPUT_PORT' ? g.inputPorts : g.outputPorts).push(p)
    return p
  }

  private funnel(g: Group, position: Position): FunnelEntity {
    const f: FunnelEntity = { id: uid(''), revision: { version: 1 }, position }
    g.funnels.push(f)
    return f
  }

  private label(g: Group, text: string, position: Position, width: number, height: number, color = '#fff7d6') {
    const id = uid('')
    const l: LabelEntity = {
      id,
      revision: { version: 1 },
      position,
      dimensions: { width, height },
      component: { id, label: text, width, height, style: { 'background-color': color, 'font-size': '13px' } },
    }
    g.labels.push(l)
  }

  private ref(g: Group, e: ProcessorEntity | PortEntity | FunnelEntity, ownerGroup: Group = g): ConnectableRef {
    if ('portType' in e) return { id: e.id, groupId: ownerGroup.id, type: e.portType, name: e.component.name }
    if ('component' in e) return { id: e.id, groupId: ownerGroup.id, type: 'PROCESSOR', name: e.component.name }
    return { id: e.id, groupId: ownerGroup.id, type: 'FUNNEL', name: 'Funnel' }
  }

  private connect(
    g: Group,
    source: ConnectableRef,
    destination: ConnectableRef,
    relationships: string[],
    sim: { count?: number; rate?: number; drain?: number; avgSize?: number; threshold?: number; size?: string; bends?: Position[]; name?: string } = {},
  ) {
    const id = uid('')
    const c: ConnectionEntity = {
      id,
      revision: { version: 1 },
      sourceId: source.id,
      sourceGroupId: source.groupId,
      sourceType: source.type,
      destinationId: destination.id,
      destinationGroupId: destination.groupId,
      destinationType: destination.type,
      bends: sim.bends ?? [],
      component: {
        id,
        name: sim.name ?? '',
        source,
        destination,
        selectedRelationships: relationships,
        backPressureObjectThreshold: sim.threshold ?? 10000,
        backPressureDataSizeThreshold: sim.size ?? '1 GB',
        flowFileExpiration: '0 sec',
        loadBalanceStrategy: 'DO_NOT_LOAD_BALANCE',
      },
    }
    g.connections.push(c)
    this.queues.set(id, {
      count: sim.count ?? 0,
      avgSize: sim.avgSize ?? 2048,
      rate: sim.rate ?? 20,
      drain: sim.drain ?? (sim.rate ?? 20) * 1.15,
      in5m: 0,
      out5m: 0,
    })
    return c
  }

  private build() {
    const root = this.group('NiFi Flow', null, { x: 0, y: 0 }, ROOT_ID)
    const ingest = this.group('Ingest · Kafka orders', root.id, { x: 0, y: 0 })
    const enrich = this.group('Enrich & validate', root.id, { x: 560, y: 0 })
    const deliver = this.group('Deliver · S3 & Postgres', root.id, { x: 1120, y: 0 })
    const archive = this.group('Archive rejected orders', root.id, { x: 560, y: 340 })
    ingest.comments = 'Consumes orders.v1 from the shared Kafka cluster'
    this.label(root, 'Orders pipeline · owner: data-platform · on-call #data-oncall', { x: 0, y: -110 }, 560, 56)

    // Ingest -------------------------------------------------------------------
    const kafka = this.proc(
      ingest,
      'Consume orders.v1',
      'org.apache.nifi.kafka.processors.ConsumeKafka',
      { x: 0, y: 0 },
      [
        d('Kafka Connection Service', { required: true, identifiesControllerService: 'org.apache.nifi.kafka.service.api.KafkaConnectionService', description: 'Provides connections to Kafka brokers' }),
        d('Group ID', { required: true, description: 'Kafka consumer group identifier' }),
        d('Topic Format', { required: true, allowableValues: choices('names', 'pattern'), defaultValue: 'names' }),
        d('Topics', { required: true, description: 'Comma-separated list of topic names', supportsEl: true }),
        d('Processing Strategy', { required: true, allowableValues: choices('FLOW_FILE', 'DEMARCATOR', 'RECORD'), defaultValue: 'FLOW_FILE' }),
        d('Record Reader', { identifiesControllerService: 'org.apache.nifi.serialization.RecordReaderFactory' }),
        d('Record Writer', { identifiesControllerService: 'org.apache.nifi.serialization.RecordSetWriterFactory' }),
        d('auto.offset.reset', { displayName: 'Auto Offset Reset', required: true, allowableValues: choices('earliest', 'latest', 'none'), defaultValue: 'latest' }),
        d('Max Uncommitted Time', { required: true, defaultValue: '1 sec' }),
      ],
      {
        'Kafka Connection Service': 'kafka-prod-brokers',
        'Group ID': 'nifi-orders',
        Topics: 'orders.v1',
        'Processing Strategy': 'RECORD',
        'Record Reader': 'JsonTreeReader',
        'Record Writer': 'JsonRecordSetWriter',
      },
      ['success', 'parse failure'],
      { throughput: 48, avgSize: 3100, tasks: 2, autoTerminate: ['parse failure'] },
    )
    const validate = this.proc(
      ingest,
      'Validate order schema',
      'org.apache.nifi.processors.standard.ValidateRecord',
      { x: 0, y: 260 },
      [
        d('Record Reader', { required: true, identifiesControllerService: 'org.apache.nifi.serialization.RecordReaderFactory' }),
        d('Record Writer', { required: true, identifiesControllerService: 'org.apache.nifi.serialization.RecordSetWriterFactory' }),
        d('Schema Access Strategy', { required: true, allowableValues: choices('reader-schema', 'schema-name-property', 'schema-text-property'), defaultValue: 'reader-schema' }),
        d('Allow Extra Fields', { required: true, allowableValues: choices('true', 'false'), defaultValue: 'true' }),
        d('Strict Type Checking', { required: true, allowableValues: choices('true', 'false'), defaultValue: 'true' }),
      ],
      { 'Record Reader': 'JsonTreeReader', 'Record Writer': 'JsonRecordSetWriter', 'Allow Extra Fields': 'false' },
      ['valid', 'invalid', 'failure'],
      { throughput: 47, tasks: 2 },
    )
    const tag = this.proc(
      ingest,
      'Tag source metadata',
      'org.apache.nifi.processors.attributes.UpdateAttribute',
      { x: 0, y: 520 },
      [d('Store State', { required: true, allowableValues: choices('Do not store state', 'Store state locally'), defaultValue: 'Do not store state' }), d('source.system', { dynamic: true, supportsEl: true }), d('ingest.ts', { dynamic: true, supportsEl: true })],
      { 'source.system': 'kafka/orders.v1', 'ingest.ts': '${now():toNumber()}' },
      ['success'],
      { throughput: 44 },
    )
    const logInvalid = this.proc(
      ingest,
      'Log invalid orders',
      'org.apache.nifi.processors.standard.LogAttribute',
      { x: 480, y: 260 },
      [d('Log Level', { required: true, allowableValues: choices('trace', 'debug', 'info', 'warn', 'error'), defaultValue: 'info' }), d('Log Payload', { required: true, allowableValues: choices('true', 'false'), defaultValue: 'false' })],
      { 'Log Level': 'warn' },
      ['success'],
      { state: 'STOPPED', autoTerminate: ['success'], throughput: 10, comments: 'Stopped during INC-4821 — re-enable after fix' },
    )
    const ingestOut = this.port(ingest, 'OUTPUT_PORT', 'valid orders', { x: 60, y: 780 })
    this.connect(ingest, this.ref(ingest, kafka), this.ref(ingest, validate), ['success'], { count: 120, rate: 48, drain: 60, avgSize: 3100 })
    this.connect(ingest, this.ref(ingest, validate), this.ref(ingest, tag), ['valid'], { count: 40, rate: 44, drain: 55 })
    this.connect(ingest, this.ref(ingest, validate), this.ref(ingest, logInvalid), ['invalid', 'failure'], { count: 6480, rate: 3, drain: 12 })
    this.connect(ingest, this.ref(ingest, tag), this.ref(ingest, ingestOut), ['success'], { count: 12, rate: 44, drain: 60 })

    // Enrich -------------------------------------------------------------------
    const enrichIn = this.port(enrich, 'INPUT_PORT', 'orders in', { x: 60, y: 0 })
    const lookup = this.proc(
      enrich,
      'Customer lookup',
      'org.apache.nifi.processors.standard.LookupRecord',
      { x: 0, y: 220 },
      [
        d('Record Reader', { required: true, identifiesControllerService: 'org.apache.nifi.serialization.RecordReaderFactory' }),
        d('Record Writer', { required: true, identifiesControllerService: 'org.apache.nifi.serialization.RecordSetWriterFactory' }),
        d('Lookup Service', { required: true, identifiesControllerService: 'org.apache.nifi.lookup.LookupService' }),
        d('Result RecordPath', { supportsEl: true }),
        d('Routing Strategy', { required: true, allowableValues: choices('route-to-success', 'route-to-matched-unmatched'), defaultValue: 'route-to-success' }),
        d('key', { dynamic: true, description: 'RecordPath used as lookup key' }),
      ],
      { 'Record Reader': 'JsonTreeReader', 'Record Writer': 'JsonRecordSetWriter', 'Lookup Service': 'customers-redis-cache', 'Result RecordPath': '/customer', 'Routing Strategy': 'route-to-matched-unmatched', key: '/customerId' },
      ['matched', 'unmatched', 'failure'],
      { throughput: 43, tasks: 4 },
    )
    const jolt = this.proc(
      enrich,
      'Normalize to canonical schema',
      'org.apache.nifi.processors.jolt.JoltTransformJSON',
      { x: 0, y: 480 },
      [
        d('Jolt Transform', { displayName: 'Jolt Transformation DSL', required: true, allowableValues: choices('jolt-transform-chain', 'jolt-transform-shift', 'jolt-transform-default'), defaultValue: 'jolt-transform-chain' }),
        d('Jolt Specification', { required: true, supportsEl: true }),
        d('Pretty Print', { required: true, allowableValues: choices('true', 'false'), defaultValue: 'false' }),
      ],
      { 'Jolt Specification': '[{"operation":"shift","spec":{"orderId":"id","customer":"customer","items":"lines"}}]' },
      ['success', 'failure'],
      { throughput: 41, autoTerminate: ['failure'], tasks: 2 },
    )
    const enriched = this.port(enrich, 'OUTPUT_PORT', 'enriched', { x: 60, y: 740 })
    const rejected = this.port(enrich, 'OUTPUT_PORT', 'rejected', { x: 520, y: 480 })
    this.connect(enrich, this.ref(enrich, enrichIn), this.ref(enrich, lookup), [], { count: 85, rate: 44, drain: 50 })
    this.connect(enrich, this.ref(enrich, lookup), this.ref(enrich, jolt), ['matched'], { count: 210, rate: 41, drain: 48 })
    this.connect(enrich, this.ref(enrich, lookup), this.ref(enrich, rejected), ['unmatched', 'failure'], { count: 0, rate: 2, drain: 10 })
    this.connect(enrich, this.ref(enrich, jolt), this.ref(enrich, enriched), ['success'], { count: 3, rate: 41, drain: 60 })

    // Deliver ------------------------------------------------------------------
    const deliverIn = this.port(deliver, 'INPUT_PORT', 'to deliver', { x: 280, y: 0 })
    const fan = this.funnel(deliver, { x: 330, y: 200 })
    const s3 = this.proc(
      deliver,
      'Write to S3 data lake',
      'org.apache.nifi.processors.aws.s3.PutS3Object',
      { x: 0, y: 380 },
      [
        d('Bucket', { required: true, supportsEl: true }),
        d('Object Key', { required: true, supportsEl: true, defaultValue: '${filename}' }),
        d('Region', { required: true, allowableValues: choices('us-east-1', 'eu-central-1', 'eu-west-1'), defaultValue: 'us-west-2' }),
        d('AWS Credentials Provider service', { displayName: 'AWS Credentials Provider Service', required: true, identifiesControllerService: 'org.apache.nifi.processors.aws.credentials.provider.AwsCredentialsProviderService' }),
        d('Storage Class', { required: true, allowableValues: choices('Standard', 'IntelligentTiering', 'StandardIA'), defaultValue: 'Standard' }),
        d('Multipart Threshold', { required: true, defaultValue: '5 GB' }),
      ],
      { Bucket: 'acme-datalake-raw', 'Object Key': 'orders/${now():format("yyyy/MM/dd")}/${uuid}.json', Region: 'eu-central-1', 'AWS Credentials Provider service': 'aws-irsa-credentials' },
      ['success', 'failure'],
      { throughput: 30, autoTerminate: ['success'], tasks: 4 },
    )
    const pg = this.proc(
      deliver,
      'Upsert into orders table',
      'org.apache.nifi.processors.standard.PutDatabaseRecord',
      { x: 520, y: 380 },
      [
        d('Record Reader', { required: true, identifiesControllerService: 'org.apache.nifi.serialization.RecordReaderFactory' }),
        d('Database Type', { required: true, allowableValues: choices('Generic', 'PostgreSQL', 'MySQL', 'Oracle'), defaultValue: 'Generic' }),
        d('Statement Type', { required: true, allowableValues: choices('INSERT', 'UPDATE', 'UPSERT', 'DELETE'), defaultValue: 'INSERT' }),
        d('Database Connection Pooling Service', { required: true, identifiesControllerService: 'org.apache.nifi.dbcp.DBCPService', description: 'The Controller Service used to obtain a connection to the database' }),
        d('Table Name', { required: true, supportsEl: true }),
        d('Update Keys', { supportsEl: true }),
      ],
      { 'Record Reader': 'JsonTreeReader', 'Database Type': 'PostgreSQL', 'Statement Type': 'UPSERT', 'Table Name': 'orders', 'Update Keys': 'id' },
      ['success', 'failure', 'retry'],
      { throughput: 35, autoTerminate: ['success'], tasks: 2 },
    )
    this.connect(deliver, this.ref(deliver, deliverIn), this.ref(deliver, fan), [], { count: 0, rate: 41, drain: 80 })
    this.connect(deliver, this.ref(deliver, fan), this.ref(deliver, s3), [], { count: 2950, rate: 41, drain: 38, avgSize: 4096 })
    this.connect(deliver, this.ref(deliver, fan), this.ref(deliver, pg), [], { count: 8930, rate: 41, drain: 50, avgSize: 4096 })
    this.connect(deliver, this.ref(deliver, s3), this.ref(deliver, s3), ['failure'], { count: 37, rate: 1.5, drain: 1.6, name: 'retry' })
    this.connect(deliver, this.ref(deliver, pg), this.ref(deliver, pg), ['retry'], { count: 0, rate: 0.5, drain: 1 })

    // Archive (stopped) ---------------------------------------------------------
    const archIn = this.port(archive, 'INPUT_PORT', 'rejects', { x: 60, y: 0 }, 'STOPPED')
    const putFile = this.proc(
      archive,
      'Write rejects to NFS',
      'org.apache.nifi.processors.standard.PutFile',
      { x: 0, y: 220 },
      [
        d('Directory', { required: true, supportsEl: true }),
        d('Conflict Resolution Strategy', { required: true, allowableValues: choices('replace', 'ignore', 'fail'), defaultValue: 'fail' }),
        d('Create Missing Directories', { required: true, allowableValues: choices('true', 'false'), defaultValue: 'true' }),
      ],
      { Directory: '/mnt/nfs/rejected-orders/${now():format("yyyy-MM-dd")}' },
      ['success', 'failure'],
      { state: 'STOPPED', autoTerminate: ['success', 'failure'], throughput: 15 },
    )
    this.connect(archive, this.ref(archive, archIn), this.ref(archive, putFile), [], { count: 0, rate: 2, drain: 15 })

    // Metrics group: a long chain where every step routes failures to one logger,
    // laid out the way NiFi users typically stack processors (128px boxes, ~150px apart).
    const metrics = this.group('Carrier metrics · Prometheus', root.id, { x: 1120, y: 340 })
    metrics.comments = 'Polls carrier API every few minutes and pushes points to Prometheus'
    const gen = (name: string, x: number, period: string) =>
      this.proc(metrics, name, 'org.apache.nifi.processors.standard.GenerateFlowFile', { x, y: 0 }, [d('File Size', { required: true, defaultValue: '0B' }), d('Batch Size', { required: true, defaultValue: '1' })], {}, ['success'], { period, throughput: 0.01, avgSize: 190 })
    const t1 = gen('Trigger (160 sec)', -500, '160 sec')
    const t2 = gen('Trigger (320 sec)', 0, '320 sec')
    const t3 = gen('Trigger (480 sec)', 500, '480 sec')
    const chain: [string, string, string[], string[]][] = [
      ['Run attributes', 'org.apache.nifi.processors.attributes.UpdateAttribute', ['success'], []],
      ['Query to attribute', 'org.apache.nifi.processors.standard.EvaluateJsonPath', ['matched', 'unmatched', 'failure'], ['unmatched', 'failure']],
      ['Prometheus query (hocmon)', 'org.apache.nifi.processors.standard.InvokeHTTP', ['Response', 'Original', 'Failure', 'No Retry', 'Retry'], ['Failure', 'No Retry', 'Retry']],
      ['One FlowFile per carrier', 'org.apache.nifi.processors.standard.SplitJson', ['split', 'original', 'failure'], ['failure']],
      ['Carrier to attribute', 'org.apache.nifi.processors.standard.EvaluateJsonPath', ['matched', 'unmatched', 'failure'], ['unmatched', 'failure']],
      ['Points to attribute', 'org.apache.nifi.processors.standard.EvaluateJsonPath', ['matched', 'unmatched', 'failure'], ['unmatched']],
      ['Carrier to type', 'org.apache.nifi.processors.attributes.UpdateAttribute', ['success'], []],
      ['Push to Pushgateway', 'org.apache.nifi.processors.standard.InvokeHTTP', ['Response', 'Original', 'Failure', 'No Retry', 'Retry'], ['Failure', 'No Retry']],
    ]
    const logFailure = this.proc(metrics, 'Log failure', 'org.apache.nifi.processors.standard.LogAttribute', { x: 600, y: 453 }, [d('Log Level', { required: true, allowableValues: choices('info', 'warn', 'error'), defaultValue: 'info' })], { 'Log Level': 'error' }, ['success'], { autoTerminate: ['success'], throughput: 0.5 })
    let prev: ProcessorEntity | null = null
    let prevRel = 'success'
    chain.forEach(([name, type, rels, toLog], i) => {
      const terminate = rels.filter((r) => !toLog.includes(r) && r !== rels[0])
      if (i === chain.length - 1) terminate.push(rels[0])
      const p = this.proc(metrics, name, type, { x: 0, y: 151 * (i + 1) }, [d('Note', { dynamic: true })], {}, rels, { autoTerminate: terminate, throughput: 0.05 })
      if (prev) this.connect(metrics, this.ref(metrics, prev), this.ref(metrics, p), [prevRel], { count: 0, rate: 0.05, drain: 1 })
      else for (const t of [t1, t2, t3]) this.connect(metrics, this.ref(metrics, t), this.ref(metrics, p), ['success'], { count: 0, rate: 0.01, drain: 1 })
      if (toLog.length) this.connect(metrics, this.ref(metrics, p), this.ref(metrics, logFailure), toLog, { count: i === 2 ? 3 : 0, rate: i === 2 ? 0.02 : 0, drain: 0.5 })
      prev = p
      prevRel = rels[0] === 'Response' ? 'Response' : rels[0]
    })

    const cdc = this.group('CDC · customers', root.id, { x: 0, y: 680 })
    cdc.comments = 'Debezium change events from the CRM database'
    const cdcIn = this.proc(cdc, 'Consume crm.customers', 'org.apache.nifi.kafka.processors.ConsumeKafka', { x: 0, y: 0 }, [d('Topics', { required: true })], { Topics: 'crm.public.customers' }, ['success'], { throughput: 6 })
    const cdcPut = this.proc(cdc, 'Upsert customers', 'org.apache.nifi.processors.standard.PutDatabaseRecord', { x: 0, y: 200 }, [d('Table Name', { required: true })], { 'Table Name': 'customers' }, ['success', 'failure'], { autoTerminate: ['success', 'failure'], throughput: 6 })
    this.connect(cdc, this.ref(cdc, cdcIn), this.ref(cdc, cdcPut), ['success'], { count: 14, rate: 6, drain: 8 })

    const house = this.group('Housekeeping', root.id, { x: 560, y: 680 })
    house.comments = 'Nightly cleanup of temp buckets — runs 02:00'
    this.proc(house, 'Purge temp objects', 'org.apache.nifi.processors.aws.s3.DeleteS3Object', { x: 0, y: 0 }, [d('Bucket', { required: true })], { Bucket: 'acme-tmp' }, ['success', 'failure'], { state: 'STOPPED', autoTerminate: ['success', 'failure'] })

    // Root connections between groups ------------------------------------------
    this.connect(root, this.ref(root, ingestOut, ingest), this.ref(root, enrichIn, enrich), [], { count: 150, rate: 44, drain: 50 })
    this.connect(root, this.ref(root, enriched, enrich), this.ref(root, deliverIn, deliver), [], { count: 64, rate: 41, drain: 50 })
    this.connect(root, this.ref(root, rejected, enrich), this.ref(root, archIn, archive), [], { count: 4120, rate: 2, drain: 15, threshold: 5000 })

    this.addBulletin(s3, 'ERROR', 'Failed to put StandardFlowFileRecord[uuid=7c1e…] to Amazon S3: Please reduce your request rate. (Service: S3, Status Code: 503, Error Code: SlowDown); routing to failure')
    this.addBulletin(validate, 'WARNING', 'Record at index 12 is invalid: field "currency" — value "TRYY" is not a valid ISO 4217 code')
    this.addBulletin(s3, 'ERROR', 'Failed to put StandardFlowFileRecord[uuid=92aa…] to Amazon S3: Read timed out; routing to failure')
    for (let i = 0; i < 30; i++) this.tick(10)
  }

  // ---------------------------------------------------------------- simulation

  private allGroups() {
    return [...this.groups.values()]
  }

  private findProcessor(id: string): [ProcessorEntity, Group] {
    for (const g of this.groups.values()) {
      const p = g.processors.find((x) => x.id === id)
      if (p) return [p, g]
    }
    throw new NiFiError(404, `Unable to find processor with id '${id}'.`)
  }

  private findPort(id: string): PortEntity | undefined {
    for (const g of this.groups.values()) {
      const p = g.inputPorts.find((x) => x.id === id) ?? g.outputPorts.find((x) => x.id === id)
      if (p) return p
    }
    return undefined
  }

  private isRunning(id: string, type: ConnectableType): boolean {
    if (type === 'FUNNEL') return true
    if (type === 'PROCESSOR') {
      const [p] = this.findProcessor(id)
      return p.component.state === 'RUNNING'
    }
    const port = this.findPort(id)
    return port ? port.component.state === 'RUNNING' : true
  }

  private tick(fixedDt?: number) {
    const now = Date.now()
    const dt = fixedDt ?? Math.min(30, (now - this.last) / 1000)
    this.last = now
    if (dt <= 0) return
    for (const g of this.groups.values()) {
      for (const c of g.connections) {
        const q = this.queues.get(c.id)!
        const threshold = c.component?.backPressureObjectThreshold ?? 10000
        const srcOn = this.isRunning(c.sourceId, c.sourceType) && q.count < threshold
        const dstOn = this.isRunning(c.destinationId, c.destinationType)
        const jitter = 0.75 + this.rng() * 0.5
        const inflow = srcOn ? q.rate * jitter * dt : 0
        const outflow = dstOn ? Math.min(q.count + inflow, q.drain * (0.8 + this.rng() * 0.4) * dt) : 0
        q.count = Math.max(0, Math.min(threshold * 1.02, q.count + inflow - outflow))
        // exponential moving 5-minute window
        const w = Math.min(1, dt / 300)
        q.in5m = q.in5m * (1 - w) + inflow * (300 / Math.max(dt, 1e-9)) * w
        q.out5m = q.out5m * (1 - w) + outflow * (300 / Math.max(dt, 1e-9)) * w
      }
    }
    // Errors keep coming while S3 is overloaded
    for (const g of this.groups.values())
      for (const p of g.processors) {
        if (p.component.state !== 'RUNNING') continue
        if (p.component.type.endsWith('PutS3Object') && this.rng() < dt / 20)
          this.addBulletin(p, 'ERROR', `Failed to put StandardFlowFileRecord[uuid=${uid('').slice(0, 8)}…] to Amazon S3: Please reduce your request rate. (Status Code: 503, Error Code: SlowDown); routing to failure`)
        if (p.component.type.endsWith('ValidateRecord') && this.rng() < dt / 45)
          this.addBulletin(p, 'WARNING', `Record at index ${Math.floor(this.rng() * 400)} is invalid: field "amount" expected DOUBLE but was STRING`)
      }
  }

  private addBulletin(p: ProcessorEntity, level: BulletinLevel, message: string) {
    const id = this.bulletinSeq++
    const ts = new Date().toISOString()
    this.bulletins.push({
      id,
      groupId: p.component.parentGroupId,
      sourceId: p.id,
      timestamp: ts,
      canRead: true,
      bulletin: { id, category: 'Log Message', groupId: p.component.parentGroupId, sourceId: p.id, sourceName: p.component.name, sourceType: 'PROCESSOR', level, message, timestamp: ts },
    })
    if (this.bulletins.length > 300) this.bulletins.splice(0, this.bulletins.length - 300)
    this.admin?.logBulletin(level, p.component.type, p.id, message)
  }

  private validate(p: ProcessorEntity) {
    const errors: string[] = []
    const { properties, descriptors } = p.component.config
    for (const ds of Object.values(descriptors)) {
      const v = properties[ds.name]
      if (ds.required && (v === null || v === undefined || v === '') && !ds.defaultValue)
        errors.push(`'${ds.displayName}' is invalid because ${ds.displayName} is required`)
    }
    for (const r of p.component.relationships ?? []) {
      if (r.autoTerminate) continue
      const connected = this.allGroups().some((g) => g.connections.some((c) => c.sourceId === p.id && c.component?.selectedRelationships?.includes(r.name)))
      if (!connected && this.groups.size > 0 && this.built) errors.push(`'Relationship ${r.name}' is invalid because Relationship '${r.name}' is not connected to any component and is not auto-terminated`)
    }
    p.component.validationErrors = errors.length ? errors : undefined
    p.component.validationStatus = errors.length ? 'INVALID' : 'VALID'
  }
  private built = false

  private procStatus(p: ProcessorEntity): ProcessorStatusSnapshot {
    const incoming = this.allGroups().flatMap((g) => g.connections.filter((c) => c.destinationId === p.id))
    const outgoing = this.allGroups().flatMap((g) => g.connections.filter((c) => c.sourceId === p.id))
    const sim = this.procs.get(p.id)!
    const running = p.component.state === 'RUNNING'
    const fin = incoming.reduce((s, c) => s + this.queues.get(c.id)!.out5m, 0)
    let fout = outgoing.reduce((s, c) => s + this.queues.get(c.id)!.in5m, 0)
    if (running && !outgoing.length) fout = fin // all auto-terminated
    const bin = fin * sim.avgSize
    const bout = fout * sim.avgSize
    const taskCount = running ? Math.round((Math.max(fin, fout) || sim.throughput * 300) / 10) : 0
    const status = p.component.validationStatus === 'INVALID' ? 'Invalid' : p.component.state === 'RUNNING' ? 'Running' : p.component.state === 'DISABLED' ? 'Disabled' : 'Stopped'
    return {
      id: p.id,
      groupId: p.component.parentGroupId,
      name: p.component.name,
      type: p.component.type.split('.').pop(),
      runStatus: status,
      flowFilesIn: Math.round(fin),
      bytesIn: Math.round(bin),
      input: countAndSize(fin, bin),
      flowFilesOut: Math.round(fout),
      bytesOut: Math.round(bout),
      output: countAndSize(fout, bout),
      bytesRead: Math.round(bin),
      bytesWritten: Math.round(bout),
      read: countAndSize(0, bin).replace(/^0 \((.*)\)$/, '$1'),
      written: countAndSize(0, bout).replace(/^0 \((.*)\)$/, '$1'),
      taskCount,
      tasks: `${taskCount.toLocaleString('en-US')}`,
      tasksDuration: running ? `00:00:${String(10 + Math.floor(this.rng() * 40)).padStart(2, '0')}.${String(Math.floor(this.rng() * 999)).padStart(3, '0')}` : '00:00:00.000',
      activeThreadCount: running ? Math.floor(this.rng() * (p.component.config.concurrentlySchedulableTaskCount + 1)) : 0,
    }
  }

  private connStatus(c: ConnectionEntity, g: Group) {
    const q = this.queues.get(c.id)!
    const bytes = q.count * q.avgSize
    const thrCount = c.component?.backPressureObjectThreshold ?? 10000
    const thrBytes = parseDataSize(c.component?.backPressureDataSizeThreshold) || 1024 ** 3
    return {
      id: c.id,
      groupId: g.id,
      name: c.component?.name || (c.component?.selectedRelationships ?? []).join(', '),
      sourceId: c.sourceId,
      sourceName: c.component?.source.name,
      destinationId: c.destinationId,
      destinationName: c.component?.destination.name,
      flowFilesIn: Math.round(q.in5m),
      bytesIn: Math.round(q.in5m * q.avgSize),
      input: countAndSize(q.in5m, q.in5m * q.avgSize),
      flowFilesOut: Math.round(q.out5m),
      bytesOut: Math.round(q.out5m * q.avgSize),
      output: countAndSize(q.out5m, q.out5m * q.avgSize),
      flowFilesQueued: Math.round(q.count),
      bytesQueued: Math.round(bytes),
      queued: countAndSize(q.count, bytes),
      percentUseCount: Math.min(100, Math.round((q.count / thrCount) * 100)),
      percentUseBytes: Math.min(100, Math.round((bytes / thrBytes) * 100)),
    }
  }

  private descendants(id: string): Group[] {
    const g = this.groups.get(id)!
    return [g, ...g.children.flatMap((c) => this.descendants(c))]
  }

  private groupEntity(g: Group): ProcessGroupEntity {
    const all = this.descendants(g.id)
    const components = all.flatMap((x) => [...x.processors.map((p) => ({ state: p.component.state, invalid: p.component.validationStatus === 'INVALID' })), ...[...x.inputPorts, ...x.outputPorts].map((p) => ({ state: p.component.state, invalid: false }))])
    const agg = this.groupAggregate(g)
    return {
      id: g.id,
      revision: clone(g.revision),
      position: clone(g.position),
      component: { id: g.id, name: g.name, comments: g.comments, parentGroupId: g.parentId ?? undefined },
      runningCount: components.filter((c) => c.state === 'RUNNING' && !c.invalid).length,
      stoppedCount: components.filter((c) => c.state === 'STOPPED' && !c.invalid).length,
      invalidCount: components.filter((c) => c.invalid).length,
      disabledCount: components.filter((c) => c.state === 'DISABLED').length,
      inputPortCount: g.inputPorts.length,
      outputPortCount: g.outputPorts.length,
      status: { aggregateSnapshot: agg },
    }
  }

  private groupAggregate(g: Group) {
    const all = this.descendants(g.id)
    let count = 0
    let bytes = 0
    for (const x of all)
      for (const c of x.connections) {
        const q = this.queues.get(c.id)!
        count += q.count
        bytes += q.count * q.avgSize
      }
    const flowIn = (ports: PortEntity[]) =>
      this.allGroups()
        .flatMap((x) => x.connections)
        .filter((c) => ports.some((p) => p.id === c.destinationId))
        .reduce((s, c) => s + this.queues.get(c.id)!.out5m, 0)
    const flowOut = (ports: PortEntity[]) =>
      this.allGroups()
        .flatMap((x) => x.connections)
        .filter((c) => ports.some((p) => p.id === c.sourceId))
        .reduce((s, c) => s + this.queues.get(c.id)!.out5m, 0)
    const fin = flowIn(g.inputPorts)
    const fout = flowOut(g.outputPorts)
    return {
      id: g.id,
      name: g.name,
      flowFilesQueued: Math.round(count),
      bytesQueued: Math.round(bytes),
      queued: countAndSize(count, bytes),
      input: countAndSize(fin, fin * 3000),
      output: countAndSize(fout, fout * 3000),
      activeThreadCount: all.flatMap((x) => x.processors).filter((p) => p.component.state === 'RUNNING').length,
    }
  }

  // ---------------------------------------------------------------- NiFiClient

  private async io<T>(fn: () => T): Promise<T> {
    await sleep(this.latency * (0.5 + this.rng()))
    this.built = true
    this.tick()
    return fn()
  }

  async checkSession() {
    return true
  }
  async login() {}
  async logout() {}
  async about() {
    return { title: 'Apache NiFi', version: '2.7.0 (demo)' }
  }
  async currentUser() {
    return 'demo-admin'
  }

  getFlow(groupId: string) {
    return this.io<ProcessGroupFlowEntity>(() => {
      const id = groupId === 'root' ? ROOT_ID : groupId
      const g = this.groups.get(id)
      if (!g) throw new NiFiError(404, `Unable to find process group with id '${groupId}'.`)
      const crumb = (x: Group): ProcessGroupFlowEntity['processGroupFlow']['breadcrumb'] => ({
        id: x.id,
        breadcrumb: { id: x.id, name: x.name },
        parentBreadcrumb: x.parentId ? crumb(this.groups.get(x.parentId)!) : undefined,
      })
      const bulletinsFor = (sourceId: string) => this.bulletins.filter((b) => b.sourceId === sourceId).slice(-5)
      return {
        processGroupFlow: {
          id: g.id,
          parentGroupId: g.parentId,
          breadcrumb: crumb(g),
          lastRefreshed: new Date().toLocaleTimeString(),
          flow: {
            processGroups: g.children.map((c) => {
              const e = this.groupEntity(this.groups.get(c)!)
              const ids = new Set(this.descendants(c).flatMap((x) => x.processors.map((p) => p.id)))
              e.bulletins = clone(this.bulletins.filter((b) => b.sourceId && ids.has(b.sourceId)).slice(-5))
              return e
            }),
            remoteProcessGroups: [],
            processors: g.processors.map((p) => ({ ...clone(p), bulletins: clone(bulletinsFor(p.id)), status: { runStatus: this.procStatus(p).runStatus, aggregateSnapshot: this.procStatus(p) } })),
            inputPorts: clone(g.inputPorts),
            outputPorts: clone(g.outputPorts),
            connections: g.connections.map((c) => ({ ...clone(c), status: { aggregateSnapshot: this.connStatus(c, g) } })),
            labels: clone(g.labels),
            funnels: clone(g.funnels),
          },
        },
      }
    })
  }

  getControllerStatus() {
    return this.io<ControllerStatus>(() => {
      const root = this.groupEntity(this.groups.get(ROOT_ID)!)
      const agg = root.status!.aggregateSnapshot
      return {
        activeThreadCount: agg.activeThreadCount ?? 0,
        queued: agg.queued,
        flowFilesQueued: agg.flowFilesQueued,
        bytesQueued: agg.bytesQueued,
        runningCount: root.runningCount,
        stoppedCount: root.stoppedCount,
        invalidCount: root.invalidCount,
        disabledCount: root.disabledCount,
      }
    })
  }

  getGroupStatus(groupId: string, recursive: boolean) {
    return this.io<ProcessGroupStatusSnapshot>(() => {
      const id = groupId === 'root' ? ROOT_ID : groupId
      const build = (g: Group): ProcessGroupStatusSnapshot => ({
        ...this.groupAggregate(g),
        id: g.id,
        name: g.name,
        connectionStatusSnapshots: g.connections.map((c) => ({ id: c.id, connectionStatusSnapshot: this.connStatus(c, g) })),
        processorStatusSnapshots: g.processors.map((p) => ({ id: p.id, processorStatusSnapshot: this.procStatus(p) })),
        processGroupStatusSnapshots: recursive ? g.children.map((c) => ({ id: c, processGroupStatusSnapshot: build(this.groups.get(c)!) })) : [],
      })
      return build(this.groups.get(id)!)
    })
  }

  getBulletins(limit = 200) {
    return this.io(() => clone(this.bulletins.slice(-limit)))
  }

  search(query: string) {
    return this.io<SearchResults>(() => {
      const q = query.trim().toLowerCase()
      const res: SearchResults = { processorResults: [], processGroupResults: [], connectionResults: [], inputPortResults: [], outputPortResults: [] }
      if (!q) return res
      const hit = (label: string, value: string | null | undefined) => (value && value.toLowerCase().includes(q) ? [`${label}: ${value}`] : [])
      for (const g of this.groups.values()) {
        const parent = g.parentId ? { id: g.parentId, name: this.groups.get(g.parentId)!.name } : undefined
        const gm = [...hit('Name', g.name), ...hit('Id', g.id), ...hit('Comments', g.comments)]
        if (gm.length && g.parentId) res.processGroupResults!.push({ id: g.id, groupId: g.parentId, name: g.name, matches: gm, parentGroup: parent })
        const here = { id: g.id, name: g.name }
        for (const p of g.processors) {
          const m = [
            ...hit('Name', p.component.name),
            ...hit('Type', p.component.type.split('.').pop()),
            ...hit('Id', p.id),
            ...hit('Comments', p.component.config.comments),
            ...Object.entries(p.component.config.properties).flatMap(([k, v]) => [...hit('Property name', k), ...hit(`Property value (${k})`, v)]),
          ]
          if (m.length) res.processorResults!.push({ id: p.id, groupId: g.id, name: p.component.name, matches: m, parentGroup: here })
        }
        for (const [list, out] of [
          [g.inputPorts, res.inputPortResults!],
          [g.outputPorts, res.outputPortResults!],
        ] as const) {
          for (const p of list) {
            const m = [...hit('Name', p.component.name), ...hit('Id', p.id)]
            if (m.length) out.push({ id: p.id, groupId: g.id, name: p.component.name, matches: m, parentGroup: here })
          }
        }
        for (const c of g.connections) {
          const name = c.component?.name || (c.component?.selectedRelationships ?? []).join(', ')
          const m = [...hit('Name', c.component?.name), ...hit('Relationship', (c.component?.selectedRelationships ?? []).join(', ')), ...hit('Id', c.id)]
          if (m.length) res.connectionResults!.push({ id: c.id, groupId: g.id, name: name || `${c.component?.source.name} → ${c.component?.destination.name}`, matches: m, parentGroup: here })
        }
      }
      return res as SearchResults & Record<string, ComponentSearchResult[]>
    })
  }

  getProcessor(id: string) {
    return this.io<ProcessorEntity>(() => {
      const [p] = this.findProcessor(id)
      return { ...clone(p), status: { runStatus: this.procStatus(p).runStatus, aggregateSnapshot: this.procStatus(p) } }
    })
  }

  private checkRevision(current: Revision, given: Revision, what: string) {
    if (current.version !== given.version)
      throw new NiFiError(409, `Error: ${what} is not the most up-to-date revision. This component appears to have been modified`)
  }

  updateProcessor(revision: Revision, patch: ProcessorPatch) {
    return this.io(() => {
      const [p] = this.findProcessor(patch.id)
      this.checkRevision(p.revision, revision, `[${revision.version}, ${patch.id}]`)
      if (patch.config && p.component.state === 'RUNNING')
        throw new NiFiError(409, `${p.component.name}[id=${p.id}] is not in a valid state for this operation: processor must be stopped before its configuration can change.`)
      if (patch.name !== undefined) p.component.name = patch.name
      if (patch.config) {
        const { properties, ...rest } = patch.config
        if (properties)
          for (const [k, v] of Object.entries(properties)) {
            if (!p.component.config.descriptors[k]) p.component.config.descriptors[k] = d(k, { dynamic: true })
            p.component.config.properties[k] = v ?? p.component.config.descriptors[k].defaultValue ?? null
          }
        Object.assign(p.component.config, rest)
        if (rest.autoTerminatedRelationships)
          for (const r of p.component.relationships ?? []) r.autoTerminate = rest.autoTerminatedRelationships.includes(r.name)
      }
      p.revision = { version: p.revision.version + 1, clientId: revision.clientId }
      this.validate(p)
      return clone(p)
    })
  }

  setProcessorState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED' | 'DISABLED') {
    return this.io(() => {
      const [p] = this.findProcessor(id)
      this.checkRevision(p.revision, revision, `[${revision.version}, ${id}]`)
      this.validate(p)
      if (state === 'RUNNING' && p.component.validationStatus === 'INVALID')
        throw new NiFiError(409, `${p.component.name}[id=${id}] cannot be started because it is not valid: ${p.component.validationErrors?.[0] ?? ''}`)
      if (state === 'DISABLED' && p.component.state === 'RUNNING') throw new NiFiError(409, `${p.component.name} is running and cannot be disabled`)
      p.component.state = state
      p.revision = { version: p.revision.version + 1 }
      return clone(p)
    })
  }

  setGroupState(groupId: string, state: 'RUNNING' | 'STOPPED') {
    return this.io(() => {
      const id = groupId === 'root' ? ROOT_ID : groupId
      for (const g of this.descendants(id)) {
        for (const p of g.processors) {
          this.validate(p)
          if (p.component.state === 'DISABLED') continue
          if (state === 'RUNNING' && p.component.validationStatus === 'INVALID') continue
          if (p.component.state !== state) {
            p.component.state = state
            p.revision = { version: p.revision.version + 1 }
          }
        }
        for (const port of [...g.inputPorts, ...g.outputPorts]) port.component.state = state
      }
    })
  }

  moveComponent(kind: ComponentKind, id: string, revision: Revision, position: Position) {
    return this.io(() => {
      for (const g of this.groups.values()) {
        if (kind === 'group' && g.id === id) {
          this.checkRevision(g.revision, revision, id)
          g.position = position
          g.revision = { version: g.revision.version + 1 }
          return
        }
        const lists: { id: string; revision: Revision; position: Position }[][] = [g.processors, g.inputPorts, g.outputPorts, g.funnels, g.labels]
        for (const list of lists) {
          const e = list.find((x) => x.id === id)
          if (e) {
            this.checkRevision(e.revision, revision, id)
            e.position = position
            e.revision = { version: e.revision.version + 1 }
            return
          }
        }
      }
      throw new NiFiError(404, `Unable to find component with id '${id}'.`)
    })
  }

  // ---------------------------------------------------------------- administration & logs

  getSystemDiagnostics() {
    return this.io(() => {
      const threads = this.allGroups().flatMap((g) => g.processors).filter((p) => p.component.state === 'RUNNING').length
      return this.admin.systemDiagnostics(threads)
    })
  }
  getClusterNodes() {
    return this.io(() => this.admin.clusterNodes())
  }
  getControllerConfig() {
    return this.io(() => this.admin.controllerConfig())
  }
  updateControllerConfig(revision: Revision, config: ControllerConfig) {
    return this.io(() => this.admin.updateControllerConfig(revision, config))
  }
  getControllerServices() {
    return this.io(() => this.admin.controllerServices())
  }
  getControllerService(id: string) {
    return this.io(() => clone(this.admin.controllerService(id)))
  }
  setControllerServiceState(id: string, revision: Revision, state: 'ENABLED' | 'DISABLED') {
    return this.io(() => this.admin.setServiceState(id, revision, state))
  }
  getParameterContexts() {
    return this.io(() => this.admin.parameterContexts())
  }
  async updateParameters(ctx: ParameterContextEntity, changes: ParameterChange[], onProgress?: (pct: number, step: string) => void) {
    const steps = ['Stopping affected processors', 'Disabling affected controller services', 'Updating parameter context', 'Re-enabling controller services', 'Restarting affected processors']
    for (let i = 0; i < steps.length; i++) {
      onProgress?.(Math.round((i / steps.length) * 100), steps[i])
      await sleep(this.latency * 2)
    }
    return this.io(() => this.admin.updateParameters(ctx.id, ctx.revision, changes))
  }
  getReportingTasks() {
    return this.io(() => this.admin.reportingTasks())
  }
  setReportingTaskState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED') {
    return this.io(() => this.admin.setTaskState(id, revision, state))
  }
  getRegistryClients() {
    return this.io(() => this.admin.registryClients())
  }
  getTenants() {
    return this.io(() => this.admin.tenants())
  }
  getLogSource() {
    return this.io(() => this.admin.getLogSource())
  }
  tailLog(file: string, lines: number) {
    return this.io(() => this.admin.tailLog(file, lines))
  }
  streamLog(file: string, onLines: (lines: string[]) => void) {
    return this.admin.streamLog(file, onLines)
  }

  // ---------------------------------------------------------------- status history
  private history: StatusHistory['aggregateSnapshots'] | null = null

  getGroupStatusHistory(groupId: string) {
    return this.io<StatusHistory>(() => {
      const id = groupId === 'root' ? ROOT_ID : groupId
      const g = this.groups.get(id)
      if (!g) throw new NiFiError(404, `Unable to find process group '${groupId}'.`)
      const agg = this.groupAggregate(g)
      const share = id === ROOT_ID ? 1 : 0.2 + (g.name.length % 5) * 0.08
      // 24h of 1-minute samples: daily rhythm (busy daytime, quiet night) plus noise and an incident hump
      const now = Math.floor(Date.now() / 60000) * 60000
      if (!this.history) {
        const pts: StatusHistory['aggregateSnapshots'] = []
        const base = Math.max(5000, agg.flowFilesQueued)
        for (let i = 1439; i >= 0; i--) {
          const t = now - i * 60000
          const hour = new Date(t).getHours() + new Date(t).getMinutes() / 60
          const day = 0.35 + 0.65 * Math.max(0, Math.sin(((hour - 6) / 24) * Math.PI * 2) * 0.5 + 0.5)
          // an S3 slowdown 3–4.5 hours ago: output drops, the backlog builds up, then drains
          const incident = i > 180 && i < 260
          const input = 12000 * day * (0.9 + this.rng() * 0.2)
          const output = input * (incident ? 0.45 : 1) * (0.95 + this.rng() * 0.08)
          const bump = i >= 260 ? 0 : i > 180 ? (260 - i) * 900 : Math.max(0, 72000 - (180 - i) * 1100)
          const queued = base * (0.75 + 0.25 * day) + bump + (this.rng() - 0.5) * base * 0.06
          pts.push({
            timestamp: t,
            statusMetrics: {
              inputCount: Math.round(input),
              inputBytes: Math.round(input * 3100),
              outputCount: Math.round(output),
              outputBytes: Math.round(output * 3000),
              queuedCount: Math.round(queued),
              queuedBytes: Math.round(queued * 3100),
              bytesRead: Math.round(input * 5200),
              bytesWritten: Math.round(output * 4800),
              taskMillis: Math.round(input * 9 * (0.9 + this.rng() * 0.3)),
              activeThreadCount: Math.round(6 + day * 10 + this.rng() * 3),
            },
          })
        }
        this.history = pts
      }
      while (this.history.at(-1)!.timestamp < now) {
        const last = this.history.at(-1)!
        this.history.push({ timestamp: last.timestamp + 60000, statusMetrics: { ...last.statusMetrics, queuedCount: Math.round(agg.flowFilesQueued), queuedBytes: Math.round(agg.bytesQueued) } })
        this.history.shift()
      }
      return {
        generated: new Date().toLocaleTimeString(),
        fieldDescriptors: [
          { field: 'inputCount', label: 'FlowFiles In (5 mins)', formatter: 'COUNT' },
          { field: 'outputCount', label: 'FlowFiles Out (5 mins)', formatter: 'COUNT' },
          { field: 'queuedCount', label: 'FlowFiles Queued', formatter: 'COUNT' },
          { field: 'bytesRead', label: 'Bytes Read (5 mins)', formatter: 'DATA_SIZE' },
          { field: 'bytesWritten', label: 'Bytes Written (5 mins)', formatter: 'DATA_SIZE' },
          { field: 'taskMillis', label: 'Total Task Duration (5 mins)', formatter: 'DURATION' },
        ],
        aggregateSnapshots: this.history.map((p) => ({ timestamp: p.timestamp, statusMetrics: Object.fromEntries(Object.entries(p.statusMetrics).map(([k, v]) => [k, Math.round(v * share)])) })),
      }
    })
  }

  // ---------------------------------------------------------------- queues & provenance

  private findConnection(id: string): [ConnectionEntity, Group] {
    for (const g of this.groups.values()) {
      const c = g.connections.find((x) => x.id === id)
      if (c) return [c, g]
    }
    throw new NiFiError(404, `Unable to find connection with id '${id}'.`)
  }

  private ffUuid(connId: string, i: number) {
    const h = (n: number) => ((n * 2654435761) >>> 0).toString(16).padStart(8, '0')
    const k = connId.length * 7919 + i * 104729
    return `${h(k)}-${h(k + 1).slice(0, 4)}-4${h(k + 2).slice(0, 3)}-a${h(k + 3).slice(0, 3)}-${h(k + 4)}${h(k + 5).slice(0, 4)}`
  }

  listQueue(connectionId: string) {
    return this.io(() => {
      const [c] = this.findConnection(connectionId)
      const q = this.queues.get(c.id)!
      const total = Math.round(q.count)
      const n = Math.min(100, total)
      const summaries: FlowFileSummary[] = Array.from({ length: n }, (_, i) => {
        const uuid = this.ffUuid(c.id, i)
        return { uuid, filename: `${uuid}.json`, position: i + 1, size: Math.round(q.avgSize * (0.6 + ((i * 37) % 80) / 100)), queuedDuration: (n - i) * 1700 + 400, lineageDuration: (n - i) * 1700 + 2600, penalized: i % 23 === 7 }
      })
      return { summaries, total }
    })
  }

  getFlowFile(connectionId: string, uuid: string) {
    return this.io<FlowFileDetail>(() => {
      const [c] = this.findConnection(connectionId)
      const src = c.component?.source.name ?? ''
      const size = Math.round(this.queues.get(c.id)!.avgSize)
      return {
        uuid,
        filename: `${uuid}.json`,
        size,
        mimeType: 'application/json',
        queuedDuration: 18_400,
        lineageDuration: 41_200,
        attributes: {
          filename: `${uuid}.json`,
          path: './',
          uuid,
          'mime.type': 'application/json',
          'record.count': '1',
          'kafka.topic': 'orders.v1',
          'kafka.partition': String(uuid.charCodeAt(0) % 12),
          'kafka.offset': String(1_904_220 + (uuid.charCodeAt(1) % 9) * 311),
          'source.system': 'kafka/orders.v1',
          'ingest.ts': String(Date.now() - 41_200),
          ...(src.includes('S3') ? { 's3.bucket': 'acme-datalake-raw', 's3.errorCode': 'SlowDown', 's3.statusCode': '503' } : {}),
        },
        contentClaimContainer: 'default',
        contentClaimSection: '412',
        contentClaimIdentifier: '1734600000000-412',
        contentClaimOffset: 0,
        contentClaimFileSize: formatBytes(size),
      }
    })
  }

  getFlowFileContent(_connectionId: string, uuid: string, maxBytes: number) {
    return this.io<FlowFileContent>(() => {
      const n = uuid.charCodeAt(0)
      const order = {
        id: `ord-${uuid.slice(0, 8)}`,
        customerId: `cus-${(n * 7919) % 100000}`,
        createdAt: new Date(Date.now() - 41_200).toISOString(),
        currency: n % 5 === 0 ? 'TRYY' : 'EUR',
        amount: n % 7 === 0 ? '129.90' : 129.9 + (n % 50),
        items: [
          { sku: 'SKU-1042', qty: 2, price: 39.9 },
          { sku: 'SKU-2210', qty: 1, price: 50.1 },
        ],
        shipping: { country: 'TR', city: 'İstanbul', method: 'express' },
      }
      const text = JSON.stringify(order, null, 2)
      return { text: text.slice(0, maxBytes), truncated: text.length > maxBytes, mimeType: 'application/json', binary: false }
    })
  }

  async emptyQueue(connectionId: string, onProgress?: (pct: number) => void) {
    for (const pct of [0, 35, 80]) {
      onProgress?.(pct)
      await sleep(this.latency * 2)
    }
    return this.io(() => {
      const [c] = this.findConnection(connectionId)
      const q = this.queues.get(c.id)!
      const dropped = countAndSize(q.count, q.count * q.avgSize)
      q.count = 0
      return dropped
    })
  }

  private provEvents = new Map<string, ProvenanceEvent>()

  searchProvenance(componentId: string, max: number) {
    return this.io(() => {
      const [p] = this.findProcessor(componentId)
      const t = p.component.type.split('.').pop() ?? ''
      const kind = /^(Consume|Listen|Get|List|Generate)/.test(t) ? 'RECEIVE' : /^(Put|Publish)/.test(t) ? 'SEND' : /^Route|Validate|Lookup/.test(t) ? 'ROUTE' : /^Log/.test(t) ? 'DROP' : 'CONTENT_MODIFIED'
      const rels = (p.component.relationships ?? []).map((r) => r.name)
      const n = Math.min(max, p.component.state === 'RUNNING' ? 40 : 12)
      const out: ProvenanceEvent[] = []
      for (let i = 0; i < n; i++) {
        const eventId = 880_000 + i * 13 + (componentId.charCodeAt(0) % 13)
        const failed = rels.includes('failure') && i % 6 === 2
        const uuid = this.ffUuid(componentId, i)
        const ev: ProvenanceEvent = {
          id: String(eventId),
          eventId,
          eventTime: new Date(Date.now() - i * 9_000 - 1_200).toLocaleString('en-US', { hour12: false }),
          eventType: failed ? 'ROUTE' : kind,
          flowFileUuid: uuid,
          fileSize: formatBytes(2000 + ((i * 331) % 3000)),
          fileSizeBytes: 2000 + ((i * 331) % 3000),
          componentId,
          componentName: p.component.name,
          componentType: t,
          groupId: p.component.parentGroupId,
          relationship: failed ? 'failure' : rels[0],
          details: failed ? 'Routed to failure: 503 SlowDown' : undefined,
          replayAvailable: kind !== 'RECEIVE',
          replayExplanation: kind === 'RECEIVE' ? 'Cannot replay data from Provenance Event because the event does not contain the required Content Claim' : undefined,
          attributes: [
            { name: 'filename', value: `${uuid}.json`, previousValue: `${uuid}.json` },
            { name: 'mime.type', value: 'application/json', previousValue: null },
            { name: 'uuid', value: uuid, previousValue: uuid },
            ...(failed ? [{ name: 's3.errorCode', value: 'SlowDown', previousValue: null }] : []),
          ],
        }
        this.provEvents.set(ev.id, ev)
        out.push(ev)
      }
      return out
    })
  }

  getProvenanceEvent(id: string) {
    return this.io(() => {
      const e = this.provEvents.get(id)
      if (!e) throw new NiFiError(404, `Unable to find provenance event ${id}.`)
      return e
    })
  }

  replayEvent(eventId: number) {
    return this.io(() => {
      const e = this.provEvents.get(String(eventId))
      if (!e) throw new NiFiError(404, `Unable to find provenance event ${eventId}.`)
      if (!e.replayAvailable) throw new NiFiError(409, e.replayExplanation ?? 'Replay is not available for this event.')
      // the replayed FlowFile re-enters the component's incoming queue
      for (const g of this.groups.values())
        for (const c of g.connections)
          if (c.destinationId === e.componentId) {
            this.queues.get(c.id)!.count += 1
            return
          }
    })
  }

  setComponentsState(groupId: string, components: Record<string, Revision>, state: 'RUNNING' | 'STOPPED') {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)
      if (!g) throw new NiFiError(404, `Unable to find process group '${groupId}'.`)
      const skipped: string[] = []
      for (const [id, rev] of Object.entries(components)) {
        const p = g.processors.find((x) => x.id === id)
        if (p) {
          this.checkRevision(p.revision, rev, `[${rev.version}, ${id}]`)
          this.validate(p)
          if (p.component.state === 'DISABLED') continue
          if (state === 'RUNNING' && p.component.validationStatus === 'INVALID') {
            skipped.push(p.component.name)
            continue
          }
          p.component.state = state
          p.revision = { version: p.revision.version + 1 }
          continue
        }
        const port = [...g.inputPorts, ...g.outputPorts].find((x) => x.id === id)
        if (port) port.component.state = state
      }
      if (skipped.length) throw new NiFiError(409, `Started the rest; ${skipped.join(', ')} ${skipped.length > 1 ? 'are' : 'is'} invalid and cannot be started.`)
    })
  }

  // ---------------------------------------------------------------- flow design

  getProcessorTypes() {
    return this.io<ProcessorTypeInfo[]>(() => CATALOG.map(({ relationships: _r, properties: _p, ...t }) => t))
  }

  createProcessor(groupId: string, type: ProcessorTypeInfo, position: Position) {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)
      if (!g) throw new NiFiError(404, `Unable to find process group '${groupId}'.`)
      const entry = catalogEntry(type.type)
      if (!entry) throw new NiFiError(400, `Unknown processor type ${type.type}`)
      const p = this.proc(g, type.type.split('.').pop()!, type.type, position, entry.properties, {}, entry.relationships, { state: 'STOPPED', throughput: 10, period: '0 sec' })
      return clone(p)
    })
  }

  createProcessGroup(groupId: string, name: string, position: Position) {
    return this.io(() => {
      const parent = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)
      if (!parent) throw new NiFiError(404, `Unable to find process group '${groupId}'.`)
      if (!name.trim()) throw new NiFiError(400, 'Process group name is required.')
      return this.groupEntity(this.group(name.trim(), parent.id, position))
    })
  }

  createFunnel(groupId: string, position: Position) {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)!
      return clone(this.funnel(g, position))
    })
  }

  createPort(groupId: string, kind: 'INPUT_PORT' | 'OUTPUT_PORT', name: string, position: Position) {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)!
      const list = kind === 'INPUT_PORT' ? g.inputPorts : g.outputPorts
      if (list.some((p) => p.component.name === name)) throw new NiFiError(409, `A port named '${name}' already exists in this group.`)
      return clone(this.port(g, kind, name, position, 'STOPPED'))
    })
  }

  createConnection(groupId: string, source: ConnectableRef, destination: ConnectableRef, relationships: string[]) {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)!
      if (source.type === 'PROCESSOR') {
        const [p] = this.findProcessor(source.id)
        const names = (p.component.relationships ?? []).map((r) => r.name)
        if (!relationships.length) throw new NiFiError(400, 'Select at least one relationship.')
        const bad = relationships.filter((r) => !names.includes(r))
        if (bad.length) throw new NiFiError(400, `Unknown relationship: ${bad.join(', ')}`)
        source = { ...source, name: p.component.name }
      }
      if (destination.type === 'PROCESSOR') destination = { ...destination, name: this.findProcessor(destination.id)[0].component.name }
      const nameOf = (r: ConnectableRef) => r.name ?? this.findPort(r.id)?.component.name ?? (r.type === 'FUNNEL' ? 'Funnel' : r.id)
      const c = this.connect(g, { ...source, name: nameOf(source) }, { ...destination, name: nameOf(destination) }, source.type === 'PROCESSOR' ? relationships : [], { count: 0, rate: 0, drain: 1 })
      if (source.type === 'PROCESSOR') this.validate(this.findProcessor(source.id)[0])
      return clone(c)
    })
  }

  deleteComponent(kind: ComponentKind, id: string, revision: Revision) {
    return this.io(() => {
      for (const g of this.groups.values()) {
        if (kind === 'connection') {
          const i = g.connections.findIndex((c) => c.id === id)
          if (i < 0) continue
          const c = g.connections[i]
          this.checkRevision(c.revision, revision, id)
          const q = this.queues.get(id)!
          if (q.count >= 1) throw new NiFiError(409, `Cannot delete this connection because its queue holds ${Math.round(q.count).toLocaleString('en-US')} flowfiles. Empty the queue first.`)
          g.connections.splice(i, 1)
          this.queues.delete(id)
          if (c.sourceType === 'PROCESSOR') this.validate(this.findProcessor(c.sourceId)[0])
          return
        }
        const attached = () => this.allGroups().some((x) => x.connections.some((c) => c.sourceId === id || c.destinationId === id || (kind === 'group' && (c.sourceGroupId === id || c.destinationGroupId === id))))
        if (kind === 'processor') {
          const i = g.processors.findIndex((p) => p.id === id)
          if (i < 0) continue
          const p = g.processors[i]
          this.checkRevision(p.revision, revision, id)
          if (p.component.state === 'RUNNING') throw new NiFiError(409, `${p.component.name} is running. Stop it before deleting.`)
          if (attached()) throw new NiFiError(409, `${p.component.name} still has connections. Delete them first.`)
          g.processors.splice(i, 1)
          return
        }
        if (kind === 'group' && g.children.includes(id)) {
          const child = this.groups.get(id)!
          this.checkRevision(child.revision, revision, id)
          if (this.descendants(id).some((x) => x.processors.some((p) => p.component.state === 'RUNNING'))) throw new NiFiError(409, `“${child.name}” has running components. Stop the group first.`)
          if (attached()) throw new NiFiError(409, `“${child.name}” is still connected in this group. Delete its connections first.`)
          if (this.descendants(id).some((x) => x.connections.some((c) => this.queues.get(c.id)!.count >= 1))) throw new NiFiError(409, `“${child.name}” has queued data. Empty its queues first.`)
          for (const d of this.descendants(id)) this.groups.delete(d.id)
          g.children = g.children.filter((c) => c !== id)
          return
        }
        for (const list of [g.funnels, g.inputPorts, g.outputPorts] as { id: string; revision: Revision }[][]) {
          const i = list.findIndex((x) => x.id === id)
          if (i < 0) continue
          if (attached()) throw new NiFiError(409, 'This component still has connections. Delete them first.')
          list.splice(i, 1)
          return
        }
      }
      throw new NiFiError(404, `Unable to find component '${id}'.`)
    })
  }

  private snapshot(g: Group): Record<string, unknown> {
    const pos = (p: Position) => ({ x: p.x, y: p.y })
    const ref = (r: ConnectableRef) => ({ id: r.id, groupId: r.groupId, type: r.type, name: r.name })
    return {
      identifier: g.id,
      name: g.name,
      comments: g.comments ?? '',
      position: pos(g.position),
      processors: g.processors.map((p) => ({
        identifier: p.id,
        name: p.component.name,
        type: p.component.type,
        bundle: p.component.bundle,
        position: pos(p.position),
        properties: Object.fromEntries(Object.entries(p.component.config.properties).filter(([, v]) => v != null)),
        schedulingPeriod: p.component.config.schedulingPeriod,
        schedulingStrategy: p.component.config.schedulingStrategy,
        concurrentlySchedulableTaskCount: p.component.config.concurrentlySchedulableTaskCount,
        autoTerminatedRelationships: p.component.config.autoTerminatedRelationships ?? [],
        comments: p.component.config.comments ?? '',
        scheduledState: p.component.state === 'DISABLED' ? 'DISABLED' : 'ENABLED',
      })),
      inputPorts: g.inputPorts.map((p) => ({ identifier: p.id, name: p.component.name, position: pos(p.position), type: 'INPUT_PORT' })),
      outputPorts: g.outputPorts.map((p) => ({ identifier: p.id, name: p.component.name, position: pos(p.position), type: 'OUTPUT_PORT' })),
      funnels: g.funnels.map((f) => ({ identifier: f.id, position: pos(f.position) })),
      labels: g.labels.map((l) => ({ identifier: l.id, label: l.component.label, position: pos(l.position), width: l.component.width, height: l.component.height })),
      connections: g.connections.map((c) => ({
        identifier: c.id,
        name: c.component?.name ?? '',
        source: ref(c.component!.source),
        destination: ref(c.component!.destination),
        selectedRelationships: c.component?.selectedRelationships ?? [],
        backPressureObjectThreshold: c.component?.backPressureObjectThreshold,
        backPressureDataSizeThreshold: c.component?.backPressureDataSizeThreshold,
        flowFileExpiration: c.component?.flowFileExpiration,
      })),
      processGroups: g.children.map((id) => this.snapshot(this.groups.get(id)!)),
    }
  }

  exportFlow(groupId: string) {
    return this.io(() => {
      const g = this.groups.get(groupId === 'root' ? ROOT_ID : groupId)
      if (!g) throw new NiFiError(404, `Unable to find process group '${groupId}'.`)
      return JSON.stringify({ flowContents: this.snapshot(g), externalControllerServices: {}, parameterContexts: {}, parameterProviders: {}, flowEncodingVersion: '1.0' }, null, 2)
    })
  }

  importFlow(parentGroupId: string, name: string, definition: string, position: Position) {
    return this.io(() => {
      let doc: { flowContents?: Record<string, unknown> }
      try {
        doc = JSON.parse(definition)
      } catch {
        throw new NiFiError(400, 'The file is not valid JSON.')
      }
      if (!doc.flowContents) throw new NiFiError(400, 'This is not a NiFi flow definition (no "flowContents").')
      const parent = this.groups.get(parentGroupId === 'root' ? ROOT_ID : parentGroupId)!
      type VG = { name: string; position?: Position; comments?: string; processors?: { identifier: string; name: string; type: string; position: Position; properties?: Record<string, string>; autoTerminatedRelationships?: string[]; schedulingPeriod?: string; concurrentlySchedulableTaskCount?: number; comments?: string }[]; inputPorts?: { identifier: string; name: string; position: Position }[]; outputPorts?: { identifier: string; name: string; position: Position }[]; funnels?: { identifier: string; position: Position }[]; connections?: { source: { id: string; groupId: string; type: ConnectableRef['type'] }; destination: { id: string; groupId: string; type: ConnectableRef['type'] }; selectedRelationships?: string[]; name?: string }[]; processGroups?: VG[]; identifier?: string }
      const idMap = new Map<string, { id: string; groupId: string }>()
      const build = (vg: VG, parentId: string, pos: Position, groupName: string): Group => {
        const g = this.group(groupName, parentId, pos)
        g.comments = vg.comments
        if (vg.identifier) idMap.set(vg.identifier, { id: g.id, groupId: parentId })
        for (const p of vg.processors ?? []) {
          const entry = catalogEntry(p.type)
          // every property in the definition is kept, known to the catalog or not (dynamic ones included)
          const known = entry?.properties ?? []
          const descriptors = [...known, ...Object.keys(p.properties ?? {}).filter((k) => !known.some((x) => x.name === k)).map((k) => d(k))]
          const rels = entry?.relationships ?? ['success', 'failure']
          const created = this.proc(g, p.name, p.type, p.position, descriptors, p.properties ?? {}, rels, { state: 'STOPPED', autoTerminate: p.autoTerminatedRelationships ?? [], period: p.schedulingPeriod, throughput: 10, tasks: p.concurrentlySchedulableTaskCount, comments: p.comments })
          idMap.set(p.identifier, { id: created.id, groupId: g.id })
        }
        for (const p of vg.inputPorts ?? []) idMap.set(p.identifier, { id: this.port(g, 'INPUT_PORT', p.name, p.position, 'STOPPED').id, groupId: g.id })
        for (const p of vg.outputPorts ?? []) idMap.set(p.identifier, { id: this.port(g, 'OUTPUT_PORT', p.name, p.position, 'STOPPED').id, groupId: g.id })
        for (const f of vg.funnels ?? []) idMap.set(f.identifier, { id: this.funnel(g, f.position).id, groupId: g.id })
        for (const child of vg.processGroups ?? []) build(child, g.id, child.position ?? { x: 0, y: 0 }, child.name)
        return g
      }
      const top = build(doc.flowContents as unknown as VG, parent.id, position, name || String((doc.flowContents as { name?: string }).name ?? 'Imported flow'))
      // connections after every component exists, at every level
      const wire = (vg: VG, g: Group) => {
        for (const c of vg.connections ?? []) {
          const s = idMap.get(c.source.id)
          const t = idMap.get(c.destination.id)
          if (!s || !t) continue
          const sRef: ConnectableRef = { id: s.id, groupId: s.groupId, type: c.source.type }
          const tRef: ConnectableRef = { id: t.id, groupId: t.groupId, type: c.destination.type }
          const nm = (r: ConnectableRef) => (r.type === 'PROCESSOR' ? this.findProcessor(r.id)[0].component.name : (this.findPort(r.id)?.component.name ?? 'Funnel'))
          this.connect(g, { ...sRef, name: nm(sRef) }, { ...tRef, name: nm(tRef) }, c.selectedRelationships ?? [], { count: 0, rate: 0, drain: 1, name: c.name })
        }
        ;(vg.processGroups ?? []).forEach((child, i) => wire(child, this.groups.get(g.children[i])!))
      }
      wire(doc.flowContents as unknown as VG, top)
      for (const x of this.descendants(top.id)) for (const p of x.processors) this.validate(p)
      return this.groupEntity(top)
    })
  }
}
