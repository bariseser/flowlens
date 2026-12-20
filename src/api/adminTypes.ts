// NiFi 2.x REST entities for administration screens (same field names as the DTOs).
import type { BulletinEntity, PropertyDescriptor, Revision } from './types'

export interface StorageUsage {
  identifier?: string
  freeSpace: string
  totalSpace: string
  usedSpace: string
  freeSpaceBytes: number
  totalSpaceBytes: number
  usedSpaceBytes: number
  utilization: string
}

export interface GarbageCollection {
  name: string
  collectionCount: number
  collectionTime: string
  collectionMillis: number
}

export interface SystemDiagnosticsSnapshot {
  totalNonHeap: string
  totalNonHeapBytes: number
  usedNonHeap: string
  usedNonHeapBytes: number
  maxNonHeap?: string
  totalHeap: string
  totalHeapBytes: number
  usedHeap: string
  usedHeapBytes: number
  maxHeap: string
  maxHeapBytes: number
  heapUtilization: string
  availableProcessors: number
  processorLoadAverage: number
  totalThreads: number
  daemonThreads: number
  uptime: string
  flowFileRepositoryStorageUsage: StorageUsage
  contentRepositoryStorageUsage: StorageUsage[]
  provenanceRepositoryStorageUsage: StorageUsage[]
  garbageCollection: GarbageCollection[]
  statsLastRefreshed?: string
  versionInfo?: {
    niFiVersion: string
    javaVendor?: string
    javaVersion?: string
    osName?: string
    osVersion?: string
    osArchitecture?: string
    buildTag?: string
    buildTimestamp?: string
  }
}

export interface ClusterNode {
  nodeId: string
  address: string
  apiPort: number
  status: 'CONNECTED' | 'CONNECTING' | 'DISCONNECTED' | 'DISCONNECTING' | 'OFFLOADING' | 'OFFLOADED' | string
  heartbeat?: string
  connectionRequested?: string
  roles?: string[]
  activeThreadCount?: number
  queued?: string
  nodeStartTime?: string
}

export type ServiceState = 'ENABLED' | 'ENABLING' | 'DISABLED' | 'DISABLING'

export interface ReferencingComponentEntity {
  id: string
  revision?: Revision
  component: {
    id: string
    groupId?: string
    name: string
    type?: string
    referenceType: 'Processor' | 'ControllerService' | 'ReportingTask' | 'FlowRegistryClient' | string
    state?: string
    activeThreadCount?: number
  }
}

export interface ControllerServiceEntity {
  id: string
  parentGroupId?: string
  revision: Revision
  bulletins?: BulletinEntity[]
  component: {
    id: string
    parentGroupId?: string
    name: string
    type: string
    bundle?: { group: string; artifact: string; version: string }
    state: ServiceState
    comments?: string
    properties?: Record<string, string | null>
    descriptors?: Record<string, PropertyDescriptor>
    referencingComponents?: ReferencingComponentEntity[]
    validationErrors?: string[]
    validationStatus?: 'VALID' | 'INVALID' | 'VALIDATING'
  }
  status?: { runStatus?: string; validationStatus?: string }
}

export interface ParameterEntity {
  canWrite?: boolean
  parameter: {
    name: string
    description?: string
    sensitive: boolean
    value: string | null
    provided?: boolean
    inherited?: boolean
    referencingComponents?: { component: { id: string; name: string; processGroupId?: string; referenceType?: string } }[]
  }
}

export interface ParameterContextEntity {
  id: string
  revision: Revision
  component: {
    id: string
    name: string
    description?: string
    parameters: ParameterEntity[]
    boundProcessGroups?: { id: string; component?: { id: string; name: string } }[]
    inheritedParameterContexts?: { id: string; component?: { id: string; name: string } }[]
    parameterProviderConfiguration?: unknown
  }
}

export interface ReportingTaskEntity {
  id: string
  revision: Revision
  bulletins?: BulletinEntity[]
  component: {
    id: string
    name: string
    type: string
    state: 'RUNNING' | 'STOPPED' | 'DISABLED'
    schedulingPeriod?: string
    schedulingStrategy?: string
    validationErrors?: string[]
    validationStatus?: string
    comments?: string
    activeThreadCount?: number
  }
  status?: { runStatus?: string; activeThreadCount?: number }
}

export interface RegistryClientEntity {
  id: string
  revision: Revision
  component: {
    id: string
    name: string
    type: string
    description?: string
    properties?: Record<string, string | null>
    validationErrors?: string[]
  }
}

export interface TenantRef {
  id: string
  component: { id: string; identity: string }
}

export interface UserEntity {
  id: string
  component: {
    id: string
    identity: string
    configurable?: boolean
    userGroups?: TenantRef[]
    accessPolicies?: { id: string; component: { resource: string; action: 'read' | 'write'; configurable?: boolean } }[]
  }
}

export interface UserGroupEntity {
  id: string
  component: {
    id: string
    identity: string
    configurable?: boolean
    users?: TenantRef[]
    accessPolicies?: { id: string; component: { resource: string; action: 'read' | 'write' } }[]
  }
}

export interface ControllerConfig {
  maxTimerDrivenThreadCount: number
}

// ---------------------------------------------------------------- logs (Flowlens log service)

export interface LogFile {
  name: string
  size?: number
  modified?: string
}

export interface LogSourceInfo {
  available: boolean
  /** "directory", "docker" or "demo" */
  kind?: string
  detail?: string
  files: LogFile[]
}

// ---------------------------------------------------------------- status history

export interface StatusHistoryPoint {
  timestamp: number
  statusMetrics: Record<string, number>
}

export interface StatusHistory {
  generated?: string
  fieldDescriptors?: { field: string; label: string; description?: string; formatter?: 'COUNT' | 'DATA_SIZE' | 'DURATION' | string }[]
  aggregateSnapshots: StatusHistoryPoint[]
}
