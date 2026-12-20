import type {
  AboutInfo,
  BulletinEntity,
  ComponentKind,
  ControllerStatus,
  Position,
  ProcessGroupFlowEntity,
  ProcessGroupStatusSnapshot,
  ProcessorComponent,
  ProcessorEntity,
  Revision,
  SearchResults,
} from './types'
import type {
  ClusterNode,
  ControllerConfig,
  ControllerServiceEntity,
  LogSourceInfo,
  ParameterContextEntity,
  RegistryClientEntity,
  ReportingTaskEntity,
  StatusHistory,
  SystemDiagnosticsSnapshot,
  UserEntity,
  UserGroupEntity,
} from './adminTypes'

import type { FlowFileContent, FlowFileDetail, FlowFileSummary, ProcessorTypeInfo, ProvenanceEvent } from './opsTypes'
import type { ConnectableRef, FunnelEntity, PortEntity, ProcessGroupEntity, ConnectionEntity } from './types'

export interface ParameterChange {
  name: string
  value: string | null
  sensitive: boolean
  description?: string
}

export type TenantsResult = { users: UserEntity[]; groups: UserGroupEntity[] } | { unsupported: string }

export class NiFiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message || `HTTP ${status}`)
  }
}

export type ProcessorPatch = Partial<Omit<ProcessorComponent, 'config'>> & {
  id: string
  config?: Partial<ProcessorComponent['config']>
}

/** Everything the UI needs from NiFi. Implemented by the live HTTP client and the demo client. */
export interface NiFiClient {
  readonly mode: 'live' | 'demo'
  /** Resolves true when the session is already authenticated (cookie, OIDC, unsecured NiFi). */
  checkSession(): Promise<boolean>
  login(username: string, password: string): Promise<void>
  logout(): Promise<void>
  about(): Promise<AboutInfo>
  currentUser(): Promise<string>
  getFlow(groupId: string): Promise<ProcessGroupFlowEntity>
  getControllerStatus(): Promise<ControllerStatus>
  getGroupStatus(groupId: string, recursive: boolean): Promise<ProcessGroupStatusSnapshot>
  getBulletins(limit?: number): Promise<BulletinEntity[]>
  search(query: string): Promise<SearchResults>
  getProcessor(id: string): Promise<ProcessorEntity>
  updateProcessor(revision: Revision, patch: ProcessorPatch): Promise<ProcessorEntity>
  setProcessorState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED' | 'DISABLED'): Promise<ProcessorEntity>
  setGroupState(groupId: string, state: 'RUNNING' | 'STOPPED'): Promise<void>
  moveComponent(kind: ComponentKind, id: string, revision: Revision, position: Position): Promise<void>

  /** NiFi keeps ~24h of 1-minute samples per component (5-minute rolling metrics). */
  getGroupStatusHistory(groupId: string): Promise<StatusHistory>

  // ---- administration
  getSystemDiagnostics(): Promise<SystemDiagnosticsSnapshot>
  /** null when NiFi runs standalone */
  getClusterNodes(): Promise<ClusterNode[] | null>
  getControllerConfig(): Promise<{ revision: Revision; component: ControllerConfig }>
  updateControllerConfig(revision: Revision, config: ControllerConfig): Promise<void>
  /** Management-level services (no parentGroupId) and every service defined in a process group. */
  getControllerServices(): Promise<ControllerServiceEntity[]>
  getControllerService(id: string): Promise<ControllerServiceEntity>
  setControllerServiceState(id: string, revision: Revision, state: 'ENABLED' | 'DISABLED'): Promise<ControllerServiceEntity>
  getParameterContexts(): Promise<ParameterContextEntity[]>
  /** Applies parameter edits through NiFi's update request (stops and restarts affected components). */
  updateParameters(ctx: ParameterContextEntity, changes: ParameterChange[], onProgress?: (pct: number, step: string) => void): Promise<ParameterContextEntity>
  getReportingTasks(): Promise<ReportingTaskEntity[]>
  setReportingTaskState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED'): Promise<ReportingTaskEntity>
  getRegistryClients(): Promise<RegistryClientEntity[]>
  getTenants(): Promise<TenantsResult>

  // ---- queues & provenance
  listQueue(connectionId: string): Promise<{ summaries: FlowFileSummary[]; total: number }>
  getFlowFile(connectionId: string, uuid: string): Promise<FlowFileDetail>
  getFlowFileContent(connectionId: string, uuid: string, maxBytes: number): Promise<FlowFileContent>
  emptyQueue(connectionId: string, onProgress?: (pct: number) => void): Promise<string>
  searchProvenance(componentId: string, max: number): Promise<ProvenanceEvent[]>
  getProvenanceEvent(id: string): Promise<ProvenanceEvent>
  replayEvent(eventId: number): Promise<void>
  /** Bulk start/stop of selected components in one group (one call, like NiFi's own toolbar). */
  setComponentsState(groupId: string, components: Record<string, Revision>, state: 'RUNNING' | 'STOPPED'): Promise<void>

  // ---- flow design
  getProcessorTypes(): Promise<ProcessorTypeInfo[]>
  createProcessor(groupId: string, type: ProcessorTypeInfo, position: Position): Promise<ProcessorEntity>
  createProcessGroup(groupId: string, name: string, position: Position): Promise<ProcessGroupEntity>
  createFunnel(groupId: string, position: Position): Promise<FunnelEntity>
  createPort(groupId: string, kind: 'INPUT_PORT' | 'OUTPUT_PORT', name: string, position: Position): Promise<PortEntity>
  createConnection(groupId: string, source: ConnectableRef, destination: ConnectableRef, relationships: string[]): Promise<ConnectionEntity>
  deleteComponent(kind: ComponentKind, id: string, revision: Revision): Promise<void>
  /** NiFi flow definition (JSON) of a process group, including referenced controller services. */
  exportFlow(groupId: string): Promise<string>
  importFlow(parentGroupId: string, name: string, definition: string, position: Position): Promise<ProcessGroupEntity>

  // ---- logs (served by Flowlens's log service, not by NiFi)
  getLogSource(): Promise<LogSourceInfo>
  tailLog(file: string, lines: number): Promise<string[]>
  /** Calls onLines with new lines as they are written; returns a stop function. */
  streamLog(file: string, onLines: (lines: string[]) => void, onError: (e: Error) => void): () => void
}

export const CLIENT_ID = (() => {
  try {
    return crypto.randomUUID()
  } catch {
    return `flowlens-${Date.now()}-${Math.random().toString(16).slice(2)}`
  }
})()

const RESOURCE_PATH: Partial<Record<ComponentKind, string>> = {
  processor: 'processors',
  group: 'process-groups',
  inputPort: 'input-ports',
  outputPort: 'output-ports',
  funnel: 'funnels',
  label: 'labels',
  remoteGroup: 'remote-process-groups',
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null
  const m = document.cookie.split('; ').find((c) => c.startsWith(name + '='))
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null
}

const TOKEN_KEY = 'flowlens.token'
function loadToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}
function saveToken(t: string | null) {
  try {
    if (t) sessionStorage.setItem(TOKEN_KEY, t)
    else sessionStorage.removeItem(TOKEN_KEY)
  } catch {
    /* storage unavailable: token lives in memory only */
  }
}

/**
 * Talks to a real NiFi 2.x through `/nifi-api`. Serve the UI from the same origin as
 * NiFi (reverse proxy) or use the Vite dev proxy, so cookies and CORS just work.
 */
export class HttpNiFiClient implements NiFiClient {
  readonly mode = 'live' as const
  private token: string | null = loadToken()

  constructor(
    private base = '/nifi-api',
    private logBase = '/flowlens-api/logs',
  ) {}

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json, text/plain' }
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    // NiFi's CSRF protection for cookie-based sessions: echo the request token cookie.
    const requestToken = readCookie('__Secure-Request-Token') ?? readCookie('Request-Token')
    if (requestToken) headers['Request-Token'] = requestToken

    let payload: BodyInit | undefined
    if (body instanceof FormData) {
      payload = body // the browser sets the multipart boundary
    } else if (body instanceof URLSearchParams) {
      payload = body
      headers['Content-Type'] = 'application/x-www-form-urlencoded'
    } else if (body !== undefined) {
      payload = JSON.stringify(body)
      headers['Content-Type'] = 'application/json'
    }

    const res = await fetch(this.base + path, { method, headers, body: payload, credentials: 'include' })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new NiFiError(res.status, text.slice(0, 500))
    }
    const type = res.headers.get('content-type') ?? ''
    if (res.status === 204) return undefined as T
    return (type.includes('json') ? res.json() : res.text()) as Promise<T>
  }

  async checkSession() {
    try {
      await this.req('GET', '/flow/current-user')
      return true
    } catch (e) {
      if (e instanceof NiFiError && (e.status === 401 || e.status === 403)) return false
      throw e
    }
  }

  async login(username: string, password: string) {
    const token = await this.req<string>('POST', '/access/token', new URLSearchParams({ username, password }))
    this.token = token
    saveToken(token)
  }

  async logout() {
    try {
      await this.req('DELETE', '/access/logout')
    } catch {
      /* ignore */
    }
    this.token = null
    saveToken(null)
  }

  async about() {
    const r = await this.req<{ about: AboutInfo }>('GET', '/flow/about')
    return r.about
  }

  async currentUser() {
    const r = await this.req<{ identity: string }>('GET', '/flow/current-user')
    return r.identity
  }

  getFlow(groupId: string) {
    return this.req<ProcessGroupFlowEntity>('GET', `/flow/process-groups/${encodeURIComponent(groupId)}`)
  }

  async getControllerStatus() {
    const r = await this.req<{ controllerStatus: ControllerStatus }>('GET', '/flow/status')
    return r.controllerStatus
  }

  async getGroupStatus(groupId: string, recursive: boolean) {
    const r = await this.req<{ processGroupStatus: { aggregateSnapshot: ProcessGroupStatusSnapshot } }>(
      'GET',
      `/flow/process-groups/${encodeURIComponent(groupId)}/status?recursive=${recursive}`,
    )
    return r.processGroupStatus.aggregateSnapshot
  }

  async getBulletins(limit = 200) {
    const r = await this.req<{ bulletinBoard: { bulletins: BulletinEntity[] } }>('GET', `/flow/bulletin-board?limit=${limit}`)
    return r.bulletinBoard.bulletins ?? []
  }

  async search(query: string) {
    const r = await this.req<{ searchResultsDTO: SearchResults }>('GET', `/flow/search-results?q=${encodeURIComponent(query)}`)
    return r.searchResultsDTO
  }

  getProcessor(id: string) {
    return this.req<ProcessorEntity>('GET', `/processors/${encodeURIComponent(id)}`)
  }

  updateProcessor(revision: Revision, patch: ProcessorPatch) {
    return this.req<ProcessorEntity>('PUT', `/processors/${encodeURIComponent(patch.id)}`, {
      revision: { version: revision.version, clientId: CLIENT_ID },
      component: patch,
      disconnectedNodeAcknowledged: false,
    })
  }

  setProcessorState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED' | 'DISABLED') {
    return this.req<ProcessorEntity>('PUT', `/processors/${encodeURIComponent(id)}/run-status`, {
      revision: { version: revision.version, clientId: CLIENT_ID },
      state,
      disconnectedNodeAcknowledged: false,
    })
  }

  async setGroupState(groupId: string, state: 'RUNNING' | 'STOPPED') {
    await this.req('PUT', `/flow/process-groups/${encodeURIComponent(groupId)}`, {
      id: groupId,
      state,
      disconnectedNodeAcknowledged: false,
    })
  }

  // ---------------------------------------------------------------- administration

  async getGroupStatusHistory(groupId: string) {
    const r = await this.req<{ statusHistory: StatusHistory }>('GET', `/flow/process-groups/${encodeURIComponent(groupId)}/status/history`)
    return r.statusHistory
  }

  async getSystemDiagnostics() {
    const r = await this.req<{ systemDiagnostics: { aggregateSnapshot: SystemDiagnosticsSnapshot } }>('GET', '/system-diagnostics')
    return r.systemDiagnostics.aggregateSnapshot
  }

  async getClusterNodes() {
    try {
      const r = await this.req<{ cluster: { nodes: ClusterNode[] } }>('GET', '/controller/cluster')
      return r.cluster.nodes
    } catch (e) {
      // standalone NiFi answers 409 ("only a node connected to a cluster…") or 404
      if (e instanceof NiFiError && (e.status === 409 || e.status === 404)) return null
      throw e
    }
  }

  getControllerConfig() {
    return this.req<{ revision: Revision; component: ControllerConfig }>('GET', '/controller/config')
  }

  async updateControllerConfig(revision: Revision, config: ControllerConfig) {
    await this.req('PUT', '/controller/config', { revision: { version: revision.version, clientId: CLIENT_ID }, component: config })
  }

  async getControllerServices() {
    const [mgmt, groups] = await Promise.all([
      this.req<{ controllerServices: ControllerServiceEntity[] }>('GET', '/flow/controller/controller-services'),
      this.req<{ controllerServices: ControllerServiceEntity[] }>('GET', '/flow/process-groups/root/controller-services?includeAncestorGroups=false&includeDescendantGroups=true'),
    ])
    const seen = new Set<string>()
    return [...mgmt.controllerServices, ...groups.controllerServices].filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)))
  }

  getControllerService(id: string) {
    return this.req<ControllerServiceEntity>('GET', `/controller-services/${encodeURIComponent(id)}`)
  }

  setControllerServiceState(id: string, revision: Revision, state: 'ENABLED' | 'DISABLED') {
    return this.req<ControllerServiceEntity>('PUT', `/controller-services/${encodeURIComponent(id)}/run-status`, {
      revision: { version: revision.version, clientId: CLIENT_ID },
      state,
      disconnectedNodeAcknowledged: false,
    })
  }

  async getParameterContexts() {
    const r = await this.req<{ parameterContexts: ParameterContextEntity[] }>('GET', '/flow/parameter-contexts')
    return r.parameterContexts ?? []
  }

  async updateParameters(ctx: ParameterContextEntity, changes: ParameterChange[], onProgress?: (pct: number, step: string) => void) {
    type Req = { request: { requestId: string; complete: boolean; failureReason?: string; percentCompleted: number; state?: string; parameterContext?: ParameterContextEntity['component'] } }
    const id = encodeURIComponent(ctx.id)
    const body = {
      revision: { version: ctx.revision.version, clientId: CLIENT_ID },
      id: ctx.id,
      component: {
        id: ctx.id,
        parameters: changes.map((c) => ({ parameter: { name: c.name, value: c.value, sensitive: c.sensitive, description: c.description } })),
      },
    }
    let r = await this.req<Req>('POST', `/parameter-contexts/${id}/update-requests`, body)
    const reqId = encodeURIComponent(r.request.requestId)
    try {
      while (!r.request.complete) {
        onProgress?.(r.request.percentCompleted ?? 0, r.request.state ?? '')
        await new Promise((res) => setTimeout(res, 700))
        r = await this.req<Req>('GET', `/parameter-contexts/${id}/update-requests/${reqId}`)
      }
      if (r.request.failureReason) throw new NiFiError(409, r.request.failureReason)
    } finally {
      await this.req('DELETE', `/parameter-contexts/${id}/update-requests/${reqId}`).catch(() => {})
    }
    return this.req<ParameterContextEntity>('GET', `/parameter-contexts/${id}`)
  }

  async getReportingTasks() {
    const r = await this.req<{ reportingTasks: ReportingTaskEntity[] }>('GET', '/flow/reporting-tasks')
    return r.reportingTasks ?? []
  }

  setReportingTaskState(id: string, revision: Revision, state: 'RUNNING' | 'STOPPED') {
    return this.req<ReportingTaskEntity>('PUT', `/reporting-tasks/${encodeURIComponent(id)}/run-status`, {
      revision: { version: revision.version, clientId: CLIENT_ID },
      state,
      disconnectedNodeAcknowledged: false,
    })
  }

  async getRegistryClients() {
    const r = await this.req<{ registries: RegistryClientEntity[] }>('GET', '/controller/registry-clients')
    return r.registries ?? []
  }

  async getTenants() {
    try {
      const [u, g] = await Promise.all([
        this.req<{ users: UserEntity[] }>('GET', '/tenants/users'),
        this.req<{ userGroups: UserGroupEntity[] }>('GET', '/tenants/user-groups'),
      ])
      return { users: u.users ?? [], groups: g.userGroups ?? [] }
    } catch (e) {
      if (e instanceof NiFiError && (e.status === 409 || e.status === 404 || e.status === 403))
        return { unsupported: e.status === 403 ? 'You do not have permission to view users and policies.' : 'This NiFi does not use a configurable user and group provider (for example single-user mode), so there are no users to manage here.' }
      throw e
    }
  }

  // ---------------------------------------------------------------- queues & provenance

  /** Runs one of NiFi's asynchronous requests (create → poll → delete) and returns the finished body. */
  private async asyncRequest<T extends { id: string; finished?: boolean; failureReason?: string; percentCompleted?: number }>(
    create: () => Promise<T>,
    poll: (id: string) => Promise<T>,
    remove: (id: string) => Promise<unknown>,
    onProgress?: (pct: number) => void,
    timeoutMs = 60_000,
  ): Promise<T> {
    let r = await create()
    const started = Date.now()
    try {
      while (!r.finished) {
        onProgress?.(r.percentCompleted ?? 0)
        if (Date.now() - started > timeoutMs) throw new NiFiError(504, 'NiFi did not finish the request in time.')
        await new Promise((res) => setTimeout(res, 400))
        r = await poll(r.id)
      }
      if (r.failureReason) throw new NiFiError(409, r.failureReason)
      return r
    } finally {
      await remove(r.id).catch(() => {})
    }
  }

  async listQueue(connectionId: string) {
    type L = { id: string; finished: boolean; failureReason?: string; percentCompleted: number; flowFileSummaries?: FlowFileSummary[]; queueSize?: { objectCount: number } }
    const c = encodeURIComponent(connectionId)
    const r = await this.asyncRequest<L>(
      async () => (await this.req<{ listingRequest: L }>('POST', `/flowfile-queues/${c}/listing-requests`)).listingRequest,
      async (id) => (await this.req<{ listingRequest: L }>('GET', `/flowfile-queues/${c}/listing-requests/${encodeURIComponent(id)}`)).listingRequest,
      (id) => this.req('DELETE', `/flowfile-queues/${c}/listing-requests/${encodeURIComponent(id)}`),
    )
    return { summaries: r.flowFileSummaries ?? [], total: r.queueSize?.objectCount ?? r.flowFileSummaries?.length ?? 0 }
  }

  async getFlowFile(connectionId: string, uuid: string) {
    const r = await this.req<{ flowFile: FlowFileDetail }>('GET', `/flowfile-queues/${encodeURIComponent(connectionId)}/flowfiles/${encodeURIComponent(uuid)}`)
    return r.flowFile
  }

  async getFlowFileContent(connectionId: string, uuid: string, maxBytes: number): Promise<FlowFileContent> {
    const headers: Record<string, string> = { ...this.authHeaders() }
    const rt = readCookie('__Secure-Request-Token') ?? readCookie('Request-Token')
    if (rt) headers['Request-Token'] = rt
    const res = await fetch(`${this.base}/flowfile-queues/${encodeURIComponent(connectionId)}/flowfiles/${encodeURIComponent(uuid)}/content`, { headers, credentials: 'include' })
    if (!res.ok || !res.body) throw new NiFiError(res.status, await res.text())
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    let truncated = false
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.length
      if (size >= maxBytes) {
        truncated = true
        await reader.cancel()
        break
      }
    }
    const bytes = new Uint8Array(Math.min(size, maxBytes))
    let off = 0
    for (const c of chunks) {
      const take = Math.min(c.length, bytes.length - off)
      bytes.set(c.subarray(0, take), off)
      off += take
      if (off >= bytes.length) break
    }
    const sample = bytes.subarray(0, 2048)
    const binary = sample.some((b) => b === 0) || [...sample].filter((b) => b < 9 || (b > 13 && b < 32)).length > sample.length * 0.1
    return { text: binary ? '' : new TextDecoder('utf-8', { fatal: false }).decode(bytes), truncated, mimeType: res.headers.get('content-type') ?? undefined, binary }
  }

  async emptyQueue(connectionId: string, onProgress?: (pct: number) => void) {
    type D = { id: string; finished: boolean; failureReason?: string; percentCompleted: number; dropped?: string; state?: string }
    const c = encodeURIComponent(connectionId)
    const r = await this.asyncRequest<D>(
      async () => (await this.req<{ dropRequest: D }>('POST', `/flowfile-queues/${c}/drop-requests`)).dropRequest,
      async (id) => (await this.req<{ dropRequest: D }>('GET', `/flowfile-queues/${c}/drop-requests/${encodeURIComponent(id)}`)).dropRequest,
      (id) => this.req('DELETE', `/flowfile-queues/${c}/drop-requests/${encodeURIComponent(id)}`),
      onProgress,
      300_000,
    )
    return r.dropped ?? ''
  }

  async searchProvenance(componentId: string, max: number) {
    type P = { id: string; finished: boolean; failureReason?: string; percentCompleted: number; results?: { provenanceEvents?: ProvenanceEvent[] } }
    const r = await this.asyncRequest<P>(
      async () =>
        (
          await this.req<{ provenance: P }>('POST', '/provenance', {
            provenance: { request: { maxResults: max, summarize: true, incrementalResults: false, searchTerms: { ProcessorID: { value: componentId, inverse: false } } } },
          })
        ).provenance,
      async (id) => (await this.req<{ provenance: P }>('GET', `/provenance/${encodeURIComponent(id)}?summarize=true&incrementalResults=false`)).provenance,
      (id) => this.req('DELETE', `/provenance/${encodeURIComponent(id)}`),
    )
    return r.results?.provenanceEvents ?? []
  }

  async getProvenanceEvent(id: string) {
    const r = await this.req<{ provenanceEvent: ProvenanceEvent }>('GET', `/provenance-events/${encodeURIComponent(id)}`)
    return r.provenanceEvent
  }

  async replayEvent(eventId: number) {
    await this.req('POST', '/provenance-events/replays', { eventId })
  }

  async setComponentsState(groupId: string, components: Record<string, Revision>, state: 'RUNNING' | 'STOPPED') {
    const comps = Object.fromEntries(Object.entries(components).map(([id, r]) => [id, { version: r.version, clientId: CLIENT_ID }]))
    await this.req('PUT', `/flow/process-groups/${encodeURIComponent(groupId)}`, { id: groupId, state, components: comps, disconnectedNodeAcknowledged: false })
  }

  // ---------------------------------------------------------------- flow design

  async getProcessorTypes() {
    const r = await this.req<{ processorTypes: ProcessorTypeInfo[] }>('GET', '/flow/processor-types')
    return r.processorTypes ?? []
  }

  private create<T>(groupId: string, kind: string, component: Record<string, unknown>) {
    return this.req<T>('POST', `/process-groups/${encodeURIComponent(groupId)}/${kind}`, {
      revision: { version: 0, clientId: CLIENT_ID },
      component,
      disconnectedNodeAcknowledged: false,
    })
  }

  createProcessor(groupId: string, type: ProcessorTypeInfo, position: Position) {
    return this.create<ProcessorEntity>(groupId, 'processors', { type: type.type, bundle: type.bundle, position })
  }
  createProcessGroup(groupId: string, name: string, position: Position) {
    return this.create<ProcessGroupEntity>(groupId, 'process-groups', { name, position })
  }
  createFunnel(groupId: string, position: Position) {
    return this.create<FunnelEntity>(groupId, 'funnels', { position })
  }
  createPort(groupId: string, kind: 'INPUT_PORT' | 'OUTPUT_PORT', name: string, position: Position) {
    return this.create<PortEntity>(groupId, kind === 'INPUT_PORT' ? 'input-ports' : 'output-ports', { name, position })
  }
  createConnection(groupId: string, source: ConnectableRef, destination: ConnectableRef, relationships: string[]) {
    return this.create<ConnectionEntity>(groupId, 'connections', {
      source: { id: source.id, groupId: source.groupId, type: source.type },
      destination: { id: destination.id, groupId: destination.groupId, type: destination.type },
      selectedRelationships: relationships,
    })
  }

  async deleteComponent(kind: ComponentKind, id: string, revision: Revision) {
    const path = kind === 'connection' ? 'connections' : RESOURCE_PATH[kind]
    if (!path) throw new NiFiError(400, `Cannot delete a ${kind}`)
    await this.req('DELETE', `/${path}/${encodeURIComponent(id)}?version=${revision.version}&clientId=${encodeURIComponent(CLIENT_ID)}&disconnectedNodeAcknowledged=false`)
  }

  async exportFlow(groupId: string) {
    const r = await this.req<unknown>('GET', `/process-groups/${encodeURIComponent(groupId)}/download?includeReferencedServices=true`)
    return typeof r === 'string' ? r : JSON.stringify(r, null, 2)
  }

  importFlow(parentGroupId: string, name: string, definition: string, position: Position) {
    const form = new FormData()
    form.append('groupName', name)
    form.append('positionX', String(position.x))
    form.append('positionY', String(position.y))
    form.append('clientId', CLIENT_ID)
    form.append('disconnectedNodeAcknowledged', 'false')
    form.append('file', new Blob([definition], { type: 'application/json' }), `${name}.json`)
    return this.req<ProcessGroupEntity>('POST', `/process-groups/${encodeURIComponent(parentGroupId)}/process-groups/upload`, form)
  }

  // ---------------------------------------------------------------- logs

  private authHeaders(): Record<string, string> {
    const h: Record<string, string> = {}
    if (this.token) h.Authorization = `Bearer ${this.token}`
    return h
  }

  async getLogSource(): Promise<LogSourceInfo> {
    const res = await fetch(`${this.logBase}/source`, { headers: this.authHeaders(), credentials: 'include' }).catch(() => null)
    if (!res || res.status === 404) return { available: false, files: [], detail: 'The Flowlens log service is not running. See "Logs" in the README.' }
    if (!res.ok) throw new NiFiError(res.status, await res.text())
    return res.json()
  }

  async tailLog(file: string, lines: number) {
    const res = await fetch(`${this.logBase}/tail?file=${encodeURIComponent(file)}&lines=${lines}`, { headers: this.authHeaders(), credentials: 'include' })
    if (!res.ok) throw new NiFiError(res.status, await res.text())
    const r = (await res.json()) as { lines: string[] }
    return r.lines
  }

  streamLog(file: string, onLines: (lines: string[]) => void, onError: (e: Error) => void) {
    const ctrl = new AbortController()
    ;(async () => {
      const res = await fetch(`${this.logBase}/stream?file=${encodeURIComponent(file)}`, { headers: this.authHeaders(), credentials: 'include', signal: ctrl.signal })
      if (!res.ok || !res.body) throw new NiFiError(res.status, await res.text())
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += value
        let i: number
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const event = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const data = event
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).replace(/^ /, ''))
            .join('\n')
          if (data) onLines(JSON.parse(data) as string[])
        }
      }
    })().catch((e) => {
      if (!ctrl.signal.aborted) onError(e as Error)
    })
    return () => ctrl.abort()
  }

  async moveComponent(kind: ComponentKind, id: string, revision: Revision, position: Position) {
    const path = RESOURCE_PATH[kind]
    if (!path) return
    await this.req('PUT', `/${path}/${encodeURIComponent(id)}`, {
      revision: { version: revision.version, clientId: CLIENT_ID },
      component: { id, position },
      disconnectedNodeAcknowledged: false,
    })
  }
}
