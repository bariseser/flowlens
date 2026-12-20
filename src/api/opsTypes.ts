// NiFi 2.x REST entities for queue inspection, provenance and flow design.

export interface FlowFileSummary {
  uuid: string
  filename?: string
  position?: number
  size: number
  queuedDuration?: number
  lineageDuration?: number
  penaltyExpiresIn?: number
  penalized?: boolean
  clusterNodeId?: string
  clusterNodeAddress?: string
}

export interface FlowFileDetail extends FlowFileSummary {
  mimeType?: string
  attributes: Record<string, string>
  contentClaimContainer?: string
  contentClaimSection?: string
  contentClaimIdentifier?: string
  contentClaimOffset?: number
  contentClaimFileSize?: string
}

export interface FlowFileContent {
  text: string
  truncated: boolean
  mimeType?: string
  binary: boolean
}

export interface ProvenanceEvent {
  id: string
  eventId: number
  eventTime: string
  eventType: string
  flowFileUuid: string
  fileSize: string
  fileSizeBytes: number
  componentId: string
  componentName: string
  componentType?: string
  groupId?: string
  details?: string
  replayAvailable?: boolean
  replayExplanation?: string
  attributes?: { name: string; value: string | null; previousValue?: string | null }[]
  relationship?: string
}

export interface ProcessorTypeInfo {
  type: string
  bundle: { group: string; artifact: string; version: string }
  description?: string
  tags?: string[]
  restricted?: boolean
  deprecationReason?: string
}
