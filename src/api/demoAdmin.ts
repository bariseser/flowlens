// Administration and log data for the simulated NiFi. Kept apart from demo.ts so the
// flow simulation stays readable. Enforces the same rules as NiFi where the UI depends on them.

import { NiFiError, type ParameterChange, type TenantsResult } from './client'
import type {
  ClusterNode,
  ControllerConfig,
  ControllerServiceEntity,
  LogSourceInfo,
  ParameterContextEntity,
  RegistryClientEntity,
  ReportingTaskEntity,
  ServiceState,
  SystemDiagnosticsSnapshot,
} from './adminTypes'
import type { BulletinLevel, PropertyDescriptor, Revision } from './types'
import { formatBytes } from '../lib/format'

export interface DemoFlowInfo {
  rootId: string
  groups: { id: string; name: string }[]
  processors: { id: string; name: string; groupId: string; type: string; properties: Record<string, string | null> }[]
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const GB = 1024 ** 3

function storage(id: string, total: number, used: number) {
  return {
    identifier: id,
    totalSpace: formatBytes(total),
    usedSpace: formatBytes(used),
    freeSpace: formatBytes(total - used),
    totalSpaceBytes: total,
    usedSpaceBytes: used,
    freeSpaceBytes: total - used,
    utilization: `${Math.round((used / total) * 100)}%`,
  }
}

function logTime(d = new Date()) {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())},${p(d.getMilliseconds(), 3)}`
}

const LOGGER: Record<string, string> = {
  ConsumeKafka: 'o.a.n.kafka.processors.ConsumeKafka',
  PutS3Object: 'o.a.nifi.processors.aws.s3.PutS3Object',
  ValidateRecord: 'o.a.n.processors.standard.ValidateRecord',
  LogAttribute: 'o.a.n.processors.standard.LogAttribute',
  PutDatabaseRecord: 'o.a.n.p.standard.PutDatabaseRecord',
  InvokeHTTP: 'o.a.nifi.processors.standard.InvokeHTTP',
}

export class DemoAdmin {
  private start = Date.now() - 3 * 86400_000 - 4 * 3600_000
  private services: ControllerServiceEntity[] = []
  private contexts: ParameterContextEntity[] = []
  private tasks: ReportingTaskEntity[] = []
  private config = { revision: { version: 3 } as Revision, component: { maxTimerDrivenThreadCount: 10 } as ControllerConfig }
  private logs: Record<string, string[]> = { 'nifi-app.log': [], 'nifi-user.log': [], 'nifi-request.log': [] }
  private listeners = new Set<(file: string, lines: string[]) => void>()
  private heap = 0.42

  constructor(
    private info: () => DemoFlowInfo,
    private rng: () => number,
  ) {
    this.buildServices()
    this.buildContexts()
    this.buildTasks()
    this.seedLogs()
  }

  // ---------------------------------------------------------------- data

  private svc(name: string, type: string, groupId: string | undefined, state: ServiceState, props: Record<string, string | null>, descriptors: PropertyDescriptor[], refs: string[] = [], errors?: string[]) {
    const id = `cs-${this.services.length.toString(16).padStart(4, '0')}-0193-1000-8000-${(1000 + this.services.length * 37).toString(16).padStart(12, '0')}`
    const procs = this.info().processors
    this.services.push({
      id,
      parentGroupId: groupId,
      revision: { version: 2 },
      component: {
        id,
        parentGroupId: groupId,
        name,
        type,
        bundle: { group: 'org.apache.nifi', artifact: type.includes('kafka') ? 'nifi-kafka-service-nar' : type.includes('aws') ? 'nifi-aws-service-api-nar' : type.includes('dbcp') ? 'nifi-dbcp-service-nar' : 'nifi-record-serialization-services-nar', version: '2.7.0' },
        state,
        properties: props,
        descriptors: Object.fromEntries(descriptors.map((d) => [d.name, d])),
        referencingComponents: procs
          .filter((p) => refs.some((r) => Object.values(p.properties).includes(r)) || refs.includes(p.name))
          .map((p) => ({ id: p.id, component: { id: p.id, groupId: p.groupId, name: p.name, type: p.type, referenceType: 'Processor', state: 'RUNNING' } })),
        validationErrors: errors,
        validationStatus: errors?.length ? 'INVALID' : 'VALID',
      },
    })
  }

  private buildServices() {
    const { rootId, groups } = this.info()
    const g = (prefix: string) => groups.find((x) => x.name.startsWith(prefix))?.id ?? rootId
    const d = (name: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ name, displayName: name, ...extra })
    this.svc('kafka-prod-brokers', 'org.apache.nifi.kafka.service.Kafka3ConnectionService', rootId, 'ENABLED', { 'bootstrap.servers': 'kafka-1:9093,kafka-2:9093,kafka-3:9093', 'security.protocol': 'SASL_SSL', 'sasl.mechanism': 'SCRAM-SHA-512', 'sasl.username': 'nifi', 'sasl.password': '********' }, [d('bootstrap.servers', { required: true }), d('security.protocol', { required: true }), d('sasl.mechanism'), d('sasl.username'), d('sasl.password', { sensitive: true })], ['kafka-prod-brokers'])
    this.svc('JsonTreeReader', 'org.apache.nifi.json.JsonTreeReader', rootId, 'ENABLED', { 'Schema Access Strategy': 'infer-schema', 'Date Format': null }, [d('Schema Access Strategy', { required: true }), d('Date Format')], ['JsonTreeReader'])
    this.svc('JsonRecordSetWriter', 'org.apache.nifi.json.JsonRecordSetWriter', rootId, 'ENABLED', { 'Schema Write Strategy': 'no-schema', 'Pretty Print JSON': 'false' }, [d('Schema Write Strategy', { required: true }), d('Pretty Print JSON')], ['JsonRecordSetWriter'])
    this.svc('customers-redis-cache', 'org.apache.nifi.redis.service.RedisDistributedMapCacheClientService', g('Enrich'), 'ENABLED', { 'Redis Connection Pool': 'redis-cluster', TTL: '1 hour' }, [d('Redis Connection Pool', { required: true }), d('TTL')], ['customers-redis-cache'])
    this.svc('aws-irsa-credentials', 'org.apache.nifi.processors.aws.credentials.provider.service.AWSCredentialsProviderControllerService', g('Deliver'), 'ENABLED', { 'Use Default Credentials': 'true' }, [d('Use Default Credentials')], ['aws-irsa-credentials'])
    this.svc('pg-orders-pool', 'org.apache.nifi.dbcp.DBCPConnectionPool', g('Deliver'), 'DISABLED', { 'Database Connection URL': 'jdbc:postgresql://pg-orders:5432/orders', 'Database Driver Class Name': 'org.postgresql.Driver', 'Database User': 'nifi', Password: null, 'Max Total Connections': '8' }, [d('Database Connection URL', { required: true }), d('Database Driver Class Name', { required: true }), d('Database User'), d('Password', { sensitive: true }), d('Max Total Connections')], [], ["'Password' is invalid because Password is required when Database User is set"])
    this.svc('StandardRestrictedSSLContextService', 'org.apache.nifi.ssl.StandardRestrictedSSLContextService', undefined, 'ENABLED', { 'Keystore Filename': '/opt/nifi/certs/keystore.p12', 'Truststore Filename': '/opt/nifi/certs/truststore.p12' }, [d('Keystore Filename'), d('Truststore Filename')])
  }

  private buildContexts() {
    const { groups } = this.info()
    const bound = (prefix: string) => groups.filter((g) => g.name.startsWith(prefix)).map((g) => ({ id: g.id, component: { id: g.id, name: g.name } }))
    const p = (name: string, value: string | null, sensitive = false, description = '') => ({ canWrite: true, parameter: { name, value: sensitive && value ? '********' : value, sensitive, description } })
    this.contexts = [
      {
        id: 'pc-0001-0193-1000-9000-000000000001',
        revision: { version: 4 },
        component: {
          id: 'pc-0001-0193-1000-9000-000000000001',
          name: 'orders-prod',
          description: 'Shared settings for the orders pipeline (production)',
          parameters: [
            p('kafka.topic.orders', 'orders.v1', false, 'Topic consumed by Ingest'),
            p('kafka.group.id', 'nifi-orders'),
            p('s3.bucket.raw', 'acme-datalake-raw'),
            p('s3.region', 'eu-central-1'),
            p('db.url', 'jdbc:postgresql://pg-orders:5432/orders'),
            p('db.password', 'secret', true, 'Rotated monthly by Vault'),
            p('batch.size', '500'),
          ],
          boundProcessGroups: [...bound('Ingest'), ...bound('Enrich'), ...bound('Deliver')],
        },
      },
      {
        id: 'pc-0002-0193-1000-9000-000000000002',
        revision: { version: 1 },
        component: {
          id: 'pc-0002-0193-1000-9000-000000000002',
          name: 'monitoring',
          description: 'Prometheus and Pushgateway endpoints',
          parameters: [p('prometheus.url', 'http://hocmon:9090'), p('pushgateway.url', 'http://pushgateway:9091'), p('poll.interval', '160 sec')],
          boundProcessGroups: bound('Carrier'),
        },
      },
    ]
  }

  private buildTasks() {
    const t = (name: string, type: string, state: 'RUNNING' | 'STOPPED', period: string, errors?: string[]): ReportingTaskEntity => {
      const id = `rt-${this.tasks.length}-0193-1000-a000-00000000000${this.tasks.length}`
      return { id, revision: { version: 1 }, component: { id, name, type, state, schedulingPeriod: period, schedulingStrategy: 'TIMER_DRIVEN', validationErrors: errors, validationStatus: errors ? 'INVALID' : 'VALID' }, status: { runStatus: state === 'RUNNING' ? 'Running' : 'Stopped', activeThreadCount: 0 } }
    }
    this.tasks.push(t('Prometheus metrics', 'org.apache.nifi.reporting.prometheus.PrometheusReportingTask', 'RUNNING', '60 sec'))
    this.tasks.push(t('Monitor disk usage', 'org.apache.nifi.controller.MonitorDiskUsage', 'RUNNING', '5 min'))
    this.tasks.push(t('Site-to-site provenance', 'org.apache.nifi.reporting.SiteToSiteProvenanceReportingTask', 'STOPPED', '30 sec', ["'Destination URL' is invalid because Destination URL is required"]))
  }

  // ---------------------------------------------------------------- logs

  private emit(file: string, lines: string[]) {
    const buf = this.logs[file]
    buf.push(...lines)
    if (buf.length > 4000) buf.splice(0, buf.length - 4000)
    for (const l of this.listeners) l(file, lines)
  }

  private seedLogs() {
    const t0 = Date.now() - 15 * 60_000
    const at = (offset: number) => logTime(new Date(t0 + offset))
    this.logs['nifi-app.log'].push(
      `${at(0)} INFO [main] org.apache.nifi.web.server.JettyServer Started Server on https://nifi-0:9443/nifi`,
      `${at(1200)} INFO [main] org.apache.nifi.NiFi Started Application Controller in 41.873 seconds (41873498622 ns)`,
      `${at(5000)} INFO [Timer-Driven Process Thread-4] o.a.n.c.s.StandardProcessScheduler Starting ConsumeKafka[id=…]`,
      `${at(9000)} WARN [Timer-Driven Process Thread-2] o.a.n.c.s.StandardControllerServiceNode DBCPConnectionPool[id=pg-orders-pool] cannot be enabled because it is not currently valid: 'Password' is invalid because Password is required when Database User is set`,
    )
    for (let i = 0; i < 60; i++) {
      const lines = this.activityLines(new Date(t0 + 20_000 + i * 14_000))
      this.logs['nifi-app.log'].push(...lines)
    }
    this.logs['nifi-user.log'].push(
      `${at(2000)} INFO [NiFi Web Server-41] o.a.n.w.s.NiFiAuthenticationFilter Authentication Success [demo-admin] 10.0.4.12 GET https://nifi-0:9443/nifi-api/flow/current-user`,
      `${at(400_000)} INFO [NiFi Web Server-63] o.a.n.w.a.c.AccessResource Logout Completed for [ops-readonly]`,
      `${at(600_000)} WARN [NiFi Web Server-77] o.a.n.w.s.NiFiAuthenticationFilter Authentication Failed 10.0.9.3 POST https://nifi-0:9443/nifi-api/access/token [Unable to validate the supplied credentials]`,
    )
    this.logs['nifi-request.log'].push(`10.0.4.12 - - [${new Date().toUTCString()}] "GET /nifi-api/flow/process-groups/root HTTP/1.1" 200 18234 "-" "Mozilla/5.0"`)
  }

  private activityLines(now = new Date()): string[] {
    const r = this.rng()
    const ts = logTime(now)
    const procs = this.info().processors
    const pick = (t: string) => procs.find((p) => p.type.endsWith(t))
    if (r < 0.18) {
      const p = pick('PutS3Object')
      if (!p) return []
      return [
        `${ts} ERROR [Timer-Driven Process Thread-${1 + Math.floor(this.rng() * 9)}] ${LOGGER.PutS3Object} PutS3Object[id=${p.id}] Failed to put StandardFlowFileRecord[uuid=${Math.floor(this.rng() * 1e8).toString(16)}…] to Amazon S3; routing to failure`,
        'software.amazon.awssdk.services.s3.model.S3Exception: Please reduce your request rate. (Service: S3, Status Code: 503, Request ID: 7Q2X1HB6T3)',
        '\tat software.amazon.awssdk.services.s3.DefaultS3Client.putObject(DefaultS3Client.java:10584)',
        '\tat org.apache.nifi.processors.aws.s3.PutS3Object.onTrigger(PutS3Object.java:612)',
        '\tat org.apache.nifi.processor.AbstractProcessor.onTrigger(AbstractProcessor.java:27)',
        '\tat org.apache.nifi.controller.StandardProcessorNode.onTrigger(StandardProcessorNode.java:1361)',
      ]
    }
    if (r < 0.35) {
      const p = pick('ValidateRecord')
      return p ? [`${ts} WARN [Timer-Driven Process Thread-${1 + Math.floor(this.rng() * 9)}] ${LOGGER.ValidateRecord} ValidateRecord[id=${p.id}] Record at index ${Math.floor(this.rng() * 400)} is invalid: field "amount" expected DOUBLE but was STRING`] : []
    }
    if (r < 0.5) {
      const p = pick('InvokeHTTP')
      return p ? [`${ts} INFO [Timer-Driven Process Thread-3] ${LOGGER.InvokeHTTP} InvokeHTTP[id=${p.id}] Request to http://hocmon:9090/api/v1/query returned 200 in ${80 + Math.floor(this.rng() * 400)} ms`] : []
    }
    if (r < 0.6) return [`${ts} INFO [Cleanup Archive for default] o.a.n.c.repository.FileSystemRepository Successfully deleted 0 files (0 bytes) from archive`]
    if (r < 0.7) return [`${ts} INFO [pool-7-thread-1] o.a.n.c.r.WriteAheadFlowFileRepository Initiating checkpoint of FlowFile Repository`, `${ts} INFO [pool-7-thread-1] o.a.n.c.r.WriteAheadFlowFileRepository Successfully checkpointed FlowFile Repository with ${Math.floor(20000 + this.rng() * 9000)} records in ${Math.floor(3 + this.rng() * 30)} milliseconds`]
    if (r < 0.8) return [`${ts} DEBUG [Timer-Driven Process Thread-6] o.a.n.c.queue.SwappablePriorityQueue Swapped out 10000 FlowFiles from queue`]
    return [`${ts} INFO [Flow Service Tasks Thread-2] o.a.nifi.controller.StandardFlowService Saved flow controller org.apache.nifi.controller.FlowController@6e2f8c // Another save pending = false`]
  }

  /** Called by the flow simulation; mirrors NiFi, where bulletins come from log events. */
  logBulletin(level: BulletinLevel, sourceType: string, sourceId: string, message: string) {
    const lvl = level === 'WARNING' ? 'WARN' : level
    const logger = LOGGER[sourceType.split('.').pop() ?? ''] ?? 'o.a.n.processors.standard.' + sourceType
    this.emit('nifi-app.log', [`${logTime()} ${lvl} [Timer-Driven Process Thread-${1 + Math.floor(this.rng() * 9)}] ${logger} ${sourceType.split('.').pop()}[id=${sourceId}] ${message}`])
  }

  tickLogs() {
    if (this.rng() < 0.6) this.emit('nifi-app.log', this.activityLines())
  }

  getLogSource(): LogSourceInfo {
    return {
      available: true,
      kind: 'demo',
      detail: 'Simulated /opt/nifi/nifi-current/logs',
      files: Object.entries(this.logs).map(([name, lines]) => ({ name, size: lines.join('\n').length, modified: new Date().toISOString() })),
    }
  }

  tailLog(file: string, lines: number) {
    const buf = this.logs[file]
    if (!buf) throw new NiFiError(404, `No such log file: ${file}`)
    return buf.slice(-lines)
  }

  streamLog(file: string, onLines: (l: string[]) => void) {
    const listener = (f: string, lines: string[]) => f === file && onLines(lines)
    this.listeners.add(listener)
    const t = setInterval(() => this.tickLogs(), 1500)
    return () => {
      clearInterval(t)
      this.listeners.delete(listener)
    }
  }

  // ---------------------------------------------------------------- admin API

  systemDiagnostics(activeThreads: number): SystemDiagnosticsSnapshot {
    this.heap = Math.min(0.92, Math.max(0.25, this.heap + (this.rng() - 0.48) * 0.04))
    const maxHeap = 4 * GB
    const used = maxHeap * this.heap
    const up = Date.now() - this.start
    const h = Math.floor(up / 3600_000)
    return {
      totalHeap: formatBytes(maxHeap),
      totalHeapBytes: maxHeap,
      usedHeap: formatBytes(used),
      usedHeapBytes: used,
      maxHeap: formatBytes(maxHeap),
      maxHeapBytes: maxHeap,
      heapUtilization: `${Math.round(this.heap * 100)}%`,
      totalNonHeap: '312 MB',
      totalNonHeapBytes: 312 * 1024 ** 2,
      usedNonHeap: '286 MB',
      usedNonHeapBytes: 286 * 1024 ** 2,
      availableProcessors: 8,
      processorLoadAverage: Math.round((2.1 + this.rng() * 1.8) * 100) / 100,
      totalThreads: 180 + activeThreads,
      daemonThreads: 121,
      uptime: `${String(h).padStart(2, '0')}:${String(Math.floor((up / 60_000) % 60)).padStart(2, '0')}:${String(Math.floor((up / 1000) % 60)).padStart(2, '0')}`,
      flowFileRepositoryStorageUsage: storage('flowfile_repository', 50 * GB, 11.2 * GB),
      contentRepositoryStorageUsage: [storage('default', 500 * GB, 371 * GB)],
      provenanceRepositoryStorageUsage: [storage('default', 200 * GB, 92 * GB)],
      garbageCollection: [
        { name: 'G1 Young Generation', collectionCount: 18_412, collectionTime: '00:03:12.441', collectionMillis: 192_441 },
        { name: 'G1 Old Generation', collectionCount: 0, collectionTime: '00:00:00.000', collectionMillis: 0 },
        { name: 'G1 Concurrent GC', collectionCount: 211, collectionTime: '00:00:01.902', collectionMillis: 1_902 },
      ],
      statsLastRefreshed: new Date().toLocaleTimeString(),
      versionInfo: { niFiVersion: '2.7.0 (demo)', javaVendor: 'Eclipse Adoptium', javaVersion: '21.0.6', osName: 'Linux', osVersion: '6.8.0', osArchitecture: 'amd64' },
    }
  }

  clusterNodes(): ClusterNode[] | null {
    return null
  }

  controllerConfig() {
    return clone(this.config)
  }

  updateControllerConfig(revision: Revision, cfg: ControllerConfig) {
    if (revision.version !== this.config.revision.version) throw new NiFiError(409, 'Controller configuration was modified by someone else.')
    if (!Number.isInteger(cfg.maxTimerDrivenThreadCount) || cfg.maxTimerDrivenThreadCount < 1) throw new NiFiError(400, 'Max timer driven thread count must be a positive integer.')
    this.config = { revision: { version: revision.version + 1 }, component: { ...cfg } }
  }

  controllerServices() {
    return clone(this.services)
  }

  controllerService(id: string) {
    const s = this.services.find((x) => x.id === id)
    if (!s) throw new NiFiError(404, `Unable to find controller service with id '${id}'.`)
    return s
  }

  setServiceState(id: string, revision: Revision, state: 'ENABLED' | 'DISABLED') {
    const s = this.controllerService(id)
    if (s.revision.version !== revision.version) throw new NiFiError(409, `[${revision.version}, ${id}] is not the most up-to-date revision. This component appears to have been modified`)
    if (state === 'ENABLED' && s.component.validationStatus === 'INVALID') throw new NiFiError(409, `${s.component.name} cannot be enabled because it is not valid: ${s.component.validationErrors?.[0]}`)
    const running = (s.component.referencingComponents ?? []).filter((r) => r.component.state === 'RUNNING')
    if (state === 'DISABLED' && running.length) throw new NiFiError(409, `${s.component.name} cannot be disabled because it is referenced by ${running.length} running component(s), e.g. ${running[0].component.name}. Stop them first.`)
    s.component.state = state
    s.revision = { version: s.revision.version + 1 }
    return clone(s)
  }

  parameterContexts() {
    return clone(this.contexts)
  }

  updateParameters(id: string, revision: Revision, changes: ParameterChange[]) {
    const c = this.contexts.find((x) => x.id === id)
    if (!c) throw new NiFiError(404, `Unable to find parameter context '${id}'.`)
    if (c.revision.version !== revision.version) throw new NiFiError(409, 'This parameter context was modified by someone else. Reload and try again.')
    for (const ch of changes) {
      const existing = c.component.parameters.find((p) => p.parameter.name === ch.name)
      const value = ch.sensitive && ch.value ? '********' : ch.value
      if (existing) {
        existing.parameter.value = value
        if (ch.description !== undefined) existing.parameter.description = ch.description
      } else c.component.parameters.push({ canWrite: true, parameter: { name: ch.name, value, sensitive: ch.sensitive, description: ch.description ?? '' } })
    }
    c.revision = { version: c.revision.version + 1 }
    this.emit('nifi-app.log', [`${logTime()} INFO [NiFi Web Server-88] o.a.n.w.a.c.ParameterContextResource Parameter Context ${c.component.name} updated (${changes.length} parameter(s)); affected components restarted`])
    return clone(c)
  }

  reportingTasks() {
    return clone(this.tasks)
  }

  setTaskState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED') {
    const t = this.tasks.find((x) => x.id === id)
    if (!t) throw new NiFiError(404, `Unable to find reporting task '${id}'.`)
    if (t.revision.version !== revision.version) throw new NiFiError(409, 'This reporting task was modified by someone else.')
    if (state === 'RUNNING' && t.component.validationErrors?.length) throw new NiFiError(409, `${t.component.name} cannot be started: ${t.component.validationErrors[0]}`)
    t.component.state = state
    t.status = { runStatus: state === 'RUNNING' ? 'Running' : 'Stopped', activeThreadCount: 0 }
    t.revision = { version: t.revision.version + 1 }
    return clone(t)
  }

  registryClients(): RegistryClientEntity[] {
    return [
      { id: 'rc-1', revision: { version: 1 }, component: { id: 'rc-1', name: 'GitHub · data-platform/nifi-flows', type: 'org.apache.nifi.github.GitHubFlowRegistryClient', description: 'Versioned flows for production', properties: { 'Repository Owner': 'data-platform', 'Repository Name': 'nifi-flows', 'Default Branch': 'main' } } },
    ]
  }

  tenants(): TenantsResult {
    const policy = (resource: string, action: 'read' | 'write') => ({ id: resource + action, component: { resource, action } })
    const admins = { id: 'g-admins', component: { id: 'g-admins', identity: 'nifi-admins' } }
    const ops = { id: 'g-ops', component: { id: 'g-ops', identity: 'data-ops' } }
    return {
      users: [
        { id: 'u-1', component: { id: 'u-1', identity: 'demo-admin', configurable: true, userGroups: [admins], accessPolicies: [policy('/flow', 'read'), policy('/flow', 'write'), policy('/controller', 'write'), policy('/tenants', 'write'), policy('/policies', 'write')] } },
        { id: 'u-2', component: { id: 'u-2', identity: 'baris.eser', configurable: true, userGroups: [admins, ops], accessPolicies: [policy('/flow', 'read'), policy('/process-groups/root', 'write'), policy('/provenance', 'read')] } },
        { id: 'u-3', component: { id: 'u-3', identity: 'ops-readonly', configurable: true, userGroups: [ops], accessPolicies: [policy('/flow', 'read'), policy('/system', 'read')] } },
        { id: 'u-4', component: { id: 'u-4', identity: 'CN=nifi-1, OU=NiFi', configurable: false, userGroups: [], accessPolicies: [policy('/proxy', 'write'), policy('/site-to-site', 'read')] } },
      ],
      groups: [
        { id: 'g-admins', component: { id: 'g-admins', identity: 'nifi-admins', users: [{ id: 'u-1', component: { id: 'u-1', identity: 'demo-admin' } }, { id: 'u-2', component: { id: 'u-2', identity: 'baris.eser' } }], accessPolicies: [policy('/controller', 'write'), policy('/flow', 'write')] } },
        { id: 'g-ops', component: { id: 'g-ops', identity: 'data-ops', users: [{ id: 'u-2', component: { id: 'u-2', identity: 'baris.eser' } }, { id: 'u-3', component: { id: 'u-3', identity: 'ops-readonly' } }], accessPolicies: [policy('/flow', 'read'), policy('/system', 'read')] } },
      ],
    }
  }
}
