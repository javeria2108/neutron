import type { ServiceKind } from './component-catalog'
export { serviceKinds, type ServiceKind } from './component-catalog'

export interface ServiceNode {
  id: string
  name: string
  kind: ServiceKind
  processingLatencyMs: number
  maxConcurrent: number
  queueCapacity: number
  baseFailureRate: number
  cacheHitRate?: number
  joinRequiredSuccesses?: number
  storageOperation?: 'read' | 'write'
  objectSizeKiB?: number
  readKiBPerSecond?: number
  writeKiBPerSecond?: number
  replicationLagMs?: number
  shardKeyCount?: number
  rateLimit?: number
  rateWindowMs?: number
  scheduleIntervalMs?: number
}

export const objectStorageDefaults = {
  storageOperation: 'read', objectSizeKiB: 64, readKiBPerSecond: 8192, writeKiBPerSecond: 4096,
} as const

export const defaultReplicationLagMs = 100
export const defaultShardKeyCount = 1024
export const defaultCdnHitRate = 0.9
export const scheduledDefaults = { rateLimit: 5, rateWindowMs: 1000, scheduleIntervalMs: 1000 }

export function isBroker(kind: ServiceKind) {
  return kind === 'Message Queue' || kind === 'Pub/Sub Topic' || kind === 'Event Stream'
}

export function supportsCacheLookup(kind: ServiceKind) {
  return kind === 'Cache' || kind === 'CDN'
}

export interface Dependency {
  id: string
  source: string
  target: string
  timeoutMs: number
  maxRetries: number
  retryBackoffMs: number
  circuitBreaker?: {
    failureThreshold: number
    windowMs: number
    openDurationMs: number
    halfOpenMaxProbes: number
  }
}

export interface Scenario {
  schemaVersion: 1
  nodes: ServiceNode[]
  edges: Dependency[]
  workload: { durationMs: number; arrivalRatePerSecond: number; rootId: string; seed: number }
  faults: { kind: 'outage'; targetId: string; startMs: number; endMs: number }[]
}

export function newService(id: string, name: string, kind: ServiceKind): ServiceNode {
  return {
    id, name, kind, processingLatencyMs: 10, maxConcurrent: 8, queueCapacity: 16, baseFailureRate: 0,
    ...(kind === 'Cache' ? { cacheHitRate: 0.8 } : {}),
    ...(kind === 'CDN' ? { cacheHitRate: defaultCdnHitRate } : {}),
  }
}

export function newDependency(source: string, target: string): Dependency {
  return { id: JSON.stringify([source, target]), source, target, timeoutMs: 500, maxRetries: 0, retryBackoffMs: 50 }
}

export function connectionError(nodes: ServiceNode[], edges: Dependency[], source: string, target: string) {
  if (![source, target].every(id => nodes.some(node => node.id === id))) return 'Select two existing services.'
  if (nodes.find(node => node.id === target)?.kind === 'Gateway') return 'The gateway must be the root.'
  if (edges.some(edge => edge.source === source && edge.target === target)) return 'This dependency already exists.'
  if (edges.filter(edge => edge.source === source).length >= 8) return 'A service supports up to eight dependencies.'
  const pending = [target]
  const visited = new Set<string>()
  while (pending.length) {
    const current = pending.pop()!
    if (current === source) return 'This dependency would create a cycle.'
    if (visited.has(current)) continue
    visited.add(current)
    pending.push(...edges.filter(edge => edge.source === current).map(edge => edge.target))
  }
  return null
}

export const simulationLimits = {
  virtualTimeMs: 7 * 24 * 60 * 60 * 1000,
  requestCount: 10000,
  processingLatencyMs: [0, 60000],
  maxConcurrent: [1, 10000],
  queueCapacity: [0, 10000],
  timeoutMs: [1, 60000],
  maxRetries: [0, 10],
  retryBackoffMs: [0, 60000],
  objectSizeKiB: [1, 1048576],
  storageKiBPerSecond: [1, 1048576],
  replicationLagMs: [0, 60000],
  shardKeyCount: [1, 10000],
} as const
