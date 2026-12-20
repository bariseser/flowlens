// Subset of the Apache NiFi 2.x REST API (nifi-api) entities used by Flowlens.
// Field names follow the official DTOs so responses can be used as-is.

export interface Revision {
  version: number
  clientId?: string
  lastModifier?: string
}

export interface Position {
  x: number
  y: number
}

export type ComponentState = 'RUNNING' | 'STOPPED' | 'DISABLED'
export type ValidationStatus = 'VALID' | 'INVALID' | 'VALIDATING'
export type ConnectableType =
  | 'PROCESSOR'
  | 'INPUT_PORT'
  | 'OUTPUT_PORT'
  | 'FUNNEL'
  | 'REMOTE_INPUT_PORT'
  | 'REMOTE_OUTPUT_PORT'

export interface AllowableValueEntity {
  allowableValue: { displayName: string; value: string; description?: string }
  canRead?: boolean
}

export interface PropertyDescriptor {
  name: string
  displayName: string
  description?: string
  defaultValue?: string | null
  required?: boolean
  sensitive?: boolean
  dynamic?: boolean
  supportsEl?: boolean
  expressionLanguageScope?: string
  identifiesControllerService?: string
  allowableValues?: AllowableValueEntity[]
}

export interface ProcessorConfig {
  properties: Record<string, string | null>
  descriptors: Record<string, PropertyDescriptor>
  schedulingPeriod: string
  schedulingStrategy: string
  executionNode?: string
  penaltyDuration?: string
  yieldDuration?: string
  bulletinLevel?: string
  runDurationMillis?: number
  concurrentlySchedulableTaskCount: number
  autoTerminatedRelationships?: string[]
  comments?: string
}

export interface Relationship {
  name: string
  description?: string
  autoTerminate: boolean
  retry?: boolean
}

export interface ProcessorStatusSnapshot {
  id?: string
  groupId?: string
  name?: string
  type?: string
  runStatus?: string
  flowFilesIn: number
  bytesIn: number
  input: string
  flowFilesOut: number
  bytesOut: number
  output: string
  bytesRead: number
  bytesWritten: number
  read: string
  written: string
  taskCount: number
  tasks: string
  tasksDuration?: string
  activeThreadCount: number
}

export interface ProcessorComponent {
  id: string
  parentGroupId?: string
  name: string
  type: string
  bundle?: { group: string; artifact: string; version: string }
  state: ComponentState
  style?: Record<string, string>
  relationships?: Relationship[]
  config: ProcessorConfig
  validationErrors?: string[]
  validationStatus?: ValidationStatus
  position?: Position
}

export interface ProcessorEntity {
  id: string
  uri?: string
  revision: Revision
  position: Position
  bulletins?: BulletinEntity[]
  component: ProcessorComponent
  status?: { runStatus?: string; aggregateSnapshot: ProcessorStatusSnapshot }
}

export interface ConnectableRef {
  id: string
  groupId: string
  type: ConnectableType
  name?: string
  running?: boolean
}

export interface ConnectionStatusSnapshot {
  id: string
  groupId?: string
  name?: string
  sourceId?: string
  sourceName?: string
  destinationId?: string
  destinationName?: string
  flowFilesIn?: number
  bytesIn?: number
  input?: string
  flowFilesOut?: number
  bytesOut?: number
  output?: string
  flowFilesQueued: number
  bytesQueued: number
  queued: string
  percentUseCount?: number
  percentUseBytes?: number
}

export interface ConnectionEntity {
  id: string
  revision: Revision
  sourceId: string
  sourceGroupId: string
  sourceType: ConnectableType
  destinationId: string
  destinationGroupId: string
  destinationType: ConnectableType
  bends?: Position[]
  labelIndex?: number
  component?: {
    id: string
    name?: string
    source: ConnectableRef
    destination: ConnectableRef
    selectedRelationships?: string[]
    availableRelationships?: string[]
    backPressureObjectThreshold?: number
    backPressureDataSizeThreshold?: string
    flowFileExpiration?: string
    loadBalanceStrategy?: string
  }
  status?: { aggregateSnapshot: ConnectionStatusSnapshot }
}

export interface ProcessGroupStatusAggregate {
  id?: string
  name?: string
  flowFilesQueued: number
  bytesQueued: number
  queued: string
  input: string
  output: string
  read?: string
  written?: string
  activeThreadCount?: number
}

export interface ProcessGroupEntity {
  id: string
  revision: Revision
  position: Position
  component: { id: string; name: string; comments?: string; parentGroupId?: string }
  runningCount: number
  stoppedCount: number
  invalidCount: number
  disabledCount: number
  inputPortCount?: number
  outputPortCount?: number
  upToDateCount?: number
  locallyModifiedCount?: number
  staleCount?: number
  status?: { aggregateSnapshot: ProcessGroupStatusAggregate }
  bulletins?: BulletinEntity[]
}

export interface RemoteProcessGroupEntity {
  id: string
  revision: Revision
  position: Position
  component: { id: string; name: string; targetUri?: string; transmitting?: boolean }
  status?: { transmissionStatus?: string }
}

export interface PortEntity {
  id: string
  revision: Revision
  position: Position
  portType: 'INPUT_PORT' | 'OUTPUT_PORT'
  allowRemoteAccess?: boolean
  component: {
    id: string
    name: string
    state: ComponentState
    comments?: string
    validationErrors?: string[]
  }
  status?: { runStatus?: string }
}

export interface FunnelEntity {
  id: string
  revision: Revision
  position: Position
}

export interface LabelEntity {
  id: string
  revision: Revision
  position: Position
  dimensions?: { width: number; height: number }
  component: { id: string; label?: string; width?: number; height?: number; style?: Record<string, string> }
}

export interface FlowDTO {
  processGroups: ProcessGroupEntity[]
  remoteProcessGroups?: RemoteProcessGroupEntity[]
  processors: ProcessorEntity[]
  inputPorts: PortEntity[]
  outputPorts: PortEntity[]
  connections: ConnectionEntity[]
  labels: LabelEntity[]
  funnels: FunnelEntity[]
}

export interface BreadcrumbEntity {
  id: string
  breadcrumb: { id: string; name: string }
  parentBreadcrumb?: BreadcrumbEntity
}

export interface ProcessGroupFlowEntity {
  processGroupFlow: {
    id: string
    uri?: string
    parentGroupId?: string | null
    breadcrumb: BreadcrumbEntity
    flow: FlowDTO
    lastRefreshed?: string
  }
}

export type BulletinLevel = 'ERROR' | 'WARNING' | 'INFO' | 'DEBUG'

export interface BulletinEntity {
  id: number
  groupId?: string
  sourceId?: string
  timestamp?: string
  canRead?: boolean
  bulletin?: {
    id: number
    category?: string
    groupId?: string
    sourceId?: string
    sourceName?: string
    sourceType?: string
    level: BulletinLevel
    message: string
    timestamp?: string
  }
}

export interface ControllerStatus {
  activeThreadCount: number
  terminatedThreadCount?: number
  queued: string
  flowFilesQueued: number
  bytesQueued: number
  runningCount: number
  stoppedCount: number
  invalidCount: number
  disabledCount: number
  activeRemotePortCount?: number
  inactiveRemotePortCount?: number
}

export interface ProcessGroupStatusSnapshot extends ProcessGroupStatusAggregate {
  id: string
  name: string
  connectionStatusSnapshots?: { id: string; connectionStatusSnapshot: ConnectionStatusSnapshot }[]
  processorStatusSnapshots?: { id: string; processorStatusSnapshot: ProcessorStatusSnapshot }[]
  processGroupStatusSnapshots?: { id: string; processGroupStatusSnapshot: ProcessGroupStatusSnapshot }[]
}

export interface ComponentSearchResult {
  id: string
  groupId: string
  name?: string
  matches?: string[]
  parentGroup?: { id: string; name?: string }
}

export interface SearchResults {
  processorResults?: ComponentSearchResult[]
  connectionResults?: ComponentSearchResult[]
  processGroupResults?: ComponentSearchResult[]
  inputPortResults?: ComponentSearchResult[]
  outputPortResults?: ComponentSearchResult[]
  remoteProcessGroupResults?: ComponentSearchResult[]
  funnelResults?: ComponentSearchResult[]
  labelResults?: ComponentSearchResult[]
  parameterResults?: ComponentSearchResult[]
  parameterContextResults?: ComponentSearchResult[]
}

export interface AboutInfo {
  title: string
  version: string
  buildTag?: string
}

export type ComponentKind = 'processor' | 'group' | 'inputPort' | 'outputPort' | 'funnel' | 'label' | 'remoteGroup' | 'connection'
