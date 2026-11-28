// A model identifier describes the execution semantics available to a generated graph.
// Recognizing an architecture term alone does not make it executable.
function entry<const K extends string, const M extends 'request-response' | 'background' | 'planned'>(
  kind: K, model: M, description: string, aliases: readonly string[],
) {
  return { kind, model, description, aliases }
}

export const componentCatalog = [
  entry('Gateway', 'request-response', 'Entry point for simulated traffic. Calls each configured dependency in sequence.', ['API gateway', 'ingress']),
  entry('Service', 'request-response', 'Processes requests with bounded concurrency and waits for downstream calls.', ['application server', 'microservice']),
  entry('Database', 'request-response', 'Models storage call latency, capacity and failure. Reads and writes share one behavior.', ['PostgreSQL', 'SQL database']),
  entry('Cache', 'request-response', 'Serves hits locally and forwards misses to connected dependencies using a configured hit probability.', ['Redis', 'Memcached']),
  entry('External API', 'request-response', 'Models latency, saturation and failure at a remote provider.', ['third-party API', 'payment provider']),
  entry('Message Queue', 'background', 'Buffers published jobs until a consumer acknowledges them. Unacknowledged work can be redelivered.', ['SQS', 'job queue']),
  entry('Worker', 'background', 'Consumes queued jobs independently of the original request.', ['background worker', 'consumer']),
  entry('Pub/Sub Topic', 'background', 'Delivers a publication to independent subscriptions.', ['SNS', 'event topic']),
  entry('Event Stream', 'background', 'Retains an ordered partition with independent offsets for each connected Worker.', ['Kafka', 'Kinesis']),
  entry('Dead Letter Queue', 'planned', 'Retains messages after the delivery attempt limit is exhausted.', ['DLQ']),
  entry('Load Balancer', 'request-response', 'Sends each call to one downstream target in round-robin order.', ['ALB', 'reverse proxy']),
  entry('Replica Pool', 'request-response', 'Selects an available Service instance using its own concurrency and queue capacity.', ['service replicas']),
  entry('Rate Limiter', 'planned', 'Admits or rejects requests against a configured budget and time window.', ['token bucket']),
  entry('CDN', 'request-response', 'Serves edge-cache hits locally and forwards misses to one origin.', ['edge cache', 'content delivery network']),
  entry('Object Storage', 'request-response', 'Models read or write transfer time using object size and per-operation throughput.', ['S3', 'blob storage']),
  entry('Read Replica', 'request-response', 'Serves reads from a delayed copy of a linked primary Database.', ['database replica']),
  entry('Sharded Store', 'request-response', 'Hashes simulated keys to connected Database partitions with independent availability.', ['partitioned database']),
  entry('Parallel Fan-out', 'request-response', 'Starts independent downstream calls together. An optional directly connected Join sets the success quorum.', ['scatter']),
  entry('Join', 'request-response', 'Continues after all branches succeed or a configured quorum succeeds. Connect directly from a Parallel Fan-out.', ['gather', 'fan-in']),
  entry('Scheduler', 'planned', 'Triggers independent work according to a virtual-time schedule.', ['cron', 'scheduled job']),
  entry('Regional Router', 'request-response', 'Tries downstream targets in connection order and fails over when a target call fails.', ['global traffic manager']),
] as const

export const serviceKinds = componentCatalog.map(component => component.kind)
export type ServiceKind = typeof serviceKinds[number]
