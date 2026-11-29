import type { RunResult } from '@/domain/simulation/run-simulation'

type Event = RunResult['trace'][number]
const deadlineLabels: Partial<Record<Event['kind'], string>> = {
  timeout: 'Timeout', retry: 'Retry', 'fast-fail': 'Blocked',
}

export function replayFocus(event: Event) {
  const reply = event.kind === 'response' || event.kind === 'late-response'
  const deadline = deadlineLabels[event.kind]
  const edgeLabel = event.routeTargetId ? 'Route' : event.kind === 'attempt' ? 'Call'
    : reply ? 'Reply' : deadline
  const edge = edgeLabel && (event.routeTargetId || event.callerId)
    ? { source: event.routeTargetId ? event.nodeId : event.callerId!,
        target: event.routeTargetId ?? event.nodeId, label: edgeLabel, returning: reply }
    : undefined
  return {
    nodeId: event.routeTargetId ?? event.streamConsumerId ?? ((reply || deadline) ? event.callerId ?? event.nodeId : event.nodeId),
    edge,
  }
}

export function replayPresentation(run: RunResult, event: Event) {
  const focus = replayFocus(event)
  const name = (id: string) => run.scenario.nodes.find(node => node.id === id)?.name ?? id
  const tone = event.kind === 'outage-hit' || event.kind === 'late-response' ||
    (event.outcome && event.outcome !== 'success') ? 'warning' : event.outcome === 'success' ? 'success' : 'progress'
  const part = focus.edge
    ? `${name(focus.edge.returning ? focus.edge.target : focus.edge.source)} → ${name(focus.edge.returning ? focus.edge.source : focus.edge.target)}`
    : name(focus.nodeId)
  const labels: Partial<Record<Event['kind'], string>> = {
    arrival: 'Request arrived', attempt: 'Dependency call', response: 'Dependency response',
    timeout: 'Deadline exceeded', 'late-response': 'Late reply ignored', retry: 'Retry',
    'queue-drop': 'Queue full', 'outage-hit': 'Outage encountered', 'root-finished': 'Request finished',
  }
  return { tone, target: part, label: labels[event.kind] ?? event.kind.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase()) }
}

export function firstRequestProblem(run: RunResult) {
  const failed = run.trace.find(event => event.kind === 'root-finished' && event.outcome !== 'success')
  if (!failed) return undefined
  return run.trace.find(event => event.requestId === failed.requestId && event.id < failed.id &&
    (event.kind === 'timeout' || event.kind === 'queue-drop' || event.kind === 'outage-hit' ||
      event.kind === 'rate-limited' || event.kind === 'fast-fail' || event.kind === 'pool-saturated' ||
      event.kind === 'pool-unavailable')) ?? failed
}

export function describeStep(run: RunResult, event: Event, requestLabel = 'Checkout') {
  const name = (id?: string) => run.scenario.nodes.find(node => node.id === id)?.name ?? id
  const service = name(event.nodeId)
  const caller = name(event.callerId)
  const request = `${requestLabel} #${event.requestId}`
  switch (event.kind) {
    case 'outage-hit': return `${service} started this call during its outage. This attempt will fail.`
    case 'fast-fail': return `${caller} rejected the call to ${service} at the circuit breaker.`
    case 'circuit-open': return `The circuit from ${caller} to ${service} opened.`
    case 'circuit-half-open': return `${caller} can probe ${service} for recovery.`
    case 'circuit-close': return `The probe succeeded. The circuit from ${caller} to ${service} closed.`
    case 'job-accepted': return service + ' accepted a background delivery.'
    case 'job-finished': return service + ' background delivery finished: ' + event.outcome
    case 'cache-hit': return `${service} served the request from cache.`
    case 'cache-miss': return `${service} missed the cache and continued along its configured dependencies.`
    case 'route-selected': return `${service} selected ${name(event.routeTargetId)}.`
    case 'route-failover': return `${service} tried ${name(event.routeTargetId)} after the previous route returned ${event.outcome}.`
    case 'fan-out-start': return `${service} dispatched its parallel branches.`
    case 'fan-out-complete': return event.outcome === 'success' ? `${service} reached its success threshold.` : `${service} finished without enough successful branches.`
    case 'stream-appended': return `${service} appended a record at offset ${event.streamOffset}.`
    case 'stream-offset-advanced': return `${name(event.streamConsumerId)} finished offset ${event.streamOffset} with outcome ${event.outcome}.`
    case 'object-read': return `${service} finished an object read with outcome ${event.outcome}.`
    case 'object-write': return `${service} finished an object write with outcome ${event.outcome}.`
    case 'primary-write': return `${service} committed version ${event.primaryVersion}.`
    case 'replica-applied': return `${service} applied version ${event.replicaVersion}.`
    case 'replica-stale-read':
    case 'replica-fresh-read': return `${service} read version ${event.replicaVersion} while the primary was at version ${event.primaryVersion}.`
    case 'pool-unavailable': return `${service} rejected the call because all instances were offline.`
    case 'pool-saturated': return `${service} rejected the call because online instances had no room.`
    case 'shard-routed': return `${service} assigned key ${event.shardKey} to ${name(event.routeTargetId)}.`
    case 'shard-finished': return `${name(event.routeTargetId)} finished key ${event.shardKey} with outcome ${event.outcome}.`
    case 'cdn-hit': return `${service} served the request at the edge.`
    case 'cdn-miss': return `${service} missed at the edge and sent the request to the origin.`
    case 'rate-limited': return `${service} rejected the call because its window budget was exhausted.`
    case 'dead-letter-retained': return `${service} retained the failed delivery.`
    case 'dead-letter-dropped': return `${service} could not retain the failed delivery.`
    case 'schedule-trigger': return `${service} triggered scheduled work.`
    case 'schedule-finished': return `${service} finished scheduled work with outcome ${event.outcome}.`
    case 'arrival': return `${request} arrived at ${service}.`
    case 'attempt': return `${caller} called ${service} for ${request.toLowerCase()}.`
    case 'response': return `${service} replied to ${caller} with outcome: ${event.outcome}.`
    case 'queued': return `${request} is waiting for a free slot at ${service}.`
    case 'queue-drop': return `${service} rejected the call because its queue was full.`
    case 'timeout': return `${caller} reached its deadline waiting for ${service}.`
    case 'retry': return `${caller} is retrying its call to ${service}.`
    case 'late-response': return `${service} replied after ${caller}'s deadline. The late reply was ignored.`
    case 'root-finished': return `${request} finished at ${service} with outcome: ${event.outcome}.`
    case 'service-start': return `${service} started work.`
    case 'service-complete': return `${service} completed local processing.`
    case 'service-finished': return `${service} finished its call.`
  }
}


// Index the first traversal once per checkout so rewinding only changes the step comparison.
export function indexTrail(steps: RunResult['trace']) {
  const nodes = new Map<string, number>()
  const edges = new Map<string, number>()
  steps.forEach((event, index) => {
    if (!nodes.has(event.nodeId)) nodes.set(event.nodeId, index)
    if (event.kind === 'attempt' && event.callerId) {
      const key = JSON.stringify([event.callerId, event.nodeId])
      if (!edges.has(key)) edges.set(key, index)
    }
  })
  return { nodes, edges }
}
