import { defaultCdnHitRate, defaultReplicationLagMs, defaultShardKeyCount, isBroker, objectStorageDefaults, scheduledDefaults, supportsCacheLookup, type Dependency, type Scenario, type ServiceNode } from '../model/scenario'
import { CircuitBreaker, type BreakerTransition } from './circuit-breaker'
import { EventQueue } from './event-queue'
import { SimulationError, validateRun } from './validate-run'

type Outcome = 'success' | 'failed' | 'timeout' | 'rejected'
type Kind = BreakerTransition | 'outage-hit' | 'fast-fail' | 'arrival' | 'service-start' | 'service-complete' | 'service-finished' | 'queued' | 'queue-drop'
  | 'attempt' | 'timeout' | 'response' | 'retry' | 'late-response' | 'root-finished' | 'job-accepted' | 'job-finished'
  | 'cache-hit' | 'cache-miss' | 'route-selected' | 'route-failover'
  | 'fan-out-start' | 'fan-out-complete'
  | 'stream-appended' | 'stream-offset-advanced'
  | 'object-read' | 'object-write'
  | 'primary-write' | 'replica-applied' | 'replica-fresh-read' | 'replica-stale-read'
  | 'pool-unavailable' | 'pool-saturated'
  | 'shard-routed' | 'shard-finished'
  | 'cdn-hit' | 'cdn-miss'
  | 'rate-limited' | 'dead-letter-retained' | 'dead-letter-dropped' | 'schedule-trigger' | 'schedule-finished'
interface TraceEvent {
  callerId?: string
  routeTargetId?: string
  streamOffset?: number
  streamConsumerId?: string
  primaryVersion?: number
  replicaVersion?: number
  shardKey?: number
  id: number
  timeMs: number
  requestId: number
  attemptId: string
  nodeId: string
  kind: Kind
  outcome?: Outcome
}
interface Call {
  callerId?: string
  node: ServiceNode
  requestId: number
  attemptId: string
  reply: (outcome: Outcome) => void
}

interface Stream {
  records: Map<number, Call>
  nextOffset: number
  retainedFrom: number
  consumers: { edge: Dependency; offset: number; active: boolean }[]
}

function seededSample(seed: number, key: string) {
  let hash = (2166136261 ^ seed) >>> 0
  for (let index = 0; index < key.length; index++) {
    hash = Math.imul(hash ^ key.charCodeAt(index), 16777619)
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  return ((hash ^ (hash >>> 13)) >>> 0) / 0x100000000
}

function freezeTree<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
  return value
}

export function runSimulation(draft: Scenario) {
  validateRun(draft)
  const scenario = structuredClone(draft)
  const { workload } = scenario
  const queue = new EventQueue<() => void>()
  const schedulers = new Set(scenario.nodes.filter(node => node.kind === 'Scheduler').map(node => node.id))
  const services = new Map(scenario.nodes.map(node => [node.id, {
    node, active: 0, waiting: [] as Call[], nextRoute: 0, version: 0,
    dependencies: scenario.edges.filter(edge => edge.source === node.id && !schedulers.has(edge.target)),
  }]))
  const replicas = new Map<string, string[]>()
  for (const [id, service] of services) {
    if (service.node.kind !== 'Read Replica') continue
    const primary = service.dependencies[0].target
    replicas.set(primary, [...(replicas.get(primary) ?? []), id])
  }
  const breakers = new Map(scenario.edges.flatMap(edge => edge.circuitBreaker
    ? [[edge.id, new CircuitBreaker(edge.circuitBreaker)] as const] : []))
  const faultTimeline: { timeMs: number; targetId: string; kind: 'outage-start' | 'outage-end' }[] = []
  const trace: TraceEvent[] = []
  const latencies: number[] = []
  const metrics = { attempted: 0, success: 0, failed: 0, timeout: 0, rejected: 0, retries: 0, queueDrops: 0, fastFailures: 0, circuitOpens: 0, jobsCompleted: 0, jobsFailed: 0, peakBacklog: 0, cacheHits: 0, cacheMisses: 0, routeFailovers: 0, peakStreamLag: 0, objectReads: 0, objectWrites: 0, primaryWrites: 0, replicaReads: 0, staleReplicaReads: 0, poolUnavailable: 0, poolSaturated: 0, shardRequests: 0, shardFailures: 0, cdnHits: 0, cdnMisses: 0 }
  let backlog = 0
  const brokers = new Map<string, { pending: number; nextConsumer: number }>()
  const deadLetters = new Map<string, number>()
  const budgets = new Map<string, { window: number; used: number }>()
  const special = { rateLimited: 0, deadLettersRetained: 0, deadLettersDropped: 0, scheduledCompleted: 0, scheduledFailed: 0 }
  const streams = new Map<string, Stream>()
  let now = 0
  let scheduled = 0

  function schedule(delay: number, priority: number, action: () => void) {
    if (++scheduled > 100000) throw new SimulationError('Event limit reached. Reduce traffic, duration or retries.')
    queue.enqueue(now + delay, priority, action)
  }

  function record(call: Call, kind: Kind, outcome?: Outcome, details?: Pick<TraceEvent, 'routeTargetId' | 'streamOffset' | 'streamConsumerId' | 'primaryVersion' | 'replicaVersion' | 'shardKey'>) {
    if (trace.length >= 200000) throw new SimulationError('Trace limit reached. Reduce the workload.')
    trace.push({ id: trace.length + 1, timeMs: now, requestId: call.requestId,
      callerId: call.callerId, attemptId: call.attemptId, nodeId: call.node.id, kind, outcome,
      ...details })
  }

  function activeOutage(targetId: string) {
    return scenario.faults.find(fault => fault.targetId === targetId && fault.startMs <= now && now < fault.endMs)
  }

  function replicateWrite(call: Call, primaryVersion: number, targets: string[]) {
    metrics.primaryWrites++
    record(call, 'primary-write', 'success', { primaryVersion })
    for (const id of targets) {
      const replica = services.get(id)!
      const apply = () => {
        const unavailable = activeOutage(id)
        if (unavailable) {
          schedule(unavailable.endMs - now, -1, apply)
          return
        }
        if (replica.version >= primaryVersion) return
        replica.version = primaryVersion
        record({ ...call, node: replica.node, callerId: call.node.id }, 'replica-applied', 'success',
          { primaryVersion: services.get(call.node.id)!.version, replicaVersion: replica.version })
      }
      schedule(replica.node.replicationLagMs ?? defaultReplicationLagMs, -1, apply)
    }
  }

  function finishDelivery(call: Call, outcome: Outcome) {
    if (outcome === 'success') metrics.jobsCompleted++
    else {
      metrics.jobsFailed++
      const link = services.get(call.node.id)!.dependencies.find(edge => services.get(edge.target)!.node.kind === 'Dead Letter Queue')
      if (link) {
        const target = services.get(link.target)!.node
        const count = deadLetters.get(target.id) ?? 0
        const retained = !activeOutage(target.id) && count < target.queueCapacity
        if (retained) {
          deadLetters.set(target.id, count + 1)
          special.deadLettersRetained++
        } else special.deadLettersDropped++
        record({ ...call, node: target, callerId: call.node.id }, retained ? 'dead-letter-retained' : 'dead-letter-dropped', outcome)
      }
    }
    record(call, 'job-finished', outcome)
  }

  function appendStream(call: Call, edges: Dependency[]): Outcome {
    let stream = streams.get(call.node.id)
    if (!stream) {
      stream = { records: new Map(), nextOffset: 0, retainedFrom: 0,
        consumers: edges.map(edge => ({ edge, offset: 0, active: false })) }
      streams.set(call.node.id, stream)
    }
    if (stream.records.size >= call.node.queueCapacity) {
      metrics.queueDrops++
      record(call, 'queue-drop', 'rejected')
      return 'rejected'
    }
    const offset = stream.nextOffset++
    stream.records.set(offset, call)
    backlog += stream.consumers.length
    metrics.peakBacklog = Math.max(metrics.peakBacklog, backlog)
    metrics.peakStreamLag = Math.max(metrics.peakStreamLag, stream.nextOffset - stream.retainedFrom)
    record(call, 'stream-appended', undefined, { streamOffset: offset })
    for (const consumer of stream.consumers) scheduleStreamConsumer(stream, consumer)
    return 'success'
  }

  function scheduleStreamConsumer(stream: Stream, consumer: Stream['consumers'][number]) {
    const call = stream.records.get(consumer.offset)
    if (!call || consumer.active) return
    consumer.active = true
    const { edge, offset } = consumer
    const dispatch = () => {
      const unavailable = activeOutage(edge.target)
      if (unavailable) {
        schedule(unavailable.endMs - now, 2, dispatch)
        return
      }
      backlog--
      attempt(call, edge, 0, outcome => {
        finishDelivery(call, outcome)
        consumer.offset++
        consumer.active = false
        record(call, 'stream-offset-advanced', outcome, { streamOffset: offset, streamConsumerId: edge.target })
        const retainFrom = Math.min(...stream.consumers.map(item => item.offset))
        while (stream.retainedFrom < retainFrom) stream.records.delete(stream.retainedFrom++)
        scheduleStreamConsumer(stream, consumer)
      })
    }
    schedule(0, 2, dispatch)
  }

  function admit(call: Call) {
    const service = services.get(call.node.id)!
    if (service.active < call.node.maxConcurrent) return start(call)
    if (service.waiting.length < call.node.queueCapacity) {
      service.waiting.push(call)
      record(call, 'queued')
      return
    }
    metrics.queueDrops++
    record(call, 'queue-drop', 'rejected')
    call.reply('rejected')
  }

  function publish(call: Call, consumers: Dependency[]): Outcome {
    const broker = brokers.get(call.node.id) ?? { pending: 0, nextConsumer: 0 }
    brokers.set(call.node.id, broker)
    const deliveries = call.node.kind === 'Pub/Sub Topic'
      ? consumers : [consumers[broker.nextConsumer % consumers.length]]
    if (broker.pending + deliveries.length > call.node.queueCapacity) {
      metrics.queueDrops++
      record(call, 'queue-drop', 'rejected')
      return 'rejected'
    }
    broker.nextConsumer++
    for (const edge of deliveries) {
      broker.pending++
      backlog++
      metrics.peakBacklog = Math.max(metrics.peakBacklog, backlog)
      record(call, 'job-accepted')
      function dispatch() {
        const unavailable = activeOutage(edge.target)
        if (unavailable) {
          schedule(unavailable.endMs - now, 2, dispatch)
          return
        }
        broker.pending--
        backlog--
        attempt(call, edge, 0, outcome => finishDelivery(call, outcome))
      }
      schedule(0, 2, dispatch)
    }
    return 'success'
  }

  function start(call: Call) {
    const service = services.get(call.node.id)!
    service.active++
    record(call, 'service-start')
    let nextEdge = 0

    function advance(outcome: Outcome) {
      const broker = isBroker(call.node.kind)
      if (broker && outcome === 'success') {
        outcome = publish(call, service.dependencies.filter(edge => services.get(edge.target)!.node.kind === 'Worker'))
      }
      const dependency = broker ? undefined : service.dependencies[nextEdge++]
      if (outcome === 'success' && dependency) {
        attempt(call, dependency, 0, advance)
        return
      }
      finish(outcome)
    }

    function finish(outcome: Outcome) {
      service.active--
      const targets = replicas.get(call.node.id)
      if (outcome === 'success' && targets) replicateWrite(call, ++service.version, targets)
      record(call, 'service-finished', outcome)
      const waiting = service.waiting.shift()
      if (waiting) start(waiting)
      call.reply(outcome)
    }

    function route(index: number, previous?: Outcome) {
      const dependency = service.dependencies[index]
      if (!dependency) return finish(previous ?? 'failed')
      if (previous) metrics.routeFailovers++
      record(call, previous ? 'route-failover' : 'route-selected', previous, { routeTargetId: dependency.target })
      attempt(call, dependency, 0, outcome => {
        if (outcome === 'success' || call.node.kind !== 'Regional Router') finish(outcome)
        else route(index + 1, outcome)
      })
    }

    function dispatchPool() {
      const count = service.dependencies.length
      let selected = -1
      let lowestLoad = Infinity
      let online = false
      for (let offset = 0; offset < count; offset++) {
        const index = (service.nextRoute + offset) % count
        const target = services.get(service.dependencies[index].target)!
        if (activeOutage(target.node.id)) continue
        online = true
        if (target.active >= target.node.maxConcurrent && target.waiting.length >= target.node.queueCapacity) continue
        const load = target.waiting.length + target.active / target.node.maxConcurrent
        if (load < lowestLoad) {
          lowestLoad = load
          selected = index
        }
      }
      if (selected >= 0) {
        service.nextRoute = (selected + 1) % count
        return route(selected)
      }
      if (online) metrics.poolSaturated++
      else metrics.poolUnavailable++
      record(call, online ? 'pool-saturated' : 'pool-unavailable', 'rejected')
      finish('rejected')
    }

    function dispatchShard() {
      const shardKey = (call.requestId - 1) % (call.node.shardKeyCount ?? defaultShardKeyCount)
      const sample = seededSample(workload.seed, JSON.stringify(['shard', call.node.id, shardKey]))
      const partition = service.dependencies[Math.floor(sample * service.dependencies.length)]
      const details = { shardKey, routeTargetId: partition.target }
      metrics.shardRequests++
      record(call, 'shard-routed', undefined, details)
      attempt(call, partition, 0, outcome => {
        if (outcome !== 'success') metrics.shardFailures++
        record(call, 'shard-finished', outcome, details)
        finish(outcome)
      })
    }

    function fanOut() {
      const join = service.dependencies.find(edge => services.get(edge.target)?.node.kind === 'Join')
      const branches = service.dependencies.filter(edge => edge !== join)
      const required = (join && services.get(join.target)?.node.joinRequiredSuccesses) || branches.length
      let remaining = branches.length
      let successes = 0
      let firstFailure: Outcome | undefined
      let settled = false
      record(call, 'fan-out-start')
      for (const branch of branches) attempt(call, branch, 0, outcome => {
        if (settled) return
        remaining--
        if (outcome === 'success') successes++
        else firstFailure ??= outcome
        if (successes >= required || remaining === 0) {
          settled = true
          const result = successes >= required ? 'success' : firstFailure ?? 'failed'
          record(call, 'fan-out-complete', result)
          if (join && result === 'success') attempt(call, join, 0, finish)
          else finish(result)
        }
      })
    }

    const outage = activeOutage(call.node.id)
    if (outage) record(call, 'outage-hit')
    const failed = outage || seededSample(workload.seed, call.attemptId) < call.node.baseFailureRate
    const storage = call.node.kind === 'Object Storage'
    const writing = (call.node.storageOperation ?? objectStorageDefaults.storageOperation) === 'write'
    const throughput = writing ? call.node.writeKiBPerSecond ?? objectStorageDefaults.writeKiBPerSecond
      : call.node.readKiBPerSecond ?? objectStorageDefaults.readKiBPerSecond
    const transferMs = storage && !failed
      ? Math.ceil(1000 * (call.node.objectSizeKiB ?? objectStorageDefaults.objectSizeKiB) / throughput) : 0
    schedule(call.node.processingLatencyMs + transferMs, 0, () => {
      record(call, 'service-complete', failed ? 'failed' : 'success')
      if (call.node.kind === 'Read Replica') {
        if (!failed) {
          const primaryVersion = services.get(service.dependencies[0].target)!.version
          const stale = service.version < primaryVersion
          metrics.replicaReads++
          if (stale) metrics.staleReplicaReads++
          record(call, stale ? 'replica-stale-read' : 'replica-fresh-read', 'success',
            { primaryVersion, replicaVersion: service.version })
        }
        return finish(failed ? 'failed' : 'success')
      }
      if (storage) {
        record(call, writing ? 'object-write' : 'object-read', failed ? 'failed' : 'success')
        if (!failed) metrics[writing ? 'objectWrites' : 'objectReads']++
      }
      if (!failed && call.node.kind === 'Load Balancer') {
        const index = service.nextRoute
        service.nextRoute = (index + 1) % service.dependencies.length
        return route(index)
      }
      if (!failed && call.node.kind === 'Regional Router') return route(0)
      if (!failed && call.node.kind === 'Replica Pool') return dispatchPool()
      if (!failed && call.node.kind === 'Sharded Store') return dispatchShard()
      if (!failed && call.node.kind === 'Parallel Fan-out') return fanOut()
      if (!failed && call.node.kind === 'Event Stream') {
        return finish(appendStream(call, service.dependencies.filter(edge => services.get(edge.target)!.node.kind === 'Worker')))
      }
      if (!failed && call.node.kind === 'Rate Limiter') {
        const window = Math.floor(now / (call.node.rateWindowMs ?? scheduledDefaults.rateWindowMs))
        const previous = budgets.get(call.node.id)
        const budget = previous?.window === window ? previous : { window, used: 0 }
        budgets.set(call.node.id, budget)
        if (budget.used >= (call.node.rateLimit ?? scheduledDefaults.rateLimit)) {
          special.rateLimited++
          record(call, 'rate-limited', 'rejected')
          return finish('rejected')
        }
        budget.used++
      }
      if (!failed && supportsCacheLookup(call.node.kind)) {
        const cdn = call.node.kind === 'CDN'
        const hit = seededSample(workload.seed, JSON.stringify(['cache', call.node.id, call.requestId])) <
          (call.node.cacheHitRate ?? (cdn ? defaultCdnHitRate : 0))
        record(call, `${cdn ? 'cdn' : 'cache'}-${hit ? 'hit' : 'miss'}`)
        if (hit) {
          metrics[cdn ? 'cdnHits' : 'cacheHits']++
          nextEdge = service.dependencies.length
        } else {
          metrics[cdn ? 'cdnMisses' : 'cacheMisses']++
        }
      }
      advance(failed ? 'failed' : 'success')
    })
  }

  function attempt(parent: Call, edge: Dependency, retry: number, resume: (outcome: Outcome) => void) {
    let pending = true
    const child: Call = {
      callerId: parent.node.id, node: services.get(edge.target)!.node, requestId: parent.requestId,
      attemptId: `${parent.attemptId}/${edge.target}#${retry}`,
      reply(outcome) {
        if (!pending) return record(child, 'late-response', outcome)
        settle('response', outcome)
      },
    }
    const breaker = breakers.get(edge.id)
    const epoch = breaker?.enter(now, event => record(child, event))
    if (epoch === null) {
      metrics.fastFailures++
      record(child, 'fast-fail', 'rejected')
      resume('rejected')
      return
    }
    function settle(kind: 'timeout' | 'response', outcome: Outcome) {
      pending = false
      record(child, kind, outcome)
      if (breaker && typeof epoch === 'number') {
        const transition = breaker.finish(epoch, now, outcome)
        if (transition) record(child, transition)
        if (transition === 'circuit-open') metrics.circuitOpens++
      }
      if (outcome !== 'success' && retry < edge.maxRetries) {
        schedule(edge.retryBackoffMs, 2, () => {
          metrics.retries++
          record(child, 'retry')
          attempt(parent, edge, retry + 1, resume)
        })
      } else {
        resume(outcome)
      }
    }
    record(child, 'attempt')
    schedule(edge.timeoutMs, 1, () => { if (pending) settle('timeout', 'timeout') })
    admit(child)
  }

  const count = Math.ceil(workload.durationMs * workload.arrivalRatePerSecond / 1000)
  function arrive(index: number) {
    const arrivalMs = now
    const root: Call = {
      node: services.get(workload.rootId)!.node, requestId: index + 1, attemptId: String(index + 1),
      reply(outcome) {
        metrics[outcome]++
        if (outcome === 'success') latencies.push(now - arrivalMs)
        record(root, 'root-finished', outcome)
      },
    }
    metrics.attempted++
    record(root, 'arrival')
    admit(root)
    if (index + 1 < count) {
      const next = Math.floor((index + 1) * 1000 / workload.arrivalRatePerSecond)
      schedule(next - now, 3, () => arrive(index + 1))
    }
  }
  for (const fault of scenario.faults) {
    schedule(fault.startMs, -1, () => faultTimeline.push({ timeMs: now, targetId: fault.targetId, kind: 'outage-start' }))
    schedule(fault.endMs, -1, () => faultTimeline.push({ timeMs: now, targetId: fault.targetId, kind: 'outage-end' }))
  }
  if (count) schedule(0, 3, () => arrive(0))
  let scheduledRequestId = count
  for (const id of schedulers) {
    const { node } = services.get(id)!
    const interval = node.scheduleIntervalMs ?? scheduledDefaults.scheduleIntervalMs
    function trigger() {
      const requestId = ++scheduledRequestId
      const call: Call = { node, requestId, attemptId: String(requestId), reply(outcome) {
        if (outcome === 'success') special.scheduledCompleted++
        else special.scheduledFailed++
        record(call, 'schedule-finished', outcome)
      } }
      record(call, 'schedule-trigger')
      admit(call)
      if (now + interval < workload.durationMs) schedule(interval, 3, trigger)
    }
    schedule(0, 3, trigger)
  }
  for (let event = queue.dequeue(); event; event = queue.dequeue()) {
    now = event.timeMs
    event.payload()
  }
  latencies.sort((a, b) => a - b)
  const percentile = (fraction: number) => latencies[Math.ceil(fraction * latencies.length) - 1] ?? null
  return freezeTree({ engineVersion: '1.12', scenario, faultTimeline, trace,
    metrics: { ...metrics, ...special, p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99) } })
}

export type RunResult = ReturnType<typeof runSimulation>
