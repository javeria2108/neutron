import { connectionError, isBroker, scheduledDefaults, serviceKinds, simulationLimits, supportsCacheLookup, type Dependency, type Scenario } from '../model/scenario'

export class SimulationError extends Error {}

function integer(value: number, min: number, max: number, label: string) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new SimulationError(`${label} must be an integer between ${min} and ${max}.`)
  }
}

export function validateRun(scenario: Scenario) {
  validateTopology(scenario)
  for (const node of scenario.nodes.filter(node => isBroker(node.kind))) {
    const consumers = scenario.edges.filter(edge => edge.source === node.id)
      .map(edge => scenario.nodes.find(item => item.id === edge.target)!.kind)
    if (!consumers.includes('Worker') || consumers.filter(kind => kind === 'Dead Letter Queue').length > 1 ||
        consumers.some(kind => kind !== 'Worker' && kind !== 'Dead Letter Queue')) {
      throw new SimulationError('Connect ' + node.name + ' to at least one Worker and optionally one Dead Letter Queue.')
    }
  }
}

export function validateTopology(scenario: Scenario, allowIncomplete = false) {
  const { nodes, edges, workload } = scenario
  integer(nodes.length, 1, 20, 'Component count')
  if (scenario.schemaVersion !== 1) throw new SimulationError('Unsupported scenario version.')
  for (const fault of scenario.faults) {
    if (fault.kind !== 'outage' || !nodes.some(node => node.id === fault.targetId)) {
      throw new SimulationError('An outage must target an existing component.')
    }
    integer(fault.startMs, 0, workload.durationMs - 1, 'Outage start')
    integer(fault.endMs, fault.startMs + 1, simulationLimits.virtualTimeMs, 'Outage end')
  }
  if (nodes.filter(node => node.kind === 'Gateway').length !== 1 ||
      !nodes.some(node => node.kind === 'Gateway' && node.id === workload.rootId)) {
    throw new SimulationError('Select one gateway as the workload root.')
  }
  for (const items of [nodes, edges]) {
    if (new Set(items.map(item => item.id)).size !== items.length || items.some(item => !item.id)) {
      throw new SimulationError('Every component and dependency needs a unique ID within its collection.')
    }
  }
  for (const node of nodes) {
    if (!node.name.trim() || !serviceKinds.includes(node.kind)) throw new SimulationError('Invalid component name or type.')
    integer(node.processingLatencyMs, ...simulationLimits.processingLatencyMs, node.name + ' latency')
    for (const [value, kind, min, max, label] of [
      [node.rateLimit, 'Rate Limiter', 1, 10000, 'request budget'],
      [node.rateWindowMs, 'Rate Limiter', 1, 600000, 'rate window'],
      [node.scheduleIntervalMs, 'Scheduler', 100, 600000, 'schedule interval'],
    ] as const) {
      if (value === undefined) continue
      if (node.kind !== kind) throw new SimulationError(label + ' belongs on a ' + kind + '.')
      integer(value, min, max, node.name + ' ' + label)
    }
    if (node.shardKeyCount !== undefined) {
      if (node.kind !== 'Sharded Store') throw new SimulationError('Simulated key count belongs on a Sharded Store.')
      integer(node.shardKeyCount, ...simulationLimits.shardKeyCount, node.name + ' simulated key count')
    }
    if (node.replicationLagMs !== undefined) {
      if (node.kind !== 'Read Replica') throw new SimulationError('Replication lag belongs on a Read Replica.')
      integer(node.replicationLagMs, ...simulationLimits.replicationLagMs, node.name + ' replication lag')
    }
    if (node.storageOperation !== undefined && (node.kind !== 'Object Storage' ||
        (node.storageOperation !== 'read' && node.storageOperation !== 'write'))) {
      throw new SimulationError('Storage operation must be read or write on an Object Storage node.')
    }
    for (const [value, limits, label] of [
      [node.objectSizeKiB, simulationLimits.objectSizeKiB, 'object size'],
      [node.readKiBPerSecond, simulationLimits.storageKiBPerSecond, 'read throughput'],
      [node.writeKiBPerSecond, simulationLimits.storageKiBPerSecond, 'write throughput'],
    ] as const) {
      if (value === undefined) continue
      if (node.kind !== 'Object Storage') throw new SimulationError('Transfer settings belong on Object Storage nodes.')
      integer(value, ...limits, node.name + ' ' + label)
    }
    integer(node.maxConcurrent, ...simulationLimits.maxConcurrent, node.name + ' concurrency')
    integer(node.queueCapacity, ...simulationLimits.queueCapacity, node.name + ' queue capacity')
    if (!Number.isFinite(node.baseFailureRate) || node.baseFailureRate < 0 || node.baseFailureRate > 1) {
      throw new SimulationError(node.name + ' failure probability must be between 0 and 1.')
    }
    if (node.cacheHitRate !== undefined && (!supportsCacheLookup(node.kind) ||
        !Number.isFinite(node.cacheHitRate) || node.cacheHitRate < 0 || node.cacheHitRate > 1)) {
      throw new SimulationError(node.name + ' hit probability must be between 0 and 1 and belongs on Cache or CDN nodes.')
    }
    if (node.joinRequiredSuccesses !== undefined) {
      if (node.kind !== 'Join') throw new SimulationError('A success quorum belongs on a Join.')
      integer(node.joinRequiredSuccesses, 0, 8, node.name + ' success quorum')
    }
  }
  const validated: Dependency[] = []
  for (const edge of edges) {
    const error = connectionError(nodes, validated, edge.source, edge.target)
    if (error) throw new SimulationError(error)
    integer(edge.timeoutMs, ...simulationLimits.timeoutMs, 'Dependency timeout')
    integer(edge.maxRetries, ...simulationLimits.maxRetries, 'Retry limit')
    integer(edge.retryBackoffMs, ...simulationLimits.retryBackoffMs, 'Retry backoff')
    const policy = edge.circuitBreaker
    if (policy) {
      integer(policy.failureThreshold, 1, 10000, 'Breaker failure threshold')
      integer(policy.windowMs, 1, 60000, 'Breaker rolling window')
      integer(policy.openDurationMs, 1, 60000, 'Breaker open duration')
      integer(policy.halfOpenMaxProbes, 1, 100, 'Breaker probe limit')
    }
    validated.push(edge)
  }
  integer(workload.durationMs, 1, simulationLimits.virtualTimeMs, 'Workload duration')
  if (!Number.isFinite(workload.arrivalRatePerSecond) || workload.arrivalRatePerSecond < 0 || workload.arrivalRatePerSecond > 1000) {
    throw new SimulationError('Arrival rate must be between 0 and 1000 requests per second.')
  }
  integer(workload.seed, 0, 0xffffffff, 'Seed')
  integer(Math.ceil(workload.durationMs * workload.arrivalRatePerSecond / 1000), 0, simulationLimits.requestCount, 'Request count')
  const scheduledCount = nodes.filter(node => node.kind === 'Scheduler')
    .reduce((sum, node) => sum + Math.ceil(workload.durationMs / (node.scheduleIntervalMs ?? scheduledDefaults.scheduleIntervalMs)), 0)
  if (!allowIncomplete) integer(scheduledCount, 0, simulationLimits.requestCount, 'Scheduled trigger count')
  if (allowIncomplete) return
  const disconnected = nodes.find(node => node.id !== workload.rootId && !edges.some(edge => edge.target === node.id))
  if (disconnected) throw new SimulationError(`Connect ${disconnected.name} to the gateway path before running.`)
  const unrouted = nodes.find(node => (node.kind === 'Load Balancer' || node.kind === 'Regional Router') &&
    !edges.some(edge => edge.source === node.id))
  if (unrouted) throw new SimulationError('Connect ' + unrouted.name + ' to at least one routing target.')
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    if (node.kind === 'Scheduler') {
      const links = edges.filter(edge => edge.target === node.id)
      if (links.length !== 1 || links[0].source !== workload.rootId || !edges.some(edge => edge.source === node.id)) {
        throw new SimulationError(node.name + ' needs a gateway link and at least one scheduled target.')
      }
    }
    if (node.kind === 'Dead Letter Queue' && edges.some(edge =>
      edge.source === node.id || (edge.target === node.id && !isBroker(byId.get(edge.source)!.kind)))) {
      throw new SimulationError('Dead Letter Queue nodes are terminal and only accept broker links.')
    }
    if (node.kind === 'CDN' && edges.filter(edge => edge.source === node.id).length !== 1) {
      throw new SimulationError(node.name + ' must connect directly to exactly one origin.')
    }
    if (node.kind === 'Sharded Store') {
      const partitions = edges.filter(edge => edge.source === node.id)
      if (partitions.length < 2 || partitions.some(edge => byId.get(edge.target)?.kind !== 'Database')) {
        throw new SimulationError(node.name + ' must connect directly to at least two Database partitions.')
      }
    }
    if (node.kind === 'Replica Pool') {
      const instances = edges.filter(edge => edge.source === node.id)
      if (!instances.length || instances.some(edge => byId.get(edge.target)?.kind !== 'Service')) {
        throw new SimulationError(node.name + ' must connect directly to one or more Service instances.')
      }
    }
    if (node.kind === 'Read Replica') {
      const links = edges.filter(edge => edge.source === node.id)
      if (links.length !== 1 || byId.get(links[0].target)?.kind !== 'Database') {
        throw new SimulationError(node.name + ' must connect directly to exactly one primary Database.')
      }
    }
    if (node.kind === 'Join') {
      const incoming = edges.filter(edge => edge.target === node.id)
      if (incoming.length !== 1 || byId.get(incoming[0].source)?.kind !== 'Parallel Fan-out') {
        throw new SimulationError(node.name + ' must connect directly from exactly one Parallel Fan-out.')
      }
    }
    if (node.kind === 'Parallel Fan-out') {
      const outgoing = edges.filter(edge => edge.source === node.id)
      const joins = outgoing.filter(edge => byId.get(edge.target)?.kind === 'Join')
      const branches = outgoing.length - joins.length
      if (branches < 2 || joins.length > 1) {
        throw new SimulationError(node.name + ' requires at least two branches and supports one optional Join.')
      }
      if (joins.length && (byId.get(joins[0].target)?.joinRequiredSuccesses ?? 0) > branches) {
        throw new SimulationError('Join success quorum cannot exceed the number of branches.')
      }
    }
  }
}
