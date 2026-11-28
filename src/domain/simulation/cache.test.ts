import { expect, test } from 'vitest'
import { checkoutScenario } from '../model/checkout'
import { newDependency, newService, type Scenario } from '../model/scenario'
import { runSimulation } from './run-simulation'

function cacheScenario(): Scenario {
  const checkout = checkoutScenario()
  return {
    ...checkout,
    nodes: [
      checkout.nodes[0],
      { ...newService('cache', 'Cache', 'Cache'), cacheHitRate: 0.5 },
      newService('database', 'Database', 'Database'),
    ],
    edges: [
      newDependency('gateway', 'cache'),
      { ...newDependency('cache', 'database'), maxRetries: 1 },
    ],
    workload: { ...checkout.workload, durationMs: 2000 },
  }
}

test('cache hits skip the database outage and misses retry the database', () => {
  const baselineDraft = cacheScenario()
  const faultedDraft = {
    ...baselineDraft,
    faults: [{ kind: 'outage' as const, targetId: 'database', startMs: 0, endMs: 2000 }],
  }
  const baseline = runSimulation(baselineDraft)
  const faulted = runSimulation(faultedDraft)
  const cacheEvents = (run: typeof faulted) => run.trace.filter(event => event.kind === 'cache-hit' || event.kind === 'cache-miss')
    .map(event => [event.requestId, event.kind])
  expect(cacheEvents(faulted)).toEqual(cacheEvents(baseline))
  expect(faulted.metrics.cacheHits).toBeGreaterThan(0)
  expect(faulted.metrics.cacheMisses).toBeGreaterThan(0)
  expect(baseline.metrics.success).toBe(20)
  expect(faulted.metrics.success).toBe(faulted.metrics.cacheHits)
  expect(faulted.metrics.failed).toBe(faulted.metrics.cacheMisses)
  for (const [requestId, kind] of cacheEvents(faulted)) {
    const attempts = faulted.trace.filter(event => event.requestId === requestId && event.nodeId === 'database' && event.kind === 'attempt')
    expect(attempts).toHaveLength(kind === 'cache-hit' ? 0 : 2)
  }
  expect(runSimulation(faultedDraft)).toEqual(faulted)
})

test('legacy cache drafts forward and keep dependency timeouts', () => {
  const draft = cacheScenario()
  delete draft.nodes[1].cacheHitRate
  draft.edges[1].timeoutMs = 5
  const run = runSimulation(draft)
  expect(run.metrics).toMatchObject({ cacheHits: 0, cacheMisses: 20, timeout: 20, retries: 20 })
  draft.nodes[1].cacheHitRate = 1.1
  expect(() => runSimulation(draft)).toThrow('hit probability')
})
