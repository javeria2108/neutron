import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function topology(): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    nodes: [
      checkout.nodes[0], { ...newService('cdn', 'Edge', 'CDN'), cacheHitRate: 0.5 },
      newService('origin', 'Origin', 'Service'),
    ],
    edges: [newDependency('gateway', 'cdn'), { ...newDependency('cdn', 'origin'), maxRetries: 1 }],
    workload: { ...checkout.workload, durationMs: 2000 },
  }
}

test('edge hits survive an origin outage while misses honor origin retries', () => {
  const draft = topology()
  const baseline = runSimulation(draft)
  draft.faults = [{ kind: 'outage', targetId: 'origin', startMs: 0, endMs: 2000 }]
  const faulted = runSimulation(draft)
  const { cdnHits, cdnMisses } = baseline.metrics
  expect(cdnHits).toBeGreaterThan(0)
  expect(cdnMisses).toBeGreaterThan(0)
  expect(faulted.metrics).toMatchObject({
    cdnHits, cdnMisses, success: cdnHits, failed: cdnMisses, retries: cdnMisses, cacheHits: 0, cacheMisses: 0,
  })
  const hits = new Set(faulted.trace.filter(event => event.kind === 'cdn-hit').map(event => event.requestId))
  expect(faulted.trace.some(event => event.kind === 'attempt' && event.nodeId === 'origin' && hits.has(event.requestId))).toBe(false)
  expect(runSimulation(draft)).toEqual(faulted)
})

test('an edge outage prevents lookups and a CDN must have exactly one origin', () => {
  const draft = topology()
  draft.faults = [{ kind: 'outage', targetId: 'cdn', startMs: 0, endMs: 2000 }]
  expect(runSimulation(draft).metrics).toMatchObject({ failed: 20, cdnHits: 0, cdnMisses: 0 })
  draft.nodes.push(newService('second', 'Second origin', 'Service'))
  draft.edges.push(newDependency('cdn', 'second'))
  expect(() => runSimulation(draft)).toThrow('exactly one origin')
})
