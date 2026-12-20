// Processor types offered by the simulated NiFi (a realistic subset of the standard bundles).
import type { PropertyDescriptor } from './types'
import type { ProcessorTypeInfo } from './opsTypes'

export interface CatalogEntry extends ProcessorTypeInfo {
  relationships: string[]
  properties: PropertyDescriptor[]
}

const req = (name: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ name, displayName: name, required: true, ...extra })
const opt = (name: string, extra: Partial<PropertyDescriptor> = {}): PropertyDescriptor => ({ name, displayName: name, required: false, ...extra })
const svc = (name: string, api: string, required = true): PropertyDescriptor => ({ name, displayName: name, required, identifiesControllerService: api })
const choice = (name: string, values: string[], def: string): PropertyDescriptor => ({ name, displayName: name, required: true, defaultValue: def, allowableValues: values.map((v) => ({ allowableValue: { displayName: v, value: v } })) })

const READER = 'org.apache.nifi.serialization.RecordReaderFactory'
const WRITER = 'org.apache.nifi.serialization.RecordSetWriterFactory'

function e(type: string, artifact: string, description: string, tags: string[], relationships: string[], properties: PropertyDescriptor[]): CatalogEntry {
  return { type, bundle: { group: 'org.apache.nifi', artifact, version: '2.7.0' }, description, tags, relationships, properties }
}

const STD = 'nifi-standard-nar'

export const CATALOG: CatalogEntry[] = [
  e('org.apache.nifi.processors.standard.GenerateFlowFile', STD, 'Creates FlowFiles with random or custom content. Useful for testing and as a trigger.', ['test', 'random', 'generate', 'load'], ['success'], [choice('Data Format', ['Binary', 'Text'], 'Text'), req('File Size', { defaultValue: '0B' }), req('Batch Size', { defaultValue: '1' }), opt('Custom Text', { supportsEl: true })]),
  e('org.apache.nifi.processors.standard.LogAttribute', STD, 'Emits attributes of the FlowFile at the specified log level.', ['attributes', 'logging'], ['success'], [choice('Log Level', ['trace', 'debug', 'info', 'warn', 'error'], 'info'), choice('Log Payload', ['true', 'false'], 'false')]),
  e('org.apache.nifi.processors.attributes.UpdateAttribute', 'nifi-update-attribute-nar', 'Updates the attributes of a FlowFile using the Attribute Expression Language.', ['attributes', 'modification', 'update', 'Attribute Expression Language'], ['success'], [choice('Store State', ['Do not store state', 'Store state locally'], 'Do not store state')]),
  e('org.apache.nifi.processors.standard.RouteOnAttribute', STD, 'Routes FlowFiles based on their attributes using the Attribute Expression Language.', ['attributes', 'routing', 'Attribute Expression Language', 'regexp'], ['unmatched'], [choice('Routing Strategy', ['Route to Property name', 'Route to matched if all match', 'Route to matched if any matches'], 'Route to Property name')]),
  e('org.apache.nifi.kafka.processors.ConsumeKafka', 'nifi-kafka-nar', 'Consumes messages from Apache Kafka.', ['kafka', 'consume', 'get', 'ingest', 'pubsub'], ['success', 'parse failure'], [svc('Kafka Connection Service', 'org.apache.nifi.kafka.service.api.KafkaConnectionService'), req('Group ID'), req('Topics'), choice('Processing Strategy', ['FLOW_FILE', 'DEMARCATOR', 'RECORD'], 'FLOW_FILE')]),
  e('org.apache.nifi.kafka.processors.PublishKafka', 'nifi-kafka-nar', 'Sends the contents of a FlowFile as messages to Apache Kafka.', ['kafka', 'put', 'send', 'publish', 'pubsub'], ['success', 'failure'], [svc('Kafka Connection Service', 'org.apache.nifi.kafka.service.api.KafkaConnectionService'), req('Topic Name', { supportsEl: true }), choice('Delivery Guarantee', ['0', '1', 'all'], 'all')]),
  e('org.apache.nifi.processors.standard.InvokeHTTP', STD, 'Interacts with HTTP endpoints. Supports GET, POST, PUT, PATCH and DELETE.', ['http', 'https', 'rest', 'client', 'api'], ['Response', 'Original', 'Failure', 'No Retry', 'Retry'], [choice('HTTP Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], 'GET'), req('HTTP URL', { supportsEl: true }), req('Connection Timeout', { defaultValue: '5 secs' }), req('Socket Read Timeout', { defaultValue: '15 secs' })]),
  e('org.apache.nifi.processors.standard.ListenHTTP', STD, 'Starts an HTTP server and listens on a given base path for incoming FlowFiles.', ['ingest', 'http', 'https', 'rest', 'listen'], ['success'], [req('Listening Port'), req('Base Path', { defaultValue: 'contentListener' })]),
  e('org.apache.nifi.processors.aws.s3.PutS3Object', 'nifi-aws-nar', 'Writes the contents of a FlowFile as an S3 object.', ['amazon', 's3', 'aws', 'archive', 'put'], ['success', 'failure'], [req('Bucket', { supportsEl: true }), req('Object Key', { defaultValue: '${filename}', supportsEl: true }), svc('AWS Credentials Provider Service', 'org.apache.nifi.processors.aws.credentials.provider.AwsCredentialsProviderService')]),
  e('org.apache.nifi.processors.aws.s3.ListS3', 'nifi-aws-nar', 'Lists S3 objects; use with FetchS3Object.', ['amazon', 's3', 'aws', 'list'], ['success'], [req('Bucket'), svc('AWS Credentials Provider Service', 'org.apache.nifi.processors.aws.credentials.provider.AwsCredentialsProviderService')]),
  e('org.apache.nifi.processors.aws.s3.FetchS3Object', 'nifi-aws-nar', 'Retrieves the contents of an S3 object.', ['amazon', 's3', 'aws', 'get', 'fetch'], ['success', 'failure'], [req('Bucket', { supportsEl: true }), req('Object Key', { defaultValue: '${filename}', supportsEl: true })]),
  e('org.apache.nifi.processors.standard.EvaluateJsonPath', STD, 'Evaluates JsonPath expressions against JSON content and writes results to attributes or content.', ['json', 'evaluate', 'jsonpath'], ['matched', 'unmatched', 'failure'], [choice('Destination', ['flowfile-content', 'flowfile-attribute'], 'flowfile-content')]),
  e('org.apache.nifi.processors.standard.SplitJson', STD, 'Splits a JSON array into one FlowFile per element.', ['json', 'split', 'jsonpath'], ['split', 'original', 'failure'], [req('JsonPath Expression')]),
  e('org.apache.nifi.processors.standard.ConvertRecord', STD, 'Converts records from one format to another (CSV, JSON, Avro, Parquet…).', ['convert', 'record', 'csv', 'json', 'avro', 'generic', 'schema'], ['success', 'failure'], [svc('Record Reader', READER), svc('Record Writer', WRITER)]),
  e('org.apache.nifi.processors.standard.QueryRecord', STD, 'Runs SQL against records in a FlowFile; each dynamic property becomes a relationship.', ['sql', 'query', 'record', 'filter', 'route'], ['original', 'failure'], [svc('Record Reader', READER), svc('Record Writer', WRITER)]),
  e('org.apache.nifi.processors.standard.ValidateRecord', STD, 'Validates records against a schema.', ['record', 'schema', 'validate'], ['valid', 'invalid', 'failure'], [svc('Record Reader', READER), svc('Record Writer', WRITER)]),
  e('org.apache.nifi.processors.standard.LookupRecord', STD, 'Enriches records by looking up values in a Lookup Service.', ['lookup', 'enrich', 'record', 'join'], ['matched', 'unmatched', 'failure'], [svc('Record Reader', READER), svc('Record Writer', WRITER), svc('Lookup Service', 'org.apache.nifi.lookup.LookupService')]),
  e('org.apache.nifi.processors.jolt.JoltTransformJSON', 'nifi-jolt-nar', 'Applies a Jolt specification to transform JSON.', ['json', 'jolt', 'transform', 'shift', 'schema'], ['success', 'failure'], [req('Jolt Specification')]),
  e('org.apache.nifi.processors.standard.PutDatabaseRecord', STD, 'Inserts, updates or deletes records in a database using JDBC.', ['sql', 'record', 'jdbc', 'put', 'database', 'update', 'insert', 'delete'], ['success', 'failure', 'retry'], [svc('Record Reader', READER), svc('Database Connection Pooling Service', 'org.apache.nifi.dbcp.DBCPService'), req('Table Name', { supportsEl: true }), choice('Statement Type', ['INSERT', 'UPDATE', 'UPSERT', 'DELETE'], 'INSERT')]),
  e('org.apache.nifi.processors.standard.ExecuteSQL', STD, 'Executes a SQL select query and writes the results as Avro.', ['sql', 'select', 'jdbc', 'query', 'database'], ['success', 'failure'], [svc('Database Connection Pooling Service', 'org.apache.nifi.dbcp.DBCPService'), opt('SQL select query', { supportsEl: true })]),
  e('org.apache.nifi.processors.standard.MergeContent', STD, 'Merges a group of FlowFiles into a single FlowFile.', ['merge', 'content', 'correlation', 'tar', 'zip', 'archive', 'concatenation'], ['merged', 'original', 'failure'], [choice('Merge Strategy', ['Bin-Packing Algorithm', 'Defragment'], 'Bin-Packing Algorithm'), req('Minimum Number of Entries', { defaultValue: '1' }), opt('Maximum Number of Entries', { defaultValue: '1000' })]),
  e('org.apache.nifi.processors.standard.ReplaceText', STD, 'Updates the content of a FlowFile by searching and replacing text.', ['text', 'update', 'change', 'replace', 'modify', 'regex'], ['success', 'failure'], [req('Search Value', { defaultValue: '(?s)(^.*$)' }), req('Replacement Value', { defaultValue: '$1', supportsEl: true })]),
  e('org.apache.nifi.processors.standard.ExtractText', STD, 'Extracts text with regular expressions into attributes.', ['evaluate', 'extract', 'text', 'regex', 'attributes'], ['matched', 'unmatched'], []),
  e('org.apache.nifi.processors.standard.PutFile', STD, 'Writes the contents of a FlowFile to the local file system.', ['put', 'local', 'copy', 'archive', 'files', 'filesystem'], ['success', 'failure'], [req('Directory', { supportsEl: true }), choice('Conflict Resolution Strategy', ['replace', 'ignore', 'fail'], 'fail')]),
  e('org.apache.nifi.processors.standard.GetFile', STD, 'Picks up files from a local directory.', ['local', 'files', 'filesystem', 'ingest', 'get', 'source'], ['success'], [req('Input Directory')]),
  e('org.apache.nifi.processors.standard.PutSFTP', STD, 'Sends FlowFiles to an SFTP server.', ['remote', 'copy', 'egress', 'put', 'sftp', 'archive', 'files'], ['success', 'reject', 'failure'], [req('Hostname', { supportsEl: true }), req('Port', { defaultValue: '22' }), req('Username')]),
  e('org.apache.nifi.processors.standard.PutEmail', STD, 'Sends an e-mail for each FlowFile.', ['email', 'put', 'notify', 'smtp'], ['success', 'failure'], [req('SMTP Hostname'), req('From'), opt('To')]),
  e('org.apache.nifi.processors.elasticsearch.PutElasticsearchRecord', 'nifi-elasticsearch-restapi-nar', 'Indexes records into Elasticsearch.', ['json', 'elasticsearch', 'elasticsearch7', 'elasticsearch8', 'put', 'index', 'record'], ['successful', 'failed', 'retry', 'original', 'errors'], [req('Index', { supportsEl: true }), svc('Client Service', 'org.apache.nifi.elasticsearch.ElasticSearchClientService'), svc('Record Reader', READER)]),
]

export const catalogEntry = (type: string) => CATALOG.find((c) => c.type === type)
