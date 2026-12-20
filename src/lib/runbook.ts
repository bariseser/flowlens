// Known NiFi problems and what usually fixes them. Matched against bulletins, validation
// errors and log messages; shown as "Suggested fix" next to the error.

export interface Advice {
  id: string
  title: string
  steps: string[]
}

const RULES: { test: RegExp; advice: Advice }[] = [
  {
    test: /SlowDown|reduce your request rate|Status Code: 503|ThrottlingException|TooManyRequests|\b429\b/i,
    advice: {
      id: 'throttled',
      title: 'The remote service is throttling requests',
      steps: [
        'Lower Concurrent Tasks on this processor (Scheduling tab) so fewer requests run in parallel.',
        'Give the failure route a back-off: route failure back to the processor and set a Penalty Duration (e.g. 30 sec), or use the connection\'s retry settings.',
        'For S3, spread object keys across more prefixes; for HTTP APIs, check the provider\'s rate limit.',
      ],
    },
  },
  {
    test: /is required|is invalid because/i,
    advice: {
      id: 'required',
      title: 'A required setting is missing',
      steps: ['Open the Properties tab and fill in the fields marked with a red asterisk.', 'If the property points to a controller service, make sure that service exists and is enabled (Admin → Controller services).'],
    },
  },
  {
    test: /not connected to any component and is not auto-terminated/i,
    advice: {
      id: 'relationship',
      title: 'A relationship has nowhere to go',
      steps: ['Connect the relationship to the next component, or tick "auto-terminate" on the Relationships tab if that data can be dropped.'],
    },
  },
  {
    test: /Connection refused|UnknownHost|No route to host|Name or service not known|connect timed out|ConnectException/i,
    advice: {
      id: 'unreachable',
      title: 'NiFi cannot reach the target system',
      steps: ['Check host name and port in the processor or its controller service.', 'From the NiFi host, test the connection (e.g. `nc -vz host port`); firewalls and DNS are the usual cause.', 'If the target is down, stop the processor so data waits in the queue instead of failing.'],
    },
  },
  {
    test: /Read timed out|SocketTimeoutException|timed out waiting/i,
    advice: {
      id: 'timeout',
      title: 'The remote side is slow to answer',
      steps: ['Increase the read/socket timeout on the processor or service.', 'Reduce batch size so each request does less work.', 'Check the remote system\'s latency and load.'],
    },
  },
  {
    test: /PKIX|SSLHandshake|certificate|unable to find valid certification path/i,
    advice: {
      id: 'tls',
      title: 'TLS certificate is not trusted',
      steps: ['Add the server\'s CA certificate to the truststore of the SSL Context Service the processor uses.', 'Check that the host name matches the certificate (SAN).'],
    },
  },
  {
    test: /Authentication|Unauthorized|\b401\b|\b403\b|Access Denied|InvalidAccessKeyId|SignatureDoesNotMatch|permission denied/i,
    advice: {
      id: 'auth',
      title: 'Credentials were rejected',
      steps: ['Check the user, password, key or token in the processor\'s credentials service.', 'If secrets come from a parameter context, verify the sensitive parameter value (Admin → Parameter contexts).', 'Confirm the account has permission for this bucket, topic or table.'],
    },
  },
  {
    test: /OutOfMemoryError|Java heap space|GC overhead limit/i,
    advice: {
      id: 'oom',
      title: 'NiFi ran out of memory',
      steps: ['Look for processors holding large content in memory (e.g. MergeContent with huge bins, SplitJson on very large arrays) and reduce their batch or bin sizes.', 'Use record-oriented processors that stream instead of loading whole FlowFiles.', 'Raise -Xmx in conf/bootstrap.conf only after that; check Admin → System for heap trends.'],
    },
  },
  {
    test: /No space left on device|content repository.*full|Unable to write flowfile content/i,
    advice: {
      id: 'disk',
      title: 'A repository disk is full',
      steps: ['Check Admin → System for repository usage.', 'Lower nifi.content.repository.archive.max.retention.period / max.usage.percentage to free archived content.', 'Empty queues that hold data you no longer need.'],
    },
  },
  {
    test: /is not valid JSON|Unexpected character|JsonParseException|Failed to parse|MalformedRecordException|SchemaNotFound|expected .* but was/i,
    advice: {
      id: 'format',
      title: 'Incoming data doesn\'t match the expected format',
      steps: ['List the queue in front of the processor and inspect a FlowFile\'s content.', 'Route the parse failure / invalid relationship to a quarantine queue instead of dropping it.', 'If the schema changed upstream, update the Record Reader\'s schema or allow extra fields.'],
    },
  },
  {
    test: /back ?pressure|Back pressure is active/i,
    advice: {
      id: 'backpressure',
      title: 'Back pressure is holding the upstream component',
      steps: ['Find why the downstream processor is slow: is it stopped, invalid, or erroring?', 'Add Concurrent Tasks to the downstream processor if the target system can take more load.', 'Only raise the connection\'s thresholds if the extra queued data fits on disk.'],
    },
  },
]

export function adviseFor(message: string | undefined | null): Advice | null {
  if (!message) return null
  for (const r of RULES) if (r.test.test(message)) return r.advice
  return null
}

/** Unique advice for a list of messages, in the order the rules first match. */
export function adviseForAll(messages: (string | undefined | null)[]): Advice[] {
  const seen = new Set<string>()
  const out: Advice[] = []
  for (const m of messages) {
    const a = adviseFor(m)
    if (a && !seen.has(a.id)) {
      seen.add(a.id)
      out.push(a)
    }
  }
  return out
}
